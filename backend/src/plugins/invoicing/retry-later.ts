const SZAMLAZZ_BUSY_MARK = "[szamlazz-busy]";

const SZAMLAZZ_TRANSPORT_MARK = "[szamlazz-transport]";

export class SzamlazzBusy extends Error {
  constructor(message: string) {
    super(`${SZAMLAZZ_BUSY_MARK} ${message}`);
  }
}

export class SzamlazzTransportError extends Error {
  constructor(message: string) {
    super(`${SZAMLAZZ_TRANSPORT_MARK} ${message}`);
  }
}

export function invoicingRetryDelay(
  error: string | undefined,
  attemptsMade: number,
  busyDelayMs: number
): number {
  if (error?.startsWith(SZAMLAZZ_BUSY_MARK) || error?.startsWith(SZAMLAZZ_TRANSPORT_MARK)) {
    return busyDelayMs * attemptsMade;
  }

  return 1000;
}
