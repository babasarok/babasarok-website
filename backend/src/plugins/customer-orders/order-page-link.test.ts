import { describe, expect, it } from "vitest";
import { localePrefix, orderPageLinkUrl, orderPageUrl } from "./order-page-link";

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

  it("carries the recovery token only on the capability link", () => {
    expect(orderPageLinkUrl("babasarok.net", "AB123", "tok en+x", "hu")).toBe(
      "https://babasarok.net/hu/orders/AB123?t=tok%20en%2Bx"
    );
  });
});
