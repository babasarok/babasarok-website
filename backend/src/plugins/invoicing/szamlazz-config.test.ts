import { describe, expect, it } from "vitest";
import { szamlazzConfigFromEnv } from "./szamlazz-config";

const KEY = "a".repeat(42);

describe("szamlazzConfigFromEnv", () => {
  it("is off without a key", () => {
    expect(szamlazzConfigFromEnv({}, false)).toEqual({ mode: "off" });
    expect(szamlazzConfigFromEnv({}, true)).toEqual({ mode: "off" });
  });

  it("reads the test key outside production and the live key in it", () => {
    expect(szamlazzConfigFromEnv({ TEST_SZAMLAZZ_AGENT_KEY: KEY }, false)).toEqual({
      mode: "test",
      agentKey: KEY,
    });
    expect(szamlazzConfigFromEnv({ TEST_SZAMLAZZ_AGENT_KEY: KEY }, true)).toEqual({ mode: "off" });
    expect(szamlazzConfigFromEnv({ SZAMLAZZ_AGENT_KEY: KEY }, true)).toEqual({
      mode: "live",
      agentKey: KEY,
    });
    expect(szamlazzConfigFromEnv({ SZAMLAZZ_AGENT_KEY: KEY }, false)).toEqual({ mode: "off" });
  });

  it("rejects a key of the wrong shape instead of issuing with it", () => {
    expect(() => szamlazzConfigFromEnv({ TEST_SZAMLAZZ_AGENT_KEY: "short" }, false)).toThrow(
      /42 characters/
    );
  });
});
