import path from 'node:path';
import { AppError } from '@supportdesk/domain';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MiB inclusive
export const MAX_PDF_PAGES = 50;

export type SupportedDocumentKind = 'txt' | 'md' | 'pdf';

export interface ValidatedUpload {
  kind: SupportedDocumentKind;
  safeDisplayFilename: string;
  mimeType: string;
  sizeBytes: number;
}

export function sanitizeDisplayFilename(rawName: string): string {
  const base = path
    .basename(rawName.replace(/\\/g, '/'))
    .replace(/[\0\r\n<>:"|?*]/g, '_')
    .trim();
  return base || 'document';
}

export function validateUploadFile(input: {
  originalFilename: string;
  mimeType: string;
  buffer: Buffer;
}): ValidatedUpload {
  const sizeBytes = input.buffer.length;
  if (sizeBytes > MAX_UPLOAD_BYTES) {
    throw new AppError({
      statusCode: 413,
      code: 'PAYLOAD_TOO_LARGE',
      message: `File exceeds maximum size of ${MAX_UPLOAD_BYTES} bytes (5 MiB).`,
    });
  }
  if (sizeBytes === 0) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: 'Uploaded file is empty.',
    });
  }

  const safeDisplayFilename = sanitizeDisplayFilename(input.originalFilename);
  const ext = path.extname(safeDisplayFilename).toLowerCase();

  if (ext !== '.txt' && ext !== '.md' && ext !== '.pdf') {
    throw new AppError({
      statusCode: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      message: 'Only .txt, .md, and text-based .pdf files are supported.',
    });
  }

  if (ext === '.pdf') {
    const header = input.buffer.subarray(0, 5).toString('ascii');
    if (header !== '%PDF-') {
      throw new AppError({
        statusCode: 415,
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message: 'File signature does not match PDF.',
      });
    }
    return {
      kind: 'pdf',
      safeDisplayFilename,
      mimeType: 'application/pdf',
      sizeBytes,
    };
  }

  // .txt or .md: reject binary headers / null bytes / invalid UTF-8
  if (input.buffer.includes(0)) {
    throw new AppError({
      statusCode: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      message: 'Binary content is not allowed in .txt/.md documents.',
    });
  }
  const head2 = input.buffer.subarray(0, 2).toString('ascii');
  if (head2 === 'MZ') {
    throw new AppError({
      statusCode: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      message: 'Executable content is not allowed.',
    });
  }

  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    decoder.decode(input.buffer);
  } catch {
    throw new AppError({
      statusCode: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      message: 'Text document must be valid UTF-8.',
    });
  }

  return {
    kind: ext === '.md' ? 'md' : 'txt',
    safeDisplayFilename,
    mimeType: ext === '.md' ? 'text/markdown' : 'text/plain',
    sizeBytes,
  };
}
