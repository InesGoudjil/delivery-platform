export type BillingErrorStatus = 400 | 403 | 404 | 409 | 503;

/**
 * Expected billing, permission, or state error whose message is safe to return to the caller
 * with an accurate non-500 HTTP status code (preventing noisy 500 alerts in observability).
 */
export class BillingError extends Error {
  readonly statusCode: BillingErrorStatus;
  readonly code?: string;

  constructor(message: string, statusCode: BillingErrorStatus = 400, code?: string) {
    super(message);
    this.name = 'BillingError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function isBillingError(err: unknown): err is BillingError {
  return err instanceof BillingError;
}
