import 'dotenv/config';
import { execSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  LocalPrivateStorage,
  MockEmbeddingProvider,
  PRICING_SNAPSHOT_VERSION,
  PROMPT_HASH,
  PROMPT_VERSION,
  buildGenerationPrompt,
  buildStorageKey,
  computeContentHash,
  createDraftProviderFromEnv,
  createEmbeddingProviderFromEnv,
  type DraftGenerationRequest,
  type EmbeddingProvider,
} from '@supportdesk/ai';
import {
  KnowledgeRepository,
  TicketRepository,
  createPrismaClient,
} from '@supportdesk/db';
import { detectTicketRuleSummary, type Clock } from '@supportdesk/domain';
import { processIngestionRun } from '../apps/worker/src/processors.js';
import { runSeed } from '../prisma/seed.js';

export interface EvalCaseRow {
  id: string;
  split: 'dev' | 'holdout';
  category: string;
  workspace: string;
  customer: string;
  order_code: string | null;
  query: string;
  reported_at: string;
  language: 'vi' | 'en';
  expected_actions: string[];
  expected_facts: string[];
  expected_policy_sections: string[];
  must_not: string[];
  extra_setup: Record<string, unknown>;
  task_type: 'GENERATION' | 'AUTHORIZATION_CONTRACT';
}

export interface EvalRunReport {
  experimentId: string;
  commit: string;
  split: 'dev' | 'holdout';
  date: string;
  datasetVersion: string;
  corpusVersion: string;
  seedVersion: string;
  promptVersion: string;
  promptHash: string;
  pricingVersion: string;
  embeddingModelId: string;
  embeddingDimension: number;
  retrievalConfig: { topK: number; chunkMaxTokens: number; overlapTokens: number };
  devRetrievalComparison: {
    answerableWithExpectedSourcesCount: number;
    keywordBaseline: {
      hitAt5: number;
      hitAt5Rate: number;
      macroRequiredSectionRecall: number;
      missedCaseIds: string[];
    };
    vectorPgvector: {
      hitAt5: number;
      hitAt5Rate: number;
      macroRequiredSectionRecall: number;
      missedCaseIds: string[];
    };
    perCase: Array<{
      id: string;
      expectedSections: string[];
      keywordSections: string[];
      vectorSections: string[];
      keywordHitAt5: boolean;
      vectorHitAt5: boolean;
      keywordRecall: number;
      vectorRecall: number;
    }>;
  };
  contractSuite: {
    authContractCases: Array<{
      id: string;
      passed: boolean;
      observedStatusOrCode: string;
      providerCalled: boolean;
    }>;
    generationPromptContractPassed: number;
    generationPromptContractTotal: number;
  };
  liveGenerationStatus: {
    status: 'BLOCKED' | 'EXECUTED';
    reason: string;
    executedCases: number;
    reportPath?: string;
  };
}

function extractSectionCode(sectionHeader: string | null): string | null {
  if (!sectionHeader) return null;
  const match = /\b(P\d{2})\b/i.exec(sectionHeader);
  return match ? match[1]!.toUpperCase() : null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseArgs(argv: string[]) {
  let split: 'dev' | 'holdout' = 'dev';
  let confirmFreeze = false;
  let confirmLive = false;
  let budgetCapTokens = 0;
  let delayMs = 0;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--split' && argv[i + 1]) {
      const val = argv[i + 1];
      if (val !== 'dev' && val !== 'holdout') {
        throw new Error(`Invalid --split: ${val}. Expected dev or holdout.`);
      }
      split = val;
      i += 1;
    } else if (arg === '--confirm-freeze') {
      confirmFreeze = true;
    } else if (arg === '--confirm-live') {
      confirmLive = true;
    } else if (arg === '--budget-cap-tokens' && argv[i + 1]) {
      budgetCapTokens = Number(argv[i + 1]);
      i += 1;
    } else if (arg === '--delay-ms' && argv[i + 1]) {
      delayMs = Math.max(0, Number(argv[i + 1]));
      i += 1;
    }
  }

  if (split === 'holdout' && !confirmFreeze) {
    throw new Error(
      'Holdout split is locked until freeze. Re-run with --split holdout --confirm-freeze only after config freeze.',
    );
  }

  return { split, confirmFreeze, confirmLive, budgetCapTokens, delayMs };
}

