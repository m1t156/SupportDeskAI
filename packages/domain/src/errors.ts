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

