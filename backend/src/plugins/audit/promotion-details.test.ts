import { describe, expect, it } from "vitest";
import {
  promotionAuditType,
  promotionDetails,
  promotionSnapshot,
  promotionSummary,
  type PromotionSource,
} from "./promotion-details";

function source(overrides: Partial<PromotionSource> = {}): PromotionSource {
  return {
    translations: [
      { languageCode: "hu", name: "Visszatérő vásárló" },
      { languageCode: "en", name: "Returning buyer" },
    ],
    enabled: true,
    couponCode: "KOSAR-7F3K",
    startsAt: null,
    endsAt: new Date("2026-12-31T22:59:00Z"),
    usageLimit: 1,
    perCustomerUsageLimit: null,
    conditions: [],
    actions: [{ code: "order_percentage_discount", args: [{ name: "discount", value: "10" }] }],
    ...overrides,
  };
}

describe("promotionAuditType", () => {
  it("is a coupon promotion when the promotion has a code", () => {
    expect(promotionAuditType(promotionSnapshot(source()))).toBe("coupon-promotion");
  });

  it("is an other promotion without a code, an empty code included", () => {
    expect(promotionAuditType(promotionSnapshot(source({ couponCode: null })))).toBe(
      "other-promotion"
    );
    expect(promotionAuditType(promotionSnapshot(source({ couponCode: "" })))).toBe(
      "other-promotion"
    );
  });
});

describe("promotionSummary", () => {
  it("names a coupon promotion with its code", () => {
    expect(promotionSummary(promotionSnapshot(source()))).toBe("Visszatérő vásárló (KOSAR-7F3K)");
  });

  it("is the Hungarian name without a code", () => {
    expect(promotionSummary(promotionSnapshot(source({ couponCode: null })))).toBe(
      "Visszatérő vásárló"
    );
  });
});

describe("promotionDetails", () => {
  it("lists nothing for an unchanged promotion", () => {
    expect(promotionDetails(promotionSnapshot(source()), promotionSnapshot(source()))).toEqual([]);
  });

  it("lists each changed field with its old and new value", () => {
    const before = promotionSnapshot(source());
    const after = promotionSnapshot(
      source({
        enabled: false,
        couponCode: "KOSAR-9QWE",
        endsAt: null,
        usageLimit: null,
        actions: [{ code: "order_percentage_discount", args: [{ name: "discount", value: "15" }] }],
      })
    );

    expect(promotionDetails(before, after)).toEqual([
      { field: "Engedélyezve", from: "igen", to: "nem" },
      { field: "Kuponkód", from: "KOSAR-7F3K", to: "KOSAR-9QWE" },
      { field: "Vége", from: "2026. 12. 31. 23:59", to: null },
      { field: "Felhasználási korlát", from: "1", to: null },
      { field: "Műveletek", from: "rendelés −10%", to: "rendelés −15%" },
    ]);
  });

  it("records a Hungarian rename under Név, the label translation drift reads", () => {
    const after = promotionSnapshot(
      source({ translations: [{ languageCode: "hu", name: "Kosár emlékeztető" }] })
    );

    expect(promotionDetails(promotionSnapshot(source()), after)).toEqual([
      { field: "Név", from: "Visszatérő vásárló", to: "Kosár emlékeztető" },
    ]);
  });

  it("spells out operations it has no wording for by code and arguments", () => {
    const after = promotionSnapshot(
      source({
        conditions: [
          {
            code: "minimum_order_amount",
            args: [
              { name: "amount", value: "60000" },
              { name: "taxInclusive", value: "true" },
            ],
          },
        ],
      })
    );

    expect(promotionDetails(promotionSnapshot(source()), after)).toEqual([
      {
        field: "Feltételek",
        from: null,
        to: "minimum_order_amount (amount: 60000, taxInclusive: true)",
      },
    ]);
  });
});
