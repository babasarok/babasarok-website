import { describe, expect, it } from "vitest";
import { messageLanguage, messages, orderLanguage } from "./messages";

describe("messageLanguage", () => {
  it("maps the site locales and falls back to Hungarian", () => {
    expect(messageLanguage("en")).toBe("en");
    expect(messageLanguage("hu")).toBe("hu");
    expect(messageLanguage("sk")).toBe("sk");
    expect(messageLanguage("de")).toBe("hu");
    expect(messageLanguage("")).toBe("hu");
  });
});

describe("orderLanguage", () => {
  it("is the language recorded at placement", () => {
    expect(orderLanguage({ customFields: { languageCode: "en" } })).toBe("en");
    expect(orderLanguage({ customFields: { languageCode: "hu" } })).toBe("hu");
    expect(orderLanguage({ customFields: { languageCode: "sk" } })).toBe("sk");
  });

  it("falls back to Hungarian for orders placed before the record", () => {
    expect(orderLanguage({ customFields: { languageCode: null } })).toBe("hu");
  });
});

describe("messages", () => {
  it("formats the same message in every language", () => {
    expect(messages("hu").deliveryFree()).toBe("ingyenes");
    expect(messages("en").deliveryFree()).toBe("free");
    expect(messages("sk").deliveryFree()).toBe("zadarmo");
  });

  it("falls back to Hungarian for unknown languages", () => {
    expect(messages("de").deliveryFree()).toBe("ingyenes");
  });

  it("declines Slovak production times by count", () => {
    expect(messages("sk").productionTime(1)).toBe("1 deň");
    expect(messages("sk").productionTime(3)).toBe("3 dni");
    expect(messages("sk").productionTime(5)).toBe("5 dní");
    expect(messages("sk").productionTime(7)).toBe("1 týždeň");
    expect(messages("sk").productionTime(14)).toBe("2 týždne");
    expect(messages("sk").productionTime(35)).toBe("5 týždňov");
  });
});
