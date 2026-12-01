import { z } from 'zod';
import { AppError } from '@supportdesk/domain';

const UuidParamSchema = z.string().uuid();

export function parseUuidParam(raw: unknown, label: string): string {
  const parsed = UuidParamSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: `Invalid ${label} id.`,
    });
  }
  return parsed.data;
}

export function parseBody<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw ?? {});
  if (!parsed.success) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: 'Validation failed.',
      fieldErrors: parsed.error.flatten().fieldErrors as Record<string, string[]>,
    });
  }
  return parsed.data;
}

