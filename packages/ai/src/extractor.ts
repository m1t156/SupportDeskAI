import {
  FormatError,
  InvalidPDFException,
  PDFParse,
  PasswordException,
} from 'pdf-parse';
import {
  chunkSegments,
  splitMarkdownSections,
  type DocumentChunkInput,
  type RawTextSegment,
} from './chunker.js';
import { MAX_PDF_PAGES, type SupportedDocumentKind } from './file-validation.js';

export type ExtractionErrorCode =
  | 'TEXT_EXTRACTION_EMPTY'
  | 'PDF_ENCRYPTED'
  | 'PDF_MALFORMED'
  | 'PDF_TOO_MANY_PAGES';

export class ExtractionError extends Error {
  constructor(
    public readonly errorCode: ExtractionErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ExtractionError';
  }
}

export async function extractAndChunkDocument(input: {
  kind: SupportedDocumentKind;
  buffer: Buffer;
}): Promise<DocumentChunkInput[]> {
  if (input.kind === 'txt' || input.kind === 'md') {
    const raw = input.buffer.toString('utf8');
    const segments: RawTextSegment[] =
      input.kind === 'md'
        ? splitMarkdownSections(raw, null)
        : raw.trim()
          ? [{ page: null, section: null, text: raw.trim() }]
          : [];
    const chunks = chunkSegments(segments);
    if (chunks.length === 0) {
      throw new ExtractionError(
        'TEXT_EXTRACTION_EMPTY',
        'Document contains no extractable text.',
      );
    }
    return chunks;
  }

  // PDF text-layer extraction (never calls OCR silently)
  const parser = new PDFParse({ data: input.buffer });
  try {
    const info = await parser.getInfo();
    if (info.total > MAX_PDF_PAGES) {
      throw new ExtractionError(
        'PDF_TOO_MANY_PAGES',
        `PDF exceeds maximum limit of ${MAX_PDF_PAGES} pages (found ${info.total}).`,
      );
    }

    const textResult = await parser.getText();
    if (textResult.total > MAX_PDF_PAGES) {
      throw new ExtractionError(
        'PDF_TOO_MANY_PAGES',
        `PDF exceeds maximum limit of ${MAX_PDF_PAGES} pages (found ${textResult.total}).`,
      );
    }

    const segments: RawTextSegment[] = [];
    for (const page of textResult.pages) {
      const cleaned = page.text.replace(/\r\n/g, '\n').trim();
      if (!cleaned) {
        continue;
      }
      // Split headings inside page if any, keeping page number intact
      const pageSegments = splitMarkdownSections(cleaned, page.num);
      for (const seg of pageSegments) {
        segments.push(seg);
      }
    }

    const chunks = chunkSegments(segments);
    if (chunks.length === 0) {
      throw new ExtractionError(
        'TEXT_EXTRACTION_EMPTY',
        'PDF has no extractable text layer (scanned/image-only PDF is not supported without OCR).',
      );
    }
    return chunks;
  } catch (err) {
    if (err instanceof ExtractionError) {
      throw err;
    }
    if (err instanceof PasswordException) {
      throw new ExtractionError('PDF_ENCRYPTED', 'Encrypted PDFs are not supported.');
    }
    if (
      err instanceof InvalidPDFException ||
      err instanceof FormatError ||
      (err instanceof Error && /password/i.test(err.message))
    ) {
      if (err instanceof Error && /password/i.test(err.message)) {
        throw new ExtractionError('PDF_ENCRYPTED', 'Encrypted PDFs are not supported.');
      }
      throw new ExtractionError('PDF_MALFORMED', 'PDF file is malformed or corrupted.');
    }
    throw new ExtractionError(
      'PDF_MALFORMED',
      err instanceof Error ? err.message : 'Failed to parse PDF.',
    );
  } finally {
    await parser.destroy().catch(() => undefined);
  }
}

