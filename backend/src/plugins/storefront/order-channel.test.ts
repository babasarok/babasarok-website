import { DEFAULT_CHANNEL_CODE } from "@vendure/common/lib/shared-constants";
import { describe, expect, it } from "vitest";
import { orderPricingChannelRefusal, orderStorefrontChannel } from "./order-channel";

const defaultChannel = { id: "1", code: DEFAULT_CHANNEL_CODE };
const eurChannel = { id: "2", code: "eur" };

describe("an order's storefront channel", () => {
  it("is the default channel for an order only there", () => {
    expect(orderStorefrontChannel([defaultChannel])).toBe(defaultChannel);
  });

  it("is the other channel for an order also in the default channel", () => {
    expect(orderStorefrontChannel([defaultChannel, eurChannel])).toBe(eurChannel);
    expect(orderStorefrontChannel([eurChannel, defaultChannel])).toBe(eurChannel);
  });
});

describe("order pricing channel refusal", () => {
  it("allows pricing in the order's own channel", () => {
    expect(orderPricingChannelRefusal(eurChannel, "2")).toBeUndefined();
  });

  it("refuses an EUR order from the default channel, naming the EUR channel", () => {
    expect(orderPricingChannelRefusal(eurChannel, "1")).toBe(
      "A rendelést a saját csatornája árazza: ebben a csatornában más kedvezmények, árak és adók érvényesek. " +
        "Válts a dashboardban a(z) „eur” csatornára, és ott módosítsd a rendelést."
    );
  });

  it("refuses a HU order from the EUR channel, naming the default channel", () => {
    expect(orderPricingChannelRefusal(defaultChannel, "2")).toBe(
      "A rendelést a saját csatornája árazza: ebben a csatornában más kedvezmények, árak és adók érvényesek. " +
        "Válts a dashboardban az alapértelmezett csatornára, és ott módosítsd a rendelést."
    );
  });
});
