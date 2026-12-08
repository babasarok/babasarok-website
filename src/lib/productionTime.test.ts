import { describe, expect, it } from "vitest";
import type { Locale } from "@/lib/i18n";
import { createI18n } from "@/lib/i18next";
import { translateMessage } from "@/lib/i18next-client";
import { productionTimeLabel } from "./productionTime";

type Translate = Parameters<typeof productionTimeLabel>[1];

const translate: Translate = (key, vars) => {
  const table: Record<string, string> = {
    "productionTime.weeks": `${String(vars?.n)} weeks`,
    "productionTime.week": "1 week",
    "productionTime.days": `${String(vars?.n)} days`,
    "productionTime.day": "1 day",
  };

  return table[key];
};

describe("productionTimeLabel", () => {
  it("words whole weeks in weeks", () => {
    expect(productionTimeLabel(21, translate)).toBe("3 weeks");
    expect(productionTimeLabel(7, translate)).toBe("1 week");
  });

  it("words the rest in days", () => {
    expect(productionTimeLabel(3, translate)).toBe("3 days");
    expect(productionTimeLabel(1, translate)).toBe("1 day");
    expect(productionTimeLabel(10, translate)).toBe("10 days");
  });
});

function siteTranslate(locale: Locale): Translate {
  const i18n = createI18n(locale);

  return (key, vars) => translateMessage(i18n, key, vars);
}

describe("productionTimeLabel in the site's locales", () => {
  it("declines Slovak counts", () => {
    const translate = siteTranslate("sk");

    expect(productionTimeLabel(3, translate)).toBe("3 dni");
    expect(productionTimeLabel(10, translate)).toBe("10 dní");
    expect(productionTimeLabel(14, translate)).toBe("2 týždne");
    expect(productionTimeLabel(35, translate)).toBe("5 týždňov");
  });

  it("keeps the languages without plural forms on their one wording", () => {
    expect(productionTimeLabel(10, siteTranslate("hu"))).toBe("10 nap");
    expect(productionTimeLabel(35, siteTranslate("en"))).toBe("5 weeks");
  });
});
