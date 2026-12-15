import { describe, expect, it } from "vitest";
import { localePrefix, orderPageEmailUrl, orderPageLinkUrl, orderPageUrl } from "./order-page-link";

describe("the order page's locale prefix", () => {
  it.each([
    ["hu", "/hu"],
    ["sk", "/sk"],
    ["en", ""],
  ])("%s → %s", (languageCode, expected) => {
    expect(localePrefix(languageCode)).toBe(expected);
  });

  it("falls back to the default language for unknown codes", () => {
    expect(localePrefix("de")).toBe("/hu");
  });
});

describe("the order page's URL", () => {
  it("sits on the order's own site in the order's language", () => {
    expect(orderPageUrl("babasarok.net", "AB123", "hu")).toBe(
      "https://babasarok.net/hu/orders/AB123"
    );
    expect(orderPageUrl("babasarok.net", "AB123", "en")).toBe("https://babasarok.net/orders/AB123");
    expect(orderPageUrl("bellacot.eu", "AB123", "sk")).toBe("https://bellacot.eu/sk/orders/AB123");
  });

  it("falls back to the default brand for an unrecorded domain", () => {
    expect(orderPageUrl(null, "AB123", "en")).toBe("https://babasarok.net/orders/AB123");
  });

  it("keeps the order's brand in production when siteBase is a production brand origin", () => {
    expect(orderPageUrl("bellacot.eu", "AB123", "sk", "https://babasarok.net")).toBe(
      "https://bellacot.eu/sk/orders/AB123"
    );
    expect(orderPageUrl("babasarok.net", "AB123", "hu", "https://babasarok.net")).toBe(
      "https://babasarok.net/hu/orders/AB123"
    );
  });

  it("uses the preview or local siteBase instead of production brand domains outside production", () => {
    const preview = "https://feat-customer-order-page.babasarok-website.workers.dev";

    expect(orderPageUrl("babasarok.net", "AB123", "hu", preview)).toBe(
      `${preview}/hu/orders/AB123`
    );
    expect(orderPageUrl("bellacot.eu", "AB123", "en", `${preview}/`)).toBe(
      `${preview}/orders/AB123`
    );
    expect(
      orderPageLinkUrl(
        "feat-customer-order-page.babasarok-website.workers.dev",
        "AB123",
        "tok",
        "hu",
        preview
      )
    ).toBe(`${preview}/hu/orders/AB123?t=tok`);
    expect(orderPageUrl("localhost", "AB123", "hu", "http://localhost:4321")).toBe(
      "http://localhost:4321/hu/orders/AB123"
    );
  });

  it("carries the recovery token only on the capability link", () => {
    expect(orderPageLinkUrl("babasarok.net", "AB123", "tok en+x", "hu")).toBe(
      "https://babasarok.net/hu/orders/AB123?t=tok%20en%2Bx"
    );
  });

  it("includes the access token on email links when present and falls back to plain otherwise", () => {
    expect(orderPageEmailUrl("babasarok.net", "AB123", "tok123", "hu")).toBe(
      "https://babasarok.net/hu/orders/AB123?t=tok123"
    );
    expect(orderPageEmailUrl("babasarok.net", "AB123", null, "hu")).toBe(
      "https://babasarok.net/hu/orders/AB123"
    );
  });
});
