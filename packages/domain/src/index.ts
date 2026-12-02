import { codePointLength, trimAndCountCodePoints } from '@supportdesk/contracts';
import { AppError } from './errors.js';

export { AppError, codePointLength, trimAndCountCodePoints };
export * from './rules.js';
export * from './ticket-transitions.js';
export * from './password.js';
export * from './drafts.js';
export * from './redaction.js';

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
