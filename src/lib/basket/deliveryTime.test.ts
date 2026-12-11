import { describe, expect, it } from "vitest";
import type { Locale } from "@/lib/i18n";
import { createI18n } from "@/lib/i18next";
import { translateMessage } from "@/lib/i18next-client";
import { deliveryEstimate, deliveryTimeLabel } from "./deliveryTime";
import type { ShippingQuote } from "./schemas";

type Translate = Parameters<typeof deliveryTimeLabel>[1];

function quoteWith(min: number | null, max: number | null): ShippingQuote {
  return {
    id: "1",
    name: "GLS",
    description: "",
    priceWithTax: 2500,
    customFields: {
      requiresAddress: true,
      requiresPickupPoint: false,
      deposit: 0,
      estimatedDeliveryDaysMin: min,
      estimatedDeliveryDaysMax: max,
    },
  };
}

function siteTranslate(locale: Locale): Translate {
  const i18n = createI18n(locale);

  return (key, vars) => translateMessage(i18n, key, vars);
}

describe("deliveryEstimate", () => {
  it("returns undefined when both bounds are missing or non-positive", () => {
    expect(deliveryEstimate()).toBeUndefined();
    expect(deliveryEstimate(quoteWith(null, null))).toBeUndefined();
    expect(deliveryEstimate(quoteWith(0, 2))).toBeUndefined();
  });

  it("normalizes single-bound and reversed bounds", () => {
    expect(deliveryEstimate(quoteWith(1, 2))).toEqual({ min: 1, max: 2 });
    expect(deliveryEstimate(quoteWith(3, null))).toEqual({ min: 3, max: 3 });
    expect(deliveryEstimate(quoteWith(null, 5))).toEqual({ min: 5, max: 5 });
    expect(deliveryEstimate(quoteWith(7, 3))).toEqual({ min: 3, max: 7 });
  });
});

describe("deliveryTimeLabel in the site's locales", () => {
  it("formats ranges and single counts in Hungarian", () => {
    const t = siteTranslate("hu");

    expect(deliveryTimeLabel({ min: 1, max: 2 }, t)).toBe("Becsült szállítási idő: 1–2 munkanap");
    expect(deliveryTimeLabel({ min: 3, max: 7 }, t)).toBe("Becsült szállítási idő: 3–7 munkanap");
    expect(deliveryTimeLabel({ min: 1, max: 1 }, t)).toBe("Becsült szállítási idő: 1 munkanap");
    expect(deliveryTimeLabel({ min: 3, max: 3 }, t)).toBe("Becsült szállítási idő: 3 munkanap");
  });

  it("formats ranges and single counts in English", () => {
    const t = siteTranslate("en");

    expect(deliveryTimeLabel({ min: 1, max: 2 }, t)).toBe("Estimated delivery: 1–2 business days");
    expect(deliveryTimeLabel({ min: 3, max: 7 }, t)).toBe("Estimated delivery: 3–7 business days");
    expect(deliveryTimeLabel({ min: 1, max: 1 }, t)).toBe("Estimated delivery: 1 business day");
    expect(deliveryTimeLabel({ min: 3, max: 3 }, t)).toBe("Estimated delivery: 3 business days");
  });

  it("declines Slovak ranges and single counts", () => {
    const t = siteTranslate("sk");

    expect(deliveryTimeLabel({ min: 1, max: 2 }, t)).toBe("Odhadované doručenie: 1–2 pracovné dni");
    expect(deliveryTimeLabel({ min: 3, max: 7 }, t)).toBe(
      "Odhadované doručenie: 3–7 pracovných dní"
    );
    expect(deliveryTimeLabel({ min: 1, max: 1 }, t)).toBe("Odhadované doručenie: 1 pracovný deň");
    expect(deliveryTimeLabel({ min: 3, max: 3 }, t)).toBe("Odhadované doručenie: 3 pracovné dni");
    expect(deliveryTimeLabel({ min: 5, max: 5 }, t)).toBe("Odhadované doručenie: 5 pracovných dní");
  });
});
