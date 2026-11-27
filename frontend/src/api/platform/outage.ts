/**
 * Kept as a thin wrapper for the platform pages. The gateway no longer maps
 * upstream failures to 424, so there is no outage envelope to detect here.
 */
export class OutageError extends Error {
  readonly service?: string;
  readonly retryAfter: number;

  constructor(body: { service?: string; message?: string; retryAfter?: unknown }) {
    super(body.message ?? 'The service is temporarily unavailable');
    this.name = 'OutageError';
    this.service = body.service;
    this.retryAfter = Number(body.retryAfter) || 0;
  }
}

export const isOutageError = (error: unknown): error is OutageError =>
  error instanceof OutageError;

export const apiFetch = async (
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> => fetch(input, init);
