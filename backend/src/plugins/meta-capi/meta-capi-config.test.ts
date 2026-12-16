import { describe, expect, it } from "vitest";
import {
  BABASAROK_DOMAIN,
  BELLACOT_DOMAIN,
  metaCapiConfigFromEnv,
  metaTargetForDomain,
} from "./meta-capi-config";

describe("metaCapiConfigFromEnv", () => {
  it("uses fake mode outside production when no tokens are set", () => {
    expect(metaCapiConfigFromEnv({}, false)).toEqual({ mode: "fake" });
  });

  it("uses disabled mode in production when no tokens are set", () => {
    expect(metaCapiConfigFromEnv({}, true)).toEqual({ mode: "disabled" });
  });

  it("loads per-domain pixel targets and optional test event codes", () => {
    const config = metaCapiConfigFromEnv(
      {
        META_CAPI_BABASAROK_PIXEL_ID: "1683952989437942",
        META_CAPI_BABASAROK_ACCESS_TOKEN: "tok-baba",
        META_CAPI_BABASAROK_TEST_EVENT_CODE: "TEST123",
        META_CAPI_BELLACOT_PIXEL_ID: "1818721342502307",
        META_CAPI_BELLACOT_ACCESS_TOKEN: "tok-bella",
      },
      true
    );

    expect(config).toEqual({
      mode: "live",
      targets: {
        [BABASAROK_DOMAIN]: {
          pixelId: "1683952989437942",
          accessToken: "tok-baba",
          testEventCode: "TEST123",
        },
        [BELLACOT_DOMAIN]: {
          pixelId: "1818721342502307",
          accessToken: "tok-bella",
        },
      },
    });
  });

  it("throws when only one half of a domain pair is set", () => {
    expect(() =>
      metaCapiConfigFromEnv({ META_CAPI_BABASAROK_PIXEL_ID: "1683952989437942" }, true)
    ).toThrow(/META_CAPI_BABASAROK_ACCESS_TOKEN/);

    expect(() =>
      metaCapiConfigFromEnv({ META_CAPI_BELLACOT_ACCESS_TOKEN: "tok-bella" }, false)
    ).toThrow(/META_CAPI_BELLACOT_PIXEL_ID/);

    expect(() =>
      metaCapiConfigFromEnv({ META_CAPI_BABASAROK_TEST_EVENT_CODE: "TEST123" }, false)
    ).toThrow(/META_CAPI_BABASAROK_TEST_EVENT_CODE/);
  });
});

describe("metaTargetForDomain", () => {
  it("returns null in disabled mode", () => {
    expect(metaTargetForDomain({ mode: "disabled" }, BABASAROK_DOMAIN)).toBeNull();
  });

  it("selects the matching domain pixel in live mode and strips www.", () => {
    const config = metaCapiConfigFromEnv(
      {
        META_CAPI_BABASAROK_PIXEL_ID: "1683952989437942",
        META_CAPI_BABASAROK_ACCESS_TOKEN: "tok-baba",
      },
      true
    );

    expect(metaTargetForDomain(config, "www.babasarok.net")?.pixelId).toBe("1683952989437942");
    expect(metaTargetForDomain(config, BELLACOT_DOMAIN)).toBeNull();
    expect(metaTargetForDomain(config, null)).toBeNull();
  });

  it("returns fake domain targets in fake mode", () => {
    expect(metaTargetForDomain({ mode: "fake" }, BELLACOT_DOMAIN)?.pixelId).toBe(
      "1818721342502307"
    );
    expect(metaTargetForDomain({ mode: "fake" }, BABASAROK_DOMAIN)?.pixelId).toBe(
      "1683952989437942"
    );
  });
});
