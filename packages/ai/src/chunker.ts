export interface RawTextSegment {
  page: number | null;
  section: string | null;
  text: string;
}

export interface DocumentChunkInput {
  ordinal: number;
  page: number | null;
  section: string | null;
  text: string;
}

export interface ChunkOptions {
  maxTokens?: number;
  overlapTokens?: number;
}

const DEFAULT_MAX_TOKENS = 500;
const DEFAULT_OVERLAP_TOKENS = 80;

export function estimateTokens(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) {
    return [];
  }
  return trimmed.split(/\s+/);
}

export function splitMarkdownSections(
  rawText: string,
  page: number | null = null,
): RawTextSegment[] {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return [];
  }

  const lines = normalized.split('\n');
  const segments: RawTextSegment[] = [];
  let currentSection: string | null = null;
  let buffer: string[] = [];

  const flush = () => {
    const content = buffer.join('\n').trim();
    if (content) {
      segments.push({ page, section: currentSection, text: content });
    }
    buffer = [];
  };

  for (const line of lines) {
    const headingMatch = /^(#{1,3})\s+(.+?)\s*$/.exec(line);
    if (headingMatch) {
      flush();
      currentSection = headingMatch[2] ?? null;
      buffer.push(line);
    } else {
      buffer.push(line);
    }
  }
  flush();

  return segments;
}

export function chunkSegments(
  segments: RawTextSegment[],
  options: ChunkOptions = {},
): DocumentChunkInput[] {
  const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
  const overlapTokens = Math.min(options.overlapTokens ?? DEFAULT_OVERLAP_TOKENS, maxTokens - 1);
  const chunks: DocumentChunkInput[] = [];
  let ordinal = 0;

  for (const seg of segments) {
    const words = estimateTokens(seg.text);
    if (words.length === 0) {
      continue;
    }

    if (words.length <= maxTokens) {
      chunks.push({
        ordinal,
        page: seg.page,
        section: seg.section,
        text: seg.text.trim(),
      });
      ordinal += 1;
      continue;
    }

    const step = Math.max(1, maxTokens - overlapTokens);
    for (let start = 0; start < words.length; start += step) {
      const slice = words.slice(start, start + maxTokens);
      if (slice.length === 0) {
        break;
      }
      chunks.push({
        ordinal,
        page: seg.page,
        section: seg.section,
        text: slice.join(' '),
      });
      ordinal += 1;
      if (start + maxTokens >= words.length) {
        break;
      }
    }
  }

  return chunks;
}

