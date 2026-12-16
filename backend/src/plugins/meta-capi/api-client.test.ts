import { describe, expect, it, vi } from "vitest";
import { createMetaCapiApiClient, META_GRAPH_API_VERSION } from "./api-client";
import { MetaCapiError, type MetaCapiEvent } from "./meta-capi-client";

const SAMPLE_EVENT: MetaCapiEvent = {
  event_name: "Purchase",
  event_time: 1_765_000_000,
  event_id: "ORDER-1",
  event_source_url: "https://babasarok.net/",
  action_source: "website",
  user_data: {
    em: ["a".repeat(64)],
    fbp: "fb.1.1596403881668.1116446470",
  },
  custom_data: {
    currency: "HUF",
    value: 19_900,
    content_type: "product",
    content_ids: ["10"],
    contents: [{ id: "10", quantity: 1, item_price: 19_900 }],
    order_id: "ORDER-1",
  },
};

describe("createMetaCapiApiClient", () => {
  it("posts events to Graph v27.0 with optional test_event_code", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json(
        { events_received: 1, fbtrace_id: "trace-1" },
        {
          status: 200,
          headers: { "content-type": "application/json" },
        }
      )
    );

    const client = createMetaCapiApiClient({ fetch: mockFetch });
    const result = await client.sendEvents({
      pixelId: "1683952989437942",
      accessToken: "secret-token",
      events: [SAMPLE_EVENT],
      testEventCode: "TEST999",
    });

    expect(result).toEqual({ eventsReceived: 1, fbtraceId: "trace-1", messages: [] });
    expect(mockFetch).toHaveBeenCalledTimes(1);

    const [url, init] = mockFetch.mock.calls[0];

    expect(url).toBe(
      `https://graph.facebook.com/${META_GRAPH_API_VERSION}/1683952989437942/events?access_token=secret-token`
    );
    expect(init?.method).toBe("POST");
    expect(typeof init?.body === "string" ? JSON.parse(init.body) : null).toEqual({
      data: [SAMPLE_EVENT],
      test_event_code: "TEST999",
    });
  });

  it("classifies code 190 as non-retryable invalidToken", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json(
        {
          error: {
            message: "Error validating access token",
            type: "OAuthException",
            code: 190,
            error_subcode: 463,
            fbtrace_id: "trace-190",
          },
        },
        { status: 400 }
      )
    );

    const client = createMetaCapiApiClient({ fetch: mockFetch });

    try {
      await client.sendEvents({
        pixelId: "1683952989437942",
        accessToken: "expired",
        events: [SAMPLE_EVENT],
      });
      expect.unreachable();
    } catch (error) {
      if (!(error instanceof MetaCapiError)) {
        expect.unreachable();
      }

      expect(error.failure.kind).toBe("invalidToken");
      expect(error.isRetryable()).toBe(false);
    }
  });

  it("classifies throttle codes (4, 17, 341, 80004) as retryable throttled", async () => {
    for (const code of [4, 17, 341, 80_004]) {
      const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
        Response.json(
          {
            error: { message: "Rate limit", code, fbtrace_id: `trace-${code}` },
          },
          { status: 400 }
        )
      );

      const client = createMetaCapiApiClient({ fetch: mockFetch });

      try {
        await client.sendEvents({
          pixelId: "1683952989437942",
          accessToken: "tok",
          events: [SAMPLE_EVENT],
        });
        expect.unreachable();
      } catch (error) {
        if (!(error instanceof MetaCapiError)) {
          expect.unreachable();
        }

        expect(error.failure.kind).toBe("throttled");
        expect(error.isRetryable()).toBe(true);
      }
    }
  });

  it("classifies HTTP 5xx and transient Graph codes as retryable transient", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json(
        { error: { message: "Temporary issue", code: 2 } },
        {
          status: 500,
        }
      )
    );

    const client = createMetaCapiApiClient({ fetch: mockFetch });

    try {
      await client.sendEvents({
        pixelId: "1683952989437942",
        accessToken: "tok",
        events: [SAMPLE_EVENT],
      });
      expect.unreachable();
    } catch (error) {
      if (!(error instanceof MetaCapiError)) {
        expect.unreachable();
      }

      expect(error.failure.kind).toBe("transient");
      expect(error.isRetryable()).toBe(true);
    }
  });

  it("classifies network errors as retryable unreachable", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("fetch failed"));
    const client = createMetaCapiApiClient({ fetch: mockFetch });

    try {
      await client.sendEvents({
        pixelId: "1683952989437942",
        accessToken: "tok",
        events: [SAMPLE_EVENT],
      });
      expect.unreachable();
    } catch (error) {
      if (!(error instanceof MetaCapiError)) {
        expect.unreachable();
      }

      expect(error.failure.kind).toBe("unreachable");
      expect(error.isRetryable()).toBe(true);
    }
  });
});
