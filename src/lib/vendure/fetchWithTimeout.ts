export function fetchWithTimeout(
  timeoutMs: number,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init)
): typeof fetch {
  if (hasNativeTimeout()) {
    return (input, init) => fetchImpl(input, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  }

  return (input, init) => requestWithControllerTimeout(input, init, fetchImpl, timeoutMs);
}

function requestWithControllerTimeout(
  input: Parameters<typeof fetch>[0],
  init: RequestInit | undefined,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();

  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  return fetchImpl(input, { ...init, signal: controller.signal }).finally(() => {
    clearTimeout(timer);
  });
}

function hasNativeTimeout(): boolean {
  return typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function";
}
