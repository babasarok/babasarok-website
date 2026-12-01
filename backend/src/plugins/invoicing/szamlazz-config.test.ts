import { describe, expect, it } from "vitest";
import { szamlazzConfigFromEnv } from "./szamlazz-config";

const KEY = "a".repeat(42);
const TEST_PREFIX = "BAB";
const LIVE_PREFIX = "WEB";

describe("szamlazzConfigFromEnv", () => {
  it("is off without a key, issuing through the fake agent under the FAKE prefix", () => {
    expect(szamlazzConfigFromEnv({}, false)).toEqual({ mode: "off", prefix: "FAKE" });
    expect(szamlazzConfigFromEnv({}, true)).toEqual({ mode: "off", prefix: "FAKE" });
  });

  it("keeps the environment's prefix for the fake agent when one is set", () => {
    expect(szamlazzConfigFromEnv({ TEST_SZAMLAZZ_INVOICE_PREFIX: TEST_PREFIX }, false)).toEqual({
      mode: "off",
      prefix: TEST_PREFIX,
    });
  });

  it("reads the test key and prefix outside production and the live ones in it", () => {
    const source = {
      TEST_SZAMLAZZ_AGENT_KEY: KEY,
      TEST_SZAMLAZZ_INVOICE_PREFIX: TEST_PREFIX,
      SZAMLAZZ_AGENT_KEY: KEY,
      SZAMLAZZ_INVOICE_PREFIX: LIVE_PREFIX,
    };

    expect(szamlazzConfigFromEnv(source, false)).toEqual({
      mode: "test",
      agentKey: KEY,
      prefix: TEST_PREFIX,
    });
    expect(szamlazzConfigFromEnv(source, true)).toEqual({
      mode: "live",
      agentKey: KEY,
      prefix: LIVE_PREFIX,
    });
  });

  it("never reads the other environment's key or prefix", () => {
    expect(
      szamlazzConfigFromEnv(
        { TEST_SZAMLAZZ_AGENT_KEY: KEY, TEST_SZAMLAZZ_INVOICE_PREFIX: TEST_PREFIX },
        true
      )
    ).toEqual({ mode: "off", prefix: "FAKE" });
    expect(
      szamlazzConfigFromEnv(
        { SZAMLAZZ_AGENT_KEY: KEY, SZAMLAZZ_INVOICE_PREFIX: LIVE_PREFIX },
        false
      )
    ).toEqual({ mode: "off", prefix: "FAKE" });
  });

  it("refuses a key without its prefix instead of issuing under an unregistered one", () => {
    expect(() => szamlazzConfigFromEnv({ SZAMLAZZ_AGENT_KEY: KEY }, true)).toThrow(
      /SZAMLAZZ_INVOICE_PREFIX/
    );
    expect(() =>
      szamlazzConfigFromEnv({ SZAMLAZZ_AGENT_KEY: KEY, SZAMLAZZ_INVOICE_PREFIX: "" }, true)
    ).toThrow(/SZAMLAZZ_INVOICE_PREFIX/);
    expect(() => szamlazzConfigFromEnv({ TEST_SZAMLAZZ_AGENT_KEY: KEY }, false)).toThrow(
      /TEST_SZAMLAZZ_INVOICE_PREFIX/
    );
  });

  it("rejects a prefix Számlázz.hu cannot register (1–5 unaccented capitals or digits)", () => {
    for (const prefix of ["W EB", "web", "BABWEB", "ÉB"]) {
      expect(() =>
        szamlazzConfigFromEnv({ SZAMLAZZ_AGENT_KEY: KEY, SZAMLAZZ_INVOICE_PREFIX: prefix }, true)
      ).toThrow(/SZAMLAZZ_INVOICE_PREFIX/);
    }

    expect(
      szamlazzConfigFromEnv({ SZAMLAZZ_AGENT_KEY: KEY, SZAMLAZZ_INVOICE_PREFIX: "BABW2" }, true)
    ).toMatchObject({ prefix: "BABW2" });
  });

  it("rejects a key of the wrong shape instead of issuing with it", () => {
    expect(() =>
      szamlazzConfigFromEnv(
        { TEST_SZAMLAZZ_AGENT_KEY: "short", TEST_SZAMLAZZ_INVOICE_PREFIX: TEST_PREFIX },
        false
      )
    ).toThrow(/42 characters/);
  });
});
