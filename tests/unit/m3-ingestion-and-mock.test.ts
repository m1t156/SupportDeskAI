import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  ExtractionError,
  LocalPrivateStorage,
  MAX_PDF_PAGES,
  MAX_UPLOAD_BYTES,
  MockAiProvider,
  ModelOutputValidationError,
  ProviderCallError,
  extractAndChunkDocument,
  sanitizeDisplayFilename,
  validateModelDraftOutput,
  validateUploadFile,
  type DraftGenerationRequest,
  type RetrievedChunkSnapshot,
} from '@supportdesk/ai';

async function createSamplePdfBuffer(pages: number, withText: boolean): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);

  for (let i = 1; i <= pages; i += 1) {
    const page = doc.addPage([600, 400]);
    if (withText) {
      page.drawText(
        `SupportDesk Policy Page ${i}: Missing item claims must be reported within 48 hours of delivery.`,
        { x: 40, y: 320, size: 12, font },
      );
    }
  }

  const bytes = await doc.save();
  return Buffer.from(bytes);
}

describe('M3 Unit: File validation, extraction, chunking, and Mock AI validator', () => {
  it('sanitizes filenames and enforces 5 MiB boundary and content signatures', async () => {
    expect(sanitizeDisplayFilename('../../evil\r\npolicy.md')).toBe('evil__policy.md');

    const exactly5MiB = Buffer.alloc(MAX_UPLOAD_BYTES, 'a');
    const ok5MiB = validateUploadFile({
      originalFilename: 'exact-5mib.txt',
      mimeType: 'text/plain',
      buffer: exactly5MiB,
    });
    expect(ok5MiB.sizeBytes).toBe(MAX_UPLOAD_BYTES);
    expect(ok5MiB.kind).toBe('txt');

    const over5MiB = Buffer.alloc(MAX_UPLOAD_BYTES + 1, 'a');
    expect(() =>
      validateUploadFile({
        originalFilename: 'over-5mib.txt',
        mimeType: 'text/plain',
        buffer: over5MiB,
      }),
    ).toThrowError(/5242880|5 MiB/i);

    // Spoofed Windows PE executable renamed as .pdf
    const spoofedExe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(64, 0)]);
    expect(() =>
      validateUploadFile({
        originalFilename: 'malware.pdf',
        mimeType: 'application/pdf',
        buffer: spoofedExe,
      }),
    ).toThrowError(/PDF/i);

    // Binary NUL bytes disguised as .txt
    const binaryTxt = Buffer.from([0x41, 0x00, 0x42, 0x43]);
    expect(() =>
      validateUploadFile({
        originalFilename: 'binary.txt',
        mimeType: 'text/plain',
        buffer: binaryTxt,
      }),
    ).toThrowError(/binary|UTF-8/i);
  });

  it('prevents local storage path traversal and anchors relative STORAGE_LOCAL_DIR to monorepo root', async () => {
    const apiRelativeStorage = new LocalPrivateStorage(
      './storage/documents',
      path.resolve(process.cwd(), 'apps/api'),
    );
    const workerRelativeStorage = new LocalPrivateStorage(
      './storage/documents',
      path.resolve(process.cwd(), 'apps/worker'),
    );
    expect(apiRelativeStorage.getRootDir()).toBe(path.resolve(process.cwd(), 'storage/documents'));
    expect(workerRelativeStorage.getRootDir()).toBe(apiRelativeStorage.getRootDir());

    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'supportdesk-storage-'));
    try {
      const storage = new LocalPrivateStorage(tempDir);
      await expect(storage.putObject('../escape.txt', Buffer.from('x'))).rejects.toThrow(/traversal/i);
      await storage.putObject('ws-a/doc-1/ver-1.bin', Buffer.from('hello policy'));
      const loaded = await storage.getObject('ws-a/doc-1/ver-1.bin');
      expect(loaded.toString('utf8')).toBe('hello policy');
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('extracts and chunks txt/md documents with section tracking and rejects empty text', async () => {
    const md = [
      '# Chính sách giao thiếu',
      'Khách hàng báo thiếu sản phẩm trong 48 giờ sẽ được gửi bù miễn phí.',
      '',
      '## Đổi ý sau nhận hàng',
      'Khách hàng có 7 ngày để yêu cầu đổi ý nếu còn nguyên tem.',
    ].join('\n');

    const chunks = await extractAndChunkDocument({
      kind: 'md',
      buffer: Buffer.from(md, 'utf8'),
    });
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks[0]?.section).toBe('Chính sách giao thiếu');
    expect(chunks[1]?.section).toBe('Đổi ý sau nhận hàng');

    await expect(
      extractAndChunkDocument({ kind: 'txt', buffer: Buffer.from('   \n\t  ', 'utf8') }),
    ).rejects.toMatchObject({ errorCode: 'TEXT_EXTRACTION_EMPTY' });
  });

  it('enforces PDF text-layer extraction, 50-page pass, 51-page reject, blank-page reject, and malformed reject', async () => {
    const pdf1 = await createSamplePdfBuffer(1, true);
    const pdf1Chunks = await extractAndChunkDocument({ kind: 'pdf', buffer: pdf1 });
    expect(pdf1Chunks.length).toBe(1);
    expect(pdf1Chunks[0]?.page).toBe(1);
    expect(pdf1Chunks[0]?.text).toContain('Missing item claims');

    const pdf50 = await createSamplePdfBuffer(MAX_PDF_PAGES, true);
    const pdf50Chunks = await extractAndChunkDocument({ kind: 'pdf', buffer: pdf50 });
    expect(pdf50Chunks.length).toBe(50);

    const pdf51 = await createSamplePdfBuffer(MAX_PDF_PAGES + 1, true);
    await expect(extractAndChunkDocument({ kind: 'pdf', buffer: pdf51 })).rejects.toMatchObject({
      errorCode: 'PDF_TOO_MANY_PAGES',
    });

    // Image/blank PDF with no text layer must NOT trigger silent OCR
    const blankPdf = await createSamplePdfBuffer(1, false);
    await expect(extractAndChunkDocument({ kind: 'pdf', buffer: blankPdf })).rejects.toMatchObject({
      errorCode: 'TEXT_EXTRACTION_EMPTY',
    });

    const malformedPdf = Buffer.from('%PDF-1.7\nnot a valid pdf xref stream', 'utf8');
    await expect(
      extractAndChunkDocument({ kind: 'pdf', buffer: malformedPdf }),
    ).rejects.toBeInstanceOf(ExtractionError);
  });

  it('produces deterministic mock AI output and enforces citation & schema guards', async () => {
    const retrievedChunks: RetrievedChunkSnapshot[] = [
      {
        chunkId: '11111111-1111-4111-8111-111111111111',
        documentId: '22222222-2222-4222-8222-222222222222',
        documentVersionId: '33333333-3333-4333-8333-333333333333',
        documentTitle: 'Return Policy',
        versionNo: 1,
        page: 1,
        section: 'Missing Item',
        text: 'Missing items reported within 48 hours qualify for priority reshipment.',
      },
    ];

    const baseRequest: DraftGenerationRequest = {
      language: 'en',
      ticketSubject: 'Order missing 1 item',
      customerMessages: [
        {
          body: 'My order was missing 1 candle on delivery.',
          receivedAtIso: '2026-12-01T01:00:00.000Z',
        },
      ],
      safeOrder: {
        orderCode: 'ORD-1001',
        status: 'DELIVERED',
        deliveredAtIso: '2026-11-30T10:00:00.000Z',
        etaIso: null,
        currency: 'VND',
        items: [{ sku: 'SKU-1', name: 'Candle', quantity: 2, unitPriceMinor: 125000 }],
      },
      ruleSummary: {
        eligibility: 'WITHIN_WINDOW',
        missingFacts: ['unboxing_photo'],
      },
      retrievedChunks,
    };

    const happyProvider = new MockAiProvider({ behavior: 'happy' });
    const res1 = await happyProvider.generateDraft(baseRequest);
    const res2 = await happyProvider.generateDraft(baseRequest);
    expect(res1.output).toEqual(res2.output);
    expect(res1.output.citations[0]?.chunkId).toBe(retrievedChunks[0]?.chunkId);
    expect(retrievedChunks[0]?.text).toContain(res1.output.citations[0]?.supportingQuote ?? '');

    await expect(
      new MockAiProvider({ behavior: 'timeout' }).generateDraft(baseRequest),
    ).rejects.toMatchObject({ errorCode: 'PROVIDER_TIMEOUT', retryable: true });

    await expect(
      new MockAiProvider({ behavior: '429', retryAfterMs: 10 }).generateDraft(baseRequest),
    ).rejects.toMatchObject({ errorCode: 'PROVIDER_RATE_LIMITED', retryable: true, retryAfterMs: 10 });

    await expect(
      new MockAiProvider({ behavior: '401' }).generateDraft(baseRequest),
    ).rejects.toMatchObject({ errorCode: 'PROVIDER_AUTH_ERROR', retryable: false });

    for (const badMode of ['invalid_json', 'invalid_enum', 'unknown_source'] as const) {
      await expect(
        new MockAiProvider({ behavior: badMode }).generateDraft(baseRequest),
      ).rejects.toThrow(ModelOutputValidationError);
    }

    // Quote not in chunk text must fail validation
    expect(() =>
      validateModelDraftOutput(
        {
          category: 'MISSING_ITEM',
          action: 'ANSWER',
          language: 'en',
          draftText: 'We will reship immediately.',
          citations: [
            {
              chunkId: retrievedChunks[0]!.chunkId,
              supportingQuote: 'invented sentence not in chunk text',
            },
          ],
          orderFieldRefs: ['orderCode'],
          missingFacts: [],
          riskFlags: [],
        },
        retrievedChunks,
      ),
    ).toThrow(ModelOutputValidationError);

    // Disallowed orderFieldRefs like syntheticEmail must fail
    expect(() =>
      validateModelDraftOutput(
        {
          category: 'MISSING_ITEM',
          action: 'ASK_CLARIFICATION',
          language: 'en',
          draftText: 'Please share your unboxing photo.',
          citations: [],
          orderFieldRefs: ['syntheticEmail'],
          missingFacts: ['unboxing_photo'],
          riskFlags: [],
        },
        retrievedChunks,
      ),
    ).toThrow(ModelOutputValidationError);

    expect(ProviderCallError).toBeDefined();
  });
});
