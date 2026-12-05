import { describe, expect, it } from "vitest";
import { FakeGlsClient } from "./fake-gls-client";
import { glsClientsFor, glsConfigFromEnv } from "./gls-config";

const LIVE = {
  MYGLS_HU_ACCOUNT_ID: "100021942",
  MYGLS_HU_EMAIL: "live@example.com",
  MYGLS_HU_PASSWORD: "live-secret",
};

const SK_LIVE = {
  MYGLS_SK_ACCOUNT_ID: "200000001",
  MYGLS_SK_EMAIL: "sk-live@example.com",
  MYGLS_SK_PASSWORD: "sk-live-secret",
};

const TEST = {
  TEST_MYGLS_HU_ACCOUNT_ID: "100000001",
  TEST_MYGLS_HU_EMAIL: "test@example.com",
  TEST_MYGLS_HU_PASSWORD: "test-secret",
};

const SK_TEST = {
  TEST_MYGLS_SK_ACCOUNT_ID: "200000002",
  TEST_MYGLS_SK_EMAIL: "sk-test@example.com",
  TEST_MYGLS_SK_PASSWORD: "sk-test-secret",
};

describe("glsConfigFromEnv outside production", () => {
  it("never uses the live accounts, even when their credentials are present", () => {
    expect(glsConfigFromEnv(LIVE, false)).toEqual({ mode: "fake", labelFormat: "A4_2x2" });

    expect(glsConfigFromEnv({ ...LIVE, ...TEST }, false)).toEqual({
      mode: "test",
      labelFormat: "A4_2x2",
      accounts: {
        HU: { username: "test@example.com", password: "test-secret", clientNumber: 100_000_001 },
      },
    });
  });

  it("uses the fake without test credentials", () => {
    expect(glsConfigFromEnv({}, false)).toEqual({ mode: "fake", labelFormat: "A4_2x2" });
    expect(glsConfigFromEnv({ TEST_MYGLS_HU_EMAIL: "" }, false).mode).toBe("fake");
  });

  it("enters the test mode on the Slovak account alone and the Hungarian one alone", () => {
    expect(glsConfigFromEnv(SK_TEST, false)).toEqual({
      mode: "test",
      labelFormat: "A4_2x2",
      accounts: {
        SK: {
          username: "sk-test@example.com",
          password: "sk-test-secret",
          clientNumber: 200_000_002,
        },
      },
    });

    expect(glsConfigFromEnv(TEST, false).mode).toBe("test");
  });

  it("refuses a half-configured account, naming the missing variable", () => {
    expect(() => glsConfigFromEnv({ ...TEST, TEST_MYGLS_HU_PASSWORD: undefined }, false)).toThrow(
      /TEST_MYGLS_HU_PASSWORD/
    );

    expect(() =>
      glsConfigFromEnv({ ...SK_TEST, TEST_MYGLS_SK_ACCOUNT_ID: undefined }, false)
    ).toThrow(/TEST_MYGLS_SK_ACCOUNT_ID/);

    expect(() => glsConfigFromEnv({ ...SK_TEST, TEST_MYGLS_SK_ACCOUNT_ID: "abc" }, false)).toThrow(
      /TEST_MYGLS_SK_ACCOUNT_ID: must be the numeric GLS client number/
    );
  });
});

describe("glsConfigFromEnv in production", () => {
  it("uses the live accounts and ignores the test ones", () => {
    expect(glsConfigFromEnv({ ...LIVE, ...SK_LIVE, ...TEST, ...SK_TEST }, true)).toEqual({
      mode: "live",
      labelFormat: "A4_2x2",
      accounts: {
        HU: { username: "live@example.com", password: "live-secret", clientNumber: 100_021_942 },
        SK: {
          username: "sk-live@example.com",
          password: "sk-live-secret",
          clientNumber: 200_000_001,
        },
      },
    });
  });

  it("boots on the Hungarian account alone — the Slovak one is optional", () => {
    expect(glsConfigFromEnv(LIVE, true)).toEqual({
      mode: "live",
      labelFormat: "A4_2x2",
      accounts: {
        HU: { username: "live@example.com", password: "live-secret", clientNumber: 100_021_942 },
      },
    });
  });

  it("refuses to fall back to the fake or the test accounts", () => {
    expect(() => glsConfigFromEnv({}, true)).toThrow(/MYGLS_HU_ACCOUNT_ID/);
    expect(() => glsConfigFromEnv(TEST, true)).toThrow(/live GLS account/);
    expect(() => glsConfigFromEnv(SK_TEST, true)).toThrow(/live GLS account/);
  });
});

describe("label format", () => {
  it("defaults to A4_2x2 and accepts the PDF formats", () => {
    expect(glsConfigFromEnv({ GLS_LABEL_FORMAT: "" }, false).labelFormat).toBe("A4_2x2");
    expect(glsConfigFromEnv({ GLS_LABEL_FORMAT: "Thermo" }, false).labelFormat).toBe("Thermo");
  });

  it("refuses anything else", () => {
    expect(() => glsConfigFromEnv({ GLS_LABEL_FORMAT: "ThermoZPL" }, false)).toThrow(
      /GLS_LABEL_FORMAT must be one of A4_2x2, A4_4x1, Thermo/
    );
  });
});

describe("glsClientsFor", () => {
  it("builds a fake per country for the fake mode", () => {
    const clients = glsClientsFor({ mode: "fake", labelFormat: "A4_2x2" });

    expect(clients.HU).toBeInstanceOf(FakeGlsClient);
    expect(clients.SK).toBeInstanceOf(FakeGlsClient);
  });

  it("builds a client per configured account only", () => {
    const clients = glsClientsFor({
      mode: "test",
      labelFormat: "A4_2x2",
      accounts: {
        HU: { username: "test@example.com", password: "test-secret", clientNumber: 100_000_001 },
      },
    });

    expect(clients.HU).toBeDefined();
    expect(clients.SK).toBeUndefined();
  });
});
