/* global console, fetch, process, setTimeout */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const logDir = path.join(rootDir, 'logs');
fs.mkdirSync(logDir, { recursive: true });

function redact(line) {
  return String(line)
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|AQ\.[0-9A-Za-z_-]{16,})\b/g, '[REDACTED]')
    .replace(/\b(?:postgres(?:ql)?|redis):\/\/[^\s"'`]+/gi, '[REDACTED]')
    .replace(
      /("(?:password|passwordHash|apiKey|token|sessionToken|csrfToken|cookie|authorization|x-goog-api-key|secret)"\s*:\s*)"[^"]*"/gi,
      '$1"[REDACTED]"',
    );
}

const apiLog = fs.createWriteStream(path.join(logDir, 'e2e-api.log'), { flags: 'w' });
const workerLog = fs.createWriteStream(path.join(logDir, 'e2e-worker.log'), { flags: 'w' });
const webLog = fs.createWriteStream(path.join(logDir, 'e2e-web.log'), { flags: 'w' });

const baseEnv = {
  ...process.env,
  NODE_ENV: 'production',
  AI_PROVIDER_MODE: 'mock',
  COOKIE_SECURE: 'false',
  LOG_HTTP_REQUESTS: 'true',
  STORAGE_LOCAL_DIR: process.env.STORAGE_LOCAL_DIR || './storage/e2e-documents',
  DATABASE_URL:
    process.env.DATABASE_URL ||
    'postgresql://supportdesk:supportdesk@localhost:5432/supportdesk?schema=public',
  REDIS_URL: process.env.REDIS_URL || 'redis://localhost:6379',
  APP_ORIGIN: 'http://localhost:3000',
  API_INTERNAL_URL: 'http://localhost:4000',
  GEN_MAX_PER_USER_PER_MIN: '200',
  GEN_MAX_PER_WORKSPACE_PER_MIN: '500',
};

function pipeRedacted(proc, stream) {
  proc.stdout.on('data', (chunk) => stream.write(redact(chunk)));
  proc.stderr.on('data', (chunk) => stream.write(redact(chunk)));
}

const children = [];

const apiProc = spawn(process.execPath, ['dist/index.js'], {
  cwd: path.join(rootDir, 'apps/api'),
  env: baseEnv,
  stdio: ['ignore', 'pipe', 'pipe'],
});
pipeRedacted(apiProc, apiLog);
children.push(apiProc);

const workerProc = spawn(process.execPath, ['dist/index.js'], {
  cwd: path.join(rootDir, 'apps/worker'),
  env: baseEnv,
  stdio: ['ignore', 'pipe', 'pipe'],
});
pipeRedacted(workerProc, workerLog);
children.push(workerProc);

const nextBin = path.join(rootDir, 'node_modules/next/dist/bin/next');
const webProc = spawn(process.execPath, [nextBin, 'start', '-p', '3000'], {
  cwd: path.join(rootDir, 'apps/web'),
  env: baseEnv,
  stdio: ['ignore', 'pipe', 'pipe'],
});
pipeRedacted(webProc, webLog);
children.push(webProc);

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    try {
      child.kill('SIGTERM');
    } catch {
      // ignore already exited child
    }
  }
  apiLog.end();
  workerLog.end();
  webLog.end();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
for (const child of children) {
  child.on('exit', (code) => {
    if (!shuttingDown && code !== 0) {
      console.error(`[e2e-stack] Child exited unexpectedly with code ${code}`);
      shutdown();
    }
  });
}

async function waitForUrl(url, label, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // wait until server is listening
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for ${label} at ${url}`);
}

await Promise.all([
  waitForUrl('http://localhost:4000/api/v1/health/ready', 'API ready'),
  waitForUrl('http://localhost:3000/login', 'Web login'),
]);
console.log('[e2e-stack] API, Worker, and Web ready');
