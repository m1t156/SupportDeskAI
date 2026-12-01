import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

function findMonorepoRoot(startDir = process.cwd()): string {
  let current = path.resolve(startDir);
  for (let i = 0; i < 6; i += 1) {
    const pkgPath = path.join(current, 'package.json');
    if (fsSync.existsSync(pkgPath)) {
      try {
        const parsed = JSON.parse(fsSync.readFileSync(pkgPath, 'utf8')) as {
          workspaces?: unknown;
        };
        if (Array.isArray(parsed.workspaces)) {
          return current;
        }
      } catch {
        // Ignore malformed package.json while walking up
      }
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return path.resolve(startDir);
}

export interface PrivateStorage {
  putObject(key: string, bytes: Buffer): Promise<void>;
  getObject(key: string): Promise<Buffer>;
  deleteObject(key: string): Promise<void>;
}

export function buildStorageKey(
  workspaceId: string,
  documentId: string,
  versionId: string,
): string {
  return `${workspaceId}/${documentId}/${versionId}.bin`;
}

export function computeContentHash(bytes: Buffer): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

export class LocalPrivateStorage implements PrivateStorage {
  private readonly rootDir: string;

  constructor(
    baseDir = process.env.STORAGE_LOCAL_DIR ?? './storage/documents',
    startDir = process.cwd(),
  ) {
    const configured = baseDir.trim() || './storage/documents';
    this.rootDir = path.isAbsolute(configured)
      ? path.resolve(configured)
      : path.resolve(findMonorepoRoot(startDir), configured);
  }

  getRootDir(): string {
    return this.rootDir;
  }

  private resolveSafePath(key: string): string {
    const normalized = key.replace(/\\/g, '/').replace(/^\/+/, '');
    if (normalized.includes('..')) {
      throw new Error('Invalid storage key path traversal.');
    }
    const target = path.resolve(this.rootDir, normalized);
    if (!target.startsWith(this.rootDir + path.sep) && target !== this.rootDir) {
      throw new Error('Resolved storage path escaped private root directory.');
    }
    return target;
  }

  async putObject(key: string, bytes: Buffer): Promise<void> {
    const filePath = this.resolveSafePath(key);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, bytes);
  }

  async getObject(key: string): Promise<Buffer> {
    const filePath = this.resolveSafePath(key);
    return fs.readFile(filePath);
  }

  async deleteObject(key: string): Promise<void> {
    const filePath = this.resolveSafePath(key);
    await fs.rm(filePath, { force: true });
  }
}

