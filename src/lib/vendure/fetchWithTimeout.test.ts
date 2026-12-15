import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchWithTimeout } from "./fetchWithTimeout";

const nativeTimeoutDescriptor = Object.getOwnPropertyDescriptor(AbortSignal, "timeout");

interface FetchRecorder {
  fetch: typeof fetch;
  signal: () => AbortSignal | null | undefined;
}

interface AbortRecorder {
  fetch: typeof fetch;
  aborted: () => boolean;
}

function withoutNativeTimeout(): void {
  Reflect.deleteProperty(AbortSignal, "timeout");
}

function fetchRecordingSignal(response: () => Promise<Response>): FetchRecorder {
  let receivedSignal: AbortSignal | null | undefined;

  return {
    signal: () => receivedSignal,
    fetch: (_input, init) => {
      receivedSignal = init?.signal ?? null;

      return response();
    },
  };
}

function fetchRecordingAborts(respond: (signal: AbortSignal) => Promise<Response>): AbortRecorder {
  let aborted = false;

  return {
    aborted: () => aborted,
    fetch: (_input, init) => {
      if (init === undefined || init.signal === undefined || init.signal === null) {
        return Promise.reject(new Error("missing abort signal"));
      }

      const signal = init.signal;

      signal.addEventListener("abort", () => {
        aborted = true;
      });

      return respond(signal);
    },
  };
}

describe("fetchWithTimeout", () => {
  afterEach(() => {
    vi.restoreAllMocks();

    if (nativeTimeoutDescriptor !== undefined) {
      Object.defineProperty(AbortSignal, "timeout", nativeTimeoutDescriptor);
    }

    vi.useRealTimers();
  });

  it("passes the AbortSignal.timeout signal to fetch when the API is available", async () => {
    const nativeSignal = AbortSignal.abort();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(nativeSignal);
    const recorder = fetchRecordingSignal(() => Promise.resolve(Response.json({ data: { n: 3 } })));

    await fetchWithTimeout(1234, recorder.fetch)("http://api.test");

    expect(timeout).toHaveBeenCalledWith(1234);
    expect(recorder.signal()).toBe(nativeSignal);
  });

  it("passes an AbortController signal to fetch without throwing when AbortSignal.timeout is missing", async () => {
    withoutNativeTimeout();
    const recorder = fetchRecordingSignal(() => Promise.resolve(Response.json({ data: { n: 3 } })));

    const response = await fetchWithTimeout(1234, recorder.fetch)("http://api.test");

    expect(response).toBeInstanceOf(Response);
    expect(recorder.signal()).toBeInstanceOf(AbortSignal);
  });

  it("aborts the request after the timeout when AbortSignal.timeout is missing", async () => {
    withoutNativeTimeout();
    vi.useFakeTimers();
    const recorder = fetchRecordingAborts((signal) => {
      return new Promise<Response>((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          reject(new Error("abort signal fired"));
        });
      });
    });

    const pending = fetchWithTimeout(1234, recorder.fetch)("http://api.test");

    vi.advanceTimersByTime(1234);

    await expect(pending).rejects.toThrow("abort signal fired");
    expect(recorder.aborted()).toBe(true);
  });

  it("clears the abort timer when fetch resolves before the timeout", async () => {
    withoutNativeTimeout();
    vi.useFakeTimers();
    const recorder = fetchRecordingAborts(() => Promise.resolve(Response.json({ data: { n: 3 } })));

    await fetchWithTimeout(1234, recorder.fetch)("http://api.test");
    vi.advanceTimersByTime(1234);

    expect(recorder.aborted()).toBe(false);
  });

  it("clears the abort timer when fetch rejects before the timeout", async () => {
    withoutNativeTimeout();
    vi.useFakeTimers();
    const recorder = fetchRecordingAborts(() => Promise.reject(new Error("network down")));

    await expect(fetchWithTimeout(1234, recorder.fetch)("http://api.test")).rejects.toThrow(
      "network down"
    );
    vi.advanceTimersByTime(1234);

    expect(recorder.aborted()).toBe(false);
  });
});
