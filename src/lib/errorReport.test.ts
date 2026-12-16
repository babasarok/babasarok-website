import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportClientError, shouldIgnoreClientError, type ClientErrorReport } from "./errorReport";

const IAB_STACK = [
  "Error: Error invoking postMessage: Java object is gone",
  "    at logPerformance (iabjs://navigation_performance_logger_android:14:2317)",
  "    at postMessage (iabjs://navigation_performance_logger_android:9:1180)",
].join("\n");

const SITE_STACK = [
  "TypeError: Failed to fetch",
  "    at fetchWithTimeout (/_astro/transport.BQz1Kx.js:1:2345)",
  "    at loadCatalog (/_astro/store.Cx8mNo.js:1:972)",
].join("\n");

function report(overrides: Partial<ClientErrorReport>): ClientErrorReport {
  return { kind: "uncaught", message: "TypeError: boom", ...overrides };
}

describe("shouldIgnoreClientError", () => {
  describe("third-party and browser noise", () => {
    it("ignores a cross-origin Script error. without a stack", () => {
      expect(shouldIgnoreClientError(report({ message: "Script error." }))).toBe(true);
      expect(shouldIgnoreClientError(report({ message: "Script error.", stack: "" }))).toBe(true);
    });

    it("ignores errors thrown by Meta in-app browser scripts", () => {
      expect(
        shouldIgnoreClientError(
          report({
            message: "Error: Error invoking postMessage: Java object is gone",
            stack: IAB_STACK,
          })
        )
      ).toBe(true);
    });

    it("ignores view transitions aborted by viewport changes", () => {
      expect(
        shouldIgnoreClientError(
          report({
            message:
              "InvalidStateError: Transition was aborted because of invalid state. Viewport size changed",
            stack: SITE_STACK,
          })
        )
      ).toBe(true);
    });
  });

  describe("real errors", () => {
    it("keeps fetch failures with a site stack", () => {
      expect(
        shouldIgnoreClientError(
          report({ message: "TypeError: Failed to fetch", stack: SITE_STACK })
        )
      ).toBe(false);
    });

    it("keeps a Script error. that carries a stack", () => {
      expect(shouldIgnoreClientError(report({ message: "Script error.", stack: SITE_STACK }))).toBe(
        false
      );
    });

    it("keeps unrelated InvalidStateError messages", () => {
      expect(
        shouldIgnoreClientError(
          report({
            message: "InvalidStateError: The object is in an invalid state.",
            stack: SITE_STACK,
          })
        )
      ).toBe(false);
    });
  });

  describe("order reports", () => {
    it("never filters an order report matching a noise pattern", () => {
      expect(shouldIgnoreClientError({ kind: "order", message: "Script error." })).toBe(false);
      expect(
        shouldIgnoreClientError({
          kind: "order",
          message: "Error: Error invoking postMessage: Java object is gone",
          stack: IAB_STACK,
        })
      ).toBe(false);
      expect(
        shouldIgnoreClientError({
          kind: "order",
          message:
            "InvalidStateError: Transition was aborted because of invalid state. Viewport size changed",
        })
      ).toBe(false);
    });
  });
});

describe("reportClientError", () => {
  const sent: Array<{ url: string; body: unknown }> = [];

  const sendBeacon = vi.fn((url: string, body: string) => {
    sent.push({ url, body: JSON.parse(body) });
    return true;
  });

  const fetchMock = vi.fn<typeof globalThis.fetch>(() =>
    Promise.resolve(new Response(null, { status: 201 }))
  );

  beforeEach(() => {
    sent.length = 0;
    sendBeacon.mockClear();
    fetchMock.mockClear();
    vi.stubGlobal("navigator", { sendBeacon, userAgent: "vitest" });
    vi.stubGlobal("location", { href: "https://babasarok.net/termekek" });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends non-ignored uncaught errors to /client-errors", () => {
    reportClientError(report({ message: "TypeError: Failed to fetch", stack: SITE_STACK }));

    expect(sendBeacon).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sent).toEqual([
      {
        url: "/client-errors",
        body: {
          kind: "uncaught",
          message: "TypeError: Failed to fetch",
          stack: SITE_STACK,
          url: "https://babasarok.net/termekek",
          userAgent: "vitest",
        },
      },
    ]);
  });

  it("sends order reports even when they look like noise", () => {
    reportClientError({ kind: "order", message: "Script error." });

    expect(sendBeacon).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("drops ignored uncaught noise without touching the network", () => {
    reportClientError(report({ message: "Script error." }));
    reportClientError(
      report({
        message: "Error: Error invoking postMessage: Java object is gone",
        stack: IAB_STACK,
      })
    );
    reportClientError(
      report({
        message:
          "InvalidStateError: Transition was aborted because of invalid state. Viewport size changed",
      })
    );

    expect(sendBeacon).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
