import type { ErrorCode } from '@supportdesk/contracts';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: ErrorCode;
  public readonly fieldErrors?: Record<string, string[]>;

  constructor(options: {
    statusCode: number;
    code: ErrorCode;
    message: string;
    fieldErrors?: Record<string, string[]>;
  }) {
    super(options.message);
    this.name = 'AppError';
    this.statusCode = options.statusCode;
    this.code = options.code;
    this.fieldErrors = options.fieldErrors;
  }
}

export function codePointLength(input: string): number {
  let count = 0;
  for (const _ of input) {
    count += 1;
  }
  return count;
}

export function trimAndCountCodePoints(input: string): { trimmed: string; length: number } {
  const trimmed = input.trim();
  return { trimmed, length: codePointLength(trimmed) };
}

export function calculateLineSubtotalMinor(quantity: number, unitPriceMinor: number): number {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: 'Quantity must be a positive integer.',
    });
  }
  if (!Number.isInteger(unitPriceMinor) || unitPriceMinor < 0) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: 'Unit price must be a non-negative integer in minor units.',
    });
  }
  return quantity * unitPriceMinor;
}

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = {
  now: () => new Date(),
};

