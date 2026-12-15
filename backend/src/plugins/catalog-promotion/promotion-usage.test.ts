import { describe, expect, it } from "vitest";
import {
  computeRemainingUsage,
  doesOrderCountTowardPromotionLimit,
  formatCustomerName,
  summarizePromotionUsage,
} from "./promotion-usage";

describe("doesOrderCountTowardPromotionLimit", () => {
  it("counts placed non-cancelled orders and excludes Cancelled and Draft", () => {
    expect(doesOrderCountTowardPromotionLimit("ArrangingPayment")).toBe(true);
    expect(doesOrderCountTowardPromotionLimit("PaymentSettled")).toBe(true);
    expect(doesOrderCountTowardPromotionLimit("Shipped")).toBe(true);
    expect(doesOrderCountTowardPromotionLimit("Delivered")).toBe(true);
    expect(doesOrderCountTowardPromotionLimit("Cancelled")).toBe(false);
    expect(doesOrderCountTowardPromotionLimit("Draft")).toBe(false);
  });
});

describe("computeRemainingUsage", () => {
  it("returns null for unlimited promotions", () => {
    expect(computeRemainingUsage(3, null)).toBeNull();
    expect(computeRemainingUsage(0)).toBeNull();
  });

  it("subtracts used count and clamps at zero", () => {
    expect(computeRemainingUsage(0, 5)).toBe(5);
    expect(computeRemainingUsage(2, 5)).toBe(3);
    expect(computeRemainingUsage(5, 5)).toBe(0);
    expect(computeRemainingUsage(7, 5)).toBe(0);
  });
});

describe("formatCustomerName", () => {
  it("joins first and last name, falling back to email", () => {
    expect(formatCustomerName({ firstName: "Anna", lastName: "Nagy" })).toBe("Anna Nagy");
    expect(formatCustomerName({ firstName: "Anna", lastName: "" })).toBe("Anna");
    expect(
      formatCustomerName({ firstName: " ", lastName: " ", emailAddress: "anna@example.com" })
    ).toBe("anna@example.com");
    expect(formatCustomerName(null)).toBeNull();
  });
});

describe("summarizePromotionUsage", () => {
  it("excludes Cancelled orders from usedCount while keeping them in the order list", () => {
    const placedAt = new Date("2026-12-10T10:00:00Z");
    const createdAt = new Date("2026-12-10T09:50:00Z");

    const summary = summarizePromotionUsage(
      [
        {
          id: 101,
          code: "ORD-101",
          state: "PaymentSettled",
          orderPlacedAt: placedAt,
          createdAt,
          currencyCode: "HUF",
          totalWithTax: 15_000,
          customer: { firstName: "Anna", lastName: "Nagy", emailAddress: "anna@example.com" },
        },
        {
          id: 102,
          code: "ORD-102",
          state: "Cancelled",
          orderPlacedAt: placedAt,
          createdAt,
          currencyCode: "HUF",
          totalWithTax: 12_000,
          customer: { firstName: "", lastName: "", emailAddress: "bela@example.com" },
        },
      ],
      3
    );

    expect(summary.usedCount).toBe(1);
    expect(summary.usageLimit).toBe(3);
    expect(summary.remainingCount).toBe(2);
    expect(summary.orders).toHaveLength(2);
    expect(summary.orders[0]).toMatchObject({
      id: "101",
      code: "ORD-101",
      customerName: "Anna Nagy",
      countsTowardLimit: true,
    });
    expect(summary.orders[1]).toMatchObject({
      id: "102",
      code: "ORD-102",
      customerName: "bela@example.com",
      countsTowardLimit: false,
    });
  });

  it("handles unlimited promotions", () => {
    const summary = summarizePromotionUsage([], null);
    expect(summary).toEqual({
      usedCount: 0,
      usageLimit: null,
      remainingCount: null,
      orders: [],
    });
  });
});
