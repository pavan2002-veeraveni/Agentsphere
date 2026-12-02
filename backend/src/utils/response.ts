import { Response } from 'express';

export interface ApiEnvelope<T = unknown> {
  success: boolean;
  data: T | null;
  meta?: Record<string, unknown>;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
  correlationId?: string;
}

export function sendSuccess<T>(
  res: Response,
  data: T,
  statusCode = 200,
  meta?: Record<string, unknown>
): void {
  const correlationId = res.locals.correlationId as string | undefined;
  const payload: ApiEnvelope<T> = {
    success: true,
    data,
    ...(meta ? { meta } : {}),
    ...(correlationId ? { correlationId } : {}),
  };
  res.status(statusCode).json(payload);
}

export function sendError(
  res: Response,
  statusCode: number,
  code: string,
  message: string,
  details?: unknown
): void {
  const correlationId = res.locals.correlationId as string | undefined;
  const payload: ApiEnvelope<null> = {
    success: false,
    data: null,
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
    ...(correlationId ? { correlationId } : {}),
  };
  res.status(statusCode).json(payload);
}

export class AppError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
    public details?: unknown
  ) {
    super(message);
    this.name = 'AppError';
  }
}
