import { describe, expect, it } from "vitest";
import {
  channelToken,
  frontendVarFlags,
  runtimeEnvFragment,
  withoutRuntimeKeys,
} from "./deploy-runtime-env";

const LIVE = {
  MYGLS_HU_ACCOUNT_ID: "100021942",
  MYGLS_HU_EMAIL: "live@example.com",
  MYGLS_HU_PASSWORD: "p$ss#word x",
};

const TEST = {
  TEST_MYGLS_HU_ACCOUNT_ID: "100000001",
  TEST_MYGLS_HU_EMAIL: "test@example.com",
  TEST_MYGLS_HU_PASSWORD: "test-secret",
};

const SK_LIVE = {
  MYGLS_SK_ACCOUNT_ID: "200000001",
  MYGLS_SK_EMAIL: "sk-live@example.com",
  MYGLS_SK_PASSWORD: "sk-secret",
};

const SK_TEST = {
  TEST_MYGLS_SK_ACCOUNT_ID: "200000002",
  TEST_MYGLS_SK_EMAIL: "sk-test@example.com",
  TEST_MYGLS_SK_PASSWORD: "sk-test-secret",
};

describe("runtimeEnvFragment", () => {
  it("never carries the live GLS accounts into a preview", () => {
    const fragment = runtimeEnvFragment("preview", {
      ...LIVE,
      ...TEST,
      ...SK_LIVE,
      ...SK_TEST,
      CLOUDFLARE_EMAIL_TOKEN: "token",
    });

    expect(fragment).toEqual({
      ok: true,
      text:
        "TEST_MYGLS_HU_ACCOUNT_ID='100000001'\n" +
        "TEST_MYGLS_HU_EMAIL='test@example.com'\n" +
        "TEST_MYGLS_HU_PASSWORD='test-secret'\n" +
        "TEST_MYGLS_SK_ACCOUNT_ID='200000002'\n" +
        "TEST_MYGLS_SK_EMAIL='sk-test@example.com'\n" +
        "TEST_MYGLS_SK_PASSWORD='sk-test-secret'\n",
    });
  });

  it("carries the optional Slovak account into prod next to the Hungarian one", () => {
    const fragment = runtimeEnvFragment("prod", { ...LIVE, ...SK_LIVE });

    expect(fragment.ok && fragment.text).toContain("MYGLS_SK_ACCOUNT_ID='200000001'\n");
    expect(fragment.ok && fragment.text).toContain("MYGLS_SK_PASSWORD='sk-secret'\n");
    expect(fragment.ok && fragment.text).toContain("MYGLS_HU_ACCOUNT_ID='100021942'\n");
  });

  it("carries each Számlázz.hu account with its own invoice prefix, never the other stack's", () => {
    const source = {
      SZAMLAZZ_AGENT_KEY: "live-agent-key",
      SZAMLAZZ_INVOICE_PREFIX: "WEB",
      TEST_SZAMLAZZ_AGENT_KEY: "test-agent-key",
      TEST_SZAMLAZZ_INVOICE_PREFIX: "BAB",
    };

    expect(runtimeEnvFragment("preview", source)).toEqual({
      ok: true,
      text: "TEST_SZAMLAZZ_AGENT_KEY='test-agent-key'\nTEST_SZAMLAZZ_INVOICE_PREFIX='BAB'\n",
    });

    const prod = runtimeEnvFragment("prod", { ...LIVE, ...source });

    expect(prod.ok && prod.text).toContain(
      "SZAMLAZZ_AGENT_KEY='live-agent-key'\nSZAMLAZZ_INVOICE_PREFIX='WEB'\n"
    );
    expect(prod.ok && prod.text).not.toContain("TEST_SZAMLAZZ");
  });

  it("never carries the live Barion shop into a preview; the sandbox shop rides along and the API origin is derived", () => {
    const fragment = runtimeEnvFragment(
      "preview",
      {
        BARION_POS_KEY: "live-poskey",
        BARION_PAYEE_EMAIL: "live@babasarok.net",
        TEST_BARION_POS_KEY: "sandbox-poskey",
        TEST_BARION_PAYEE_EMAIL: "sandbox@example.test",
      },
      { slug: "docs-adr-0019-barion-payment" }
    );

    expect(fragment).toEqual({
      ok: true,
      text:
        "TEST_BARION_POS_KEY='sandbox-poskey'\n" +
        "TEST_BARION_PAYEE_EMAIL='sandbox@example.test'\n" +
        "PUBLIC_API_URL='https://api-docs-adr-0019-barion-payment.babasarok.net'\n",
    });
  });

  it("carries the live account, email transport and label format into prod, not the test account, and derives the Barion origins", () => {
    const fragment = runtimeEnvFragment("prod", {
      ...LIVE,
      ...TEST,
      CLOUDFLARE_EMAIL_TOKEN: "token",
      GLS_LABEL_FORMAT: "A4_4x1",
      BARION_POS_KEY: "live-poskey",
      BARION_PAYEE_EMAIL: "live@babasarok.net",
      PUBLIC_VENDURE_API_URL: "https://api.babasarok.net",
      SITE_URL: "https://babasarok.net",
    });

    expect(fragment).toEqual({
      ok: true,
      text:
        "CLOUDFLARE_EMAIL_TOKEN='token'\n" +
        "MYGLS_HU_ACCOUNT_ID='100021942'\n" +
        "MYGLS_HU_EMAIL='live@example.com'\n" +
        "MYGLS_HU_PASSWORD='p$ss#word x'\n" +
        "GLS_LABEL_FORMAT='A4_4x1'\n" +
        "BARION_POS_KEY='live-poskey'\n" +
        "BARION_PAYEE_EMAIL='live@babasarok.net'\n" +
        "PUBLIC_API_URL='https://api.babasarok.net'\n" +
        "BARION_REDIRECT_BASE='https://babasarok.net'\n",
    });
  });

  it("stops a prod deploy without the live account, naming where to set it", () => {
    const fragment = runtimeEnvFragment("prod", { MYGLS_HU_EMAIL: "live@example.com" });

    expect(fragment.ok).toBe(false);

    if (fragment.ok) {
      return;
    }

    expect(fragment.problems).toHaveLength(2);
    expect(fragment.problems[0]).toMatch(/^MYGLS_HU_ACCOUNT_ID is missing: set it in Cloudflare/);
  });

  it("lets a preview deploy without the test account (the backend falls back to the fake)", () => {
    expect(runtimeEnvFragment("preview", {})).toEqual({ ok: true, text: "\n" });
  });

  it("derives the preview API origin only when the slug is known", () => {
    const fragment = runtimeEnvFragment("preview", {}, { slug: "some-branch" });

    expect(fragment).toEqual({
      ok: true,
      text: "PUBLIC_API_URL='https://api-some-branch.babasarok.net'\n",
    });
  });

  it("refuses values the single-quoted env file cannot carry", () => {
    const fragment = runtimeEnvFragment("prod", { ...LIVE, MYGLS_HU_PASSWORD: "it's" });

    expect(fragment).toEqual({
      ok: false,
      problems: [
        "MYGLS_HU_PASSWORD contains a single quote or a line break, which the env file cannot carry",
      ],
    });
  });
});

