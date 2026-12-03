/** Marks the job error the backoff spaces out (`invoicingRetryDelay`). */
const SZAMLAZZ_BUSY_MARK = "[szamlazz-busy]";

export class SzamlazzBusy extends Error {
  constructor(message: string) {
    super(`${SZAMLAZZ_BUSY_MARK} ${message}`);
  }
}

/**
 * The job queue's backoff: a job Számlázz.hu asked to retry later waits
 * `busyDelayMs` times its attempt count (a few minutes, as the Agent asks);
 * every other retry keeps Vendure's default second.
 */
export function invoicingRetryDelay(
  error: string | undefined,
  attemptsMade: number,
  busyDelayMs: number
): number {
  if (error?.startsWith(SZAMLAZZ_BUSY_MARK)) {
    return busyDelayMs * attemptsMade;
  }

  return 1000;
}