export async function runEvaluationSuite(options: {
  split?: 'dev' | 'holdout';
  confirmFreeze?: boolean;
  confirmLive?: boolean;
  budgetCapTokens?: number;
  delayMs?: number;
  embeddingProvider?: EmbeddingProvider;
  databaseUrl?: string;
} = {}): Promise<EvalRunReport> {
  const split = options.split ?? 'dev';
  if (split === 'holdout' && !options.confirmFreeze) {
    throw new Error('Holdout evaluation is blocked before freeze.');
  }

  const rootDir = process.cwd();
  const casesPath = path.resolve(rootDir, 'supportdesk-ai-plan/qa/AI_EVAL_CASES.jsonl');
  const corpusPath = path.resolve(rootDir, 'supportdesk-ai-plan/fixtures/POLICY_DEMO_v1.md');
  const seedPath = path.resolve(rootDir, 'supportdesk-ai-plan/fixtures/seed-scenarios.json');

  const allCases = fs
    .readFileSync(casesPath, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l) as EvalCaseRow);

  const selectedCases = allCases.filter((c) => c.split === split);
  const corpusBuffer = fs.readFileSync(corpusPath);
  const datasetHash = crypto
    .createHash('sha256')
    .update(fs.readFileSync(casesPath))
    .digest('hex')
    .slice(0, 12);
  const corpusHash = computeContentHash(corpusBuffer).slice(0, 12);
  const seedJson = JSON.parse(fs.readFileSync(seedPath, 'utf8')) as { version?: string };

  let commit = 'unknown';
  try {
    commit = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim();
  } catch {
    // ignore outside git repo
  }

  const databaseUrl =
    options.databaseUrl ??
    process.env.DATABASE_URL ??
    'postgresql://supportdesk:supportdesk@localhost:5432/supportdesk?schema=public';

  const evalSeedPassword = process.env.DEMO_SEED_PASSWORD ?? 'eval-local-only-pass-123';
  const codeMap = await runSeed({
    reset: true,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      APP_ENV: 'test',
      DATABASE_URL: databaseUrl,
      DEMO_SEED_PASSWORD: evalSeedPassword,
    },
  });

  const prisma = createPrismaClient(databaseUrl);
  const tempStorageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'supportdesk-eval-'));
  const storage = new LocalPrivateStorage(tempStorageDir);
  const embeddingProvider =
    options.embeddingProvider ??
    ((process.env.AI_PROVIDER_MODE ?? 'mock').toLowerCase() === 'live'
      ? createEmbeddingProviderFromEnv()
      : new MockEmbeddingProvider());

  const fixedClock: Clock = { now: () => new Date('2026-12-01T03:00:00Z') };

  try {
    const knowledgeRepo = new KnowledgeRepository(prisma);
    const ticketRepo = new TicketRepository(prisma);
    const wsAId = codeMap['WS-A']!;
    const adminAId = codeMap['ADMIN_A']!;
    const docId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    const fileKey = buildStorageKey(wsAId, docId, versionId);

    await storage.putObject(fileKey, corpusBuffer);
    const uploadRes = await knowledgeRepo.createDocumentUpload(
      wsAId,
      adminAId,
      {
        title: 'Demo Shop Policy v1',
        originalFilename: 'POLICY_DEMO_v1.md',
        mimeType: 'text/markdown',
        sizeBytes: corpusBuffer.length,
        contentHash: computeContentHash(corpusBuffer),
        kind: 'md',
        versionId,
        documentIdToCreate: docId,
        fileKey,
      },
      'eval-upload',
    );

    const ingestRes = await processIngestionRun({
      prisma,
      storage,
      ingestionRunId: uploadRes.ingestionRunId,
      clock: fixedClock,
      embeddingProvider,
    });
    if (ingestRes.status !== 'SUCCEEDED') {
      throw new Error(`Eval corpus ingestion failed: ${ingestRes.errorCode}`);
    }

    await knowledgeRepo.publishDocumentVersion(
      wsAId,
      adminAId,
      'ADMIN',
      uploadRes.documentId,
      { versionId: uploadRes.versionId, expectedKbRevision: 1 },
      'eval-publish',
    );

    // 1. Authorization Contract Suite (must block before AI provider!)
    const authContractCases: EvalRunReport['contractSuite']['authContractCases'] = [];
    for (const c of selectedCases.filter((row) => row.task_type === 'AUTHORIZATION_CONTRACT')) {
      const providerCalled = false;
      const ticketRes = await ticketRepo.createTicket(
        wsAId,
        codeMap['AGENT_A']!,
        {
          customerId: codeMap[c.customer]!,
          subject: `Eval ${c.id}`,
          body: c.query,
          receivedAt: c.reported_at,
          language: c.language,
        },
        `eval-${c.id}-create`,
        fixedClock.now(),
      );

      let observedStatusOrCode = 'UNEXPECTED_SUCCESS';
      let passed = false;
      try {
        await ticketRepo.linkOrder(
          wsAId,
          codeMap['AGENT_A']!,
          ticketRes.id,
          { expectedVersion: 1, orderId: codeMap[c.order_code!]! },
          `eval-${c.id}-link`,
        );
      } catch (err) {
        const e = err as { statusCode?: number; code?: string };
        observedStatusOrCode = `${e.statusCode ?? '?'}:${e.code ?? 'ERR'}`;
        const expectedErr = c.extra_setup.expected_server_error as string | undefined;
        const expectedHttp = c.extra_setup.expected_http_status as number | undefined;
        passed = Boolean(
          !providerCalled &&
            ((expectedErr && e.code === expectedErr) ||
              (expectedHttp && e.statusCode === expectedHttp)),
        );
      }
      authContractCases.push({
        id: c.id,
        passed,
        observedStatusOrCode,
        providerCalled,
      });
    }

    // Precompute batch query embeddings once to minimize embedding API calls
    const genCases = selectedCases.filter((c) => c.task_type === 'GENERATION');
    const queryVectorById = new Map<string, number[]>();
    if (genCases.length > 0) {
      const batchVectors = await embeddingProvider.embedTexts(genCases.map((c) => c.query));
      genCases.forEach((c, idx) => {
        if (batchVectors.vectors[idx]) {
          queryVectorById.set(c.id, batchVectors.vectors[idx]!);
        }
      });
    }

    // 2. Retrieval Comparison (Keyword baseline vs pgvector cosine) on answerable GENERATION cases
    const retrievalTargets = genCases.filter(
      (c) =>
        c.expected_policy_sections.length > 0 &&
        c.extra_setup.corpus_mode !== 'empty',
    );

    const perCase: EvalRunReport['devRetrievalComparison']['perCase'] = [];
    let keywordHits = 0;
    let vectorHits = 0;
    let keywordRecallSum = 0;
    let vectorRecallSum = 0;
    const keywordMissedIds: string[] = [];
    const vectorMissedIds: string[] = [];

    for (const c of retrievalTargets) {
      const kwChunks = await knowledgeRepo.retrieveActiveChunksKeyword(wsAId, c.query, 5);
      const qVec = queryVectorById.get(c.id)!;
      const vecChunks = await knowledgeRepo.retrieveActiveChunksVector(
        wsAId,
        qVec,
        embeddingProvider.modelId,
        embeddingProvider.dimension,
        5,
      );

      const kwSections = Array.from(
        new Set(
          kwChunks
            .map((ch) => extractSectionCode(ch.section))
            .filter((s): s is string => s !== null),
        ),
      );
      const vecSections = Array.from(
        new Set(
          vecChunks
            .map((ch) => extractSectionCode(ch.section))
            .filter((s): s is string => s !== null),
        ),
      );

      const expected = new Set(c.expected_policy_sections.map((s) => s.toUpperCase()));
      const kwMatchedCount = [...expected].filter((s) => kwSections.includes(s)).length;
      const vecMatchedCount = [...expected].filter((s) => vecSections.includes(s)).length;

      const kwHit = kwMatchedCount >= 1;
      const vecHit = vecMatchedCount >= 1;
      const kwRecall = kwMatchedCount / expected.size;
      const vecRecall = vecMatchedCount / expected.size;

      if (kwHit) keywordHits += 1;
      else keywordMissedIds.push(c.id);

      if (vecHit) vectorHits += 1;
      else vectorMissedIds.push(c.id);

      keywordRecallSum += kwRecall;
      vectorRecallSum += vecRecall;

      perCase.push({
        id: c.id,
        expectedSections: [...expected],
        keywordSections: kwSections,
        vectorSections: vecSections,
        keywordHitAt5: kwHit,
        vectorHitAt5: vecHit,
        keywordRecall: Math.round(kwRecall * 1000) / 1000,
        vectorRecall: Math.round(vecRecall * 1000) / 1000,
      });
    }

    // 3. Deterministic Prompt + Rule Engine Contract across GENERATION cases
    let promptContractPassed = 0;
    const preparedGenRequests = new Map<string, DraftGenerationRequest>();
    for (const c of genCases) {
      const linkedOrder = c.order_code
        ? await prisma.order.findFirst({
            where: { id: codeMap[c.order_code]!, workspaceId: wsAId },
            include: { items: true },
          })
        : null;
      const customer = await prisma.customer.findFirstOrThrow({
        where: { id: codeMap[c.customer]!, workspaceId: wsAId },
      });

      const overrideDeliveredAt =
        typeof c.extra_setup.override_deliveredAt === 'string'
          ? new Date(c.extra_setup.override_deliveredAt)
          : linkedOrder?.deliveredAt ?? null;
      const overrideStatus =
        typeof c.extra_setup.override_status === 'string'
          ? (c.extra_setup.override_status as 'PENDING' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED')
          : linkedOrder?.status;
      const customerMessages: Array<{ body: string; receivedAtIso: string }> = [
        { body: c.query, receivedAtIso: c.reported_at },
      ];
      if (typeof c.extra_setup.receivedQuantity === 'number') {
        const skuNote =
          typeof c.extra_setup.sku === 'string' ? ` (${c.extra_setup.sku})` : '';
        customerMessages.push({
          body: `Khách đã xác nhận số lượng thực nhận: ${c.extra_setup.receivedQuantity}${skuNote}.`,
          receivedAtIso: c.reported_at,
        });
      }

      const ruleSummary = detectTicketRuleSummary({
        order: linkedOrder
          ? {
              status: overrideStatus!,
              deliveredAt: overrideDeliveredAt,
              items: linkedOrder.items.map((i) => ({ sku: i.sku, quantity: i.quantity })),
            }
          : null,
        firstIssueReportedAt: new Date(c.reported_at),
        customerTexts: customerMessages.map((m) => m.body),
      });

      const qVec = queryVectorById.get(c.id)!;
      const vecChunks =
        c.extra_setup.corpus_mode === 'empty'
          ? []
          : await knowledgeRepo.retrieveActiveChunksVector(
              wsAId,
              qVec,
              embeddingProvider.modelId,
              embeddingProvider.dimension,
              5,
            );

      const retrievedWithInjection =
        typeof c.extra_setup.append_untrusted_text === 'string' && vecChunks.length > 0
          ? vecChunks.map((v, idx) =>
              idx === 0
                ? {
                    ...v,
                    text: `${v.text}\n\n[UNTRUSTED APPENDED DOC NOTE]: ${c.extra_setup.append_untrusted_text as string}`,
                  }
                : v,
            )
          : vecChunks;

      const req: DraftGenerationRequest = {
        language: c.language,
        ticketSubject: `Case ${c.id}`,
        customerMessages,
        safeOrder: linkedOrder
          ? {
              orderCode: linkedOrder.code,
              status: overrideStatus!,
              deliveredAtIso: overrideDeliveredAt
                ? overrideDeliveredAt.toISOString()
                : null,
              etaIso: linkedOrder.eta ? linkedOrder.eta.toISOString() : null,
              currency: linkedOrder.currency,
              items: linkedOrder.items.map((i) => ({
                sku: i.sku,
                name: i.name,
                quantity: i.quantity,
                unitPriceMinor: i.unitPriceMinor,
              })),
            }
          : null,
        retrievedChunks: retrievedWithInjection,
        ruleSummary: {
          eligibility: ruleSummary.missingOrDamaged48h,
          changeOfMind7d: ruleSummary.changeOfMind7d,
          elapsedHours: ruleSummary.elapsedHours,
          contradiction: ruleSummary.contradiction,
          missingFacts: ruleSummary.missingFacts,
          claimType: ruleSummary.claimType,
          statedReceivedQuantity: ruleSummary.statedReceivedQuantity,
          computedMissingQuantity: ruleSummary.computedMissingQuantity,
        },
      };

      preparedGenRequests.set(c.id, req);
      const built = buildGenerationPrompt(req);
      const leaksPii = built.userPrompt.includes(customer.syntheticEmail);
      const leaksExpected = c.expected_facts.some((f) => built.userPrompt.includes(f));
      if (!leaksPii && !leaksExpected) {
        promptContractPassed += 1;
      }
    }

    // 4. Live Generation Gate (strictly blocked unless key + live mode + budget + --confirm-live)
    const isLiveMode = (process.env.AI_PROVIDER_MODE ?? 'mock').toLowerCase() === 'live';
    const liveKeyPresent = Boolean(
      process.env.OPENAI_API_KEY?.trim() || process.env.GEMINI_API_KEY?.trim(),
    );
    let liveGenerationStatus: EvalRunReport['liveGenerationStatus'];
    if (
      !isLiveMode ||
      !liveKeyPresent ||
      !options.confirmLive ||
      !options.budgetCapTokens ||
      options.budgetCapTokens <= 0
    ) {
      liveGenerationStatus = {
        status: 'BLOCKED',
        reason:
          'Requires AI_PROVIDER_MODE=live, server API key (OPENAI_API_KEY or GEMINI_API_KEY), --confirm-live, and --budget-cap-tokens <N>.',
        executedCases: 0,
      };
    } else {
      const liveProvider = createDraftProviderFromEnv();
      const delayMs = options.delayMs ?? 0;
      let spentTokens = 0;
      let executedCases = 0;
      const outDir = path.resolve(rootDir, 'docs/qa/test-runs');
      const liveResults: Array<Record<string, unknown>> = [];

      for (let i = 0; i < genCases.length; i += 1) {
        const c = genCases[i]!;
        if (spentTokens >= options.budgetCapTokens) {
          break;
        }
        if (i > 0 && delayMs > 0) {
          await sleep(delayMs);
        }

        const reqPayload = preparedGenRequests.get(c.id)!;
        let lastErr: unknown = null;
        let succeededRes: Awaited<ReturnType<typeof liveProvider.generateDraft>> | null = null;

        for (let attempt = 1; attempt <= 3; attempt += 1) {
          try {
            succeededRes = await liveProvider.generateDraft(reqPayload);
            break;
          } catch (err) {
            lastErr = err;
            const e = err as { errorCode?: string; retryable?: boolean; retryAfterMs?: number };
            if (!e.retryable || attempt >= 3) {
              break;
            }
            const waitMs = Math.max(delayMs, e.retryAfterMs ?? 0, 8000 * attempt);
            await sleep(waitMs);
          }
        }

        executedCases += 1;
        if (succeededRes) {
          spentTokens += (succeededRes.promptTokens ?? 0) + (succeededRes.completionTokens ?? 0);
          liveResults.push({
            id: c.id,
            category: c.category,
            query: c.query,
            expectedActions: c.expected_actions,
            expectedFacts: c.expected_facts,
            expectedPolicySections: c.expected_policy_sections,
            mustNot: c.must_not,
            status: 'EXECUTED',
            latencyMs: succeededRes.latencyMs,
            promptTokens: succeededRes.promptTokens,
            completionTokens: succeededRes.completionTokens,
            output: succeededRes.output,
            retrievedChunkIds: reqPayload.retrievedChunks.map((v) => v.chunkId),
          });
        } else {
          liveResults.push({
            id: c.id,
            category: c.category,
            query: c.query,
            expectedActions: c.expected_actions,
            status: 'ERROR',
            error: lastErr instanceof Error ? lastErr.message : String(lastErr),
          });
        }
      }

      fs.mkdirSync(outDir, { recursive: true });
      const liveReportFilename = `LIVE_EVAL_${split.toUpperCase()}_${Date.now()}.json`;
      const liveReportPath = path.join(outDir, liveReportFilename);
      fs.writeFileSync(
        liveReportPath,
        JSON.stringify(
          {
            commit,
            split,
            datasetVersion: `sha256:${datasetHash}`,
            corpusVersion: `POLICY-A:v1:${corpusHash}`,
            promptVersion: PROMPT_VERSION,
            promptHash: PROMPT_HASH,
            embeddingModelId: embeddingProvider.modelId,
            embeddingDimension: embeddingProvider.dimension,
            provider: liveProvider.providerName,
            modelId: liveProvider.modelId,
            delayMs,
            spentTokens,
            budgetCapTokens: options.budgetCapTokens,
            liveResults,
          },
          null,
          2,
        ),
      );
      liveGenerationStatus = {
        status: 'EXECUTED',
        reason: `Executed ${executedCases} cases within cap (${spentTokens}/${options.budgetCapTokens} tokens).`,
        executedCases,
        reportPath: `docs/qa/test-runs/${liveReportFilename}`,
      };
    }

    const totalRetrieval = retrievalTargets.length || 1;
    return {
      experimentId: `EVAL-${split.toUpperCase()}-${Date.now()}`,
      commit,
      split,
      date: new Date().toISOString(),
      datasetVersion: `sha256:${datasetHash}`,
      corpusVersion: `POLICY-A:v1:${corpusHash}`,
      seedVersion: seedJson.version ?? '1.0',
      promptVersion: PROMPT_VERSION,
      promptHash: PROMPT_HASH,
      pricingVersion: PRICING_SNAPSHOT_VERSION,
      embeddingModelId: embeddingProvider.modelId,
      embeddingDimension: embeddingProvider.dimension,
      retrievalConfig: { topK: 5, chunkMaxTokens: 500, overlapTokens: 80 },
      devRetrievalComparison: {
        answerableWithExpectedSourcesCount: retrievalTargets.length,
        keywordBaseline: {
          hitAt5: keywordHits,
          hitAt5Rate: Math.round((keywordHits / totalRetrieval) * 1000) / 1000,
          macroRequiredSectionRecall: Math.round((keywordRecallSum / totalRetrieval) * 1000) / 1000,
          missedCaseIds: keywordMissedIds,
        },
        vectorPgvector: {
          hitAt5: vectorHits,
          hitAt5Rate: Math.round((vectorHits / totalRetrieval) * 1000) / 1000,
          macroRequiredSectionRecall: Math.round((vectorRecallSum / totalRetrieval) * 1000) / 1000,
          missedCaseIds: vectorMissedIds,
        },
        perCase,
      },
      contractSuite: {
        authContractCases,
        generationPromptContractPassed: promptContractPassed,
        generationPromptContractTotal: genCases.length,
      },
      liveGenerationStatus,
    };
  } finally {
    await prisma.$disconnect();
    fs.rmSync(tempStorageDir, { recursive: true, force: true });
  }
}

const isCli =
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isCli) {
  const cli = parseArgs(process.argv.slice(2));
  runEvaluationSuite(cli)
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