describe("withoutRuntimeKeys", () => {
  it("keeps the live accounts out of the dashboard build, and the build's own variables in", () => {
    expect(
      withoutRuntimeKeys({
        BARION_POS_KEY: "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0",
        BARION_PAYEE_EMAIL: "shop@example.com",
        SZAMLAZZ_AGENT_KEY: "live-agent-key",
        SZAMLAZZ_IPN_TOKEN: "live-ipn-token",
        TEST_BARION_POS_KEY: "test-pos-key",
        ...LIVE,
        PATH: "/usr/bin",
        PUBLIC_VENDURE_API_URL: "https://api.babasarok.net",
      })
    ).toEqual({ PATH: "/usr/bin", PUBLIC_VENDURE_API_URL: "https://api.babasarok.net" });
  });
});

describe("frontendVarFlags", () => {
  it("carries a present frontend variable as a wrangler --var flag", () => {
    expect(frontendVarFlags({ EUR_STOREFRONT_TOKEN: "f80dea99" })).toEqual([
      "--var",
      "EUR_STOREFRONT_TOKEN:f80dea99",
    ]);
  });

  it("binds nothing when the build environment has no frontend variable", () => {
    expect(frontendVarFlags({})).toEqual([]);
  });

  it("refuses values the --var flag cannot carry", () => {
    expect(() => frontendVarFlags({ EUR_STOREFRONT_TOKEN: "a:b" })).toThrow(
      /character the wrangler --var flag cannot carry/
    );
  });
});

describe("channelToken", () => {
  it("carries the build variable that both sides of the storefront read", () => {
    expect(channelToken({ EUR_STOREFRONT_TOKEN: "f80dea99" })).toBe("f80dea99");
  });

  it("binds and writes nothing when the build environment has no token", () => {
    expect(channelToken({})).toBeUndefined();
    expect(channelToken({ EUR_STOREFRONT_TOKEN: "   " })).toBeUndefined();
  });

  it("refuses characters the stack .env or the remote argv cannot carry", () => {
    for (const value of ["a'b", "a\nb", "a\rb", "a:b", "a$b"]) {
      expect(() => channelToken({ EUR_STOREFRONT_TOKEN: value })).toThrow(
        /character the deploy cannot carry/
      );
    }
  });
});
