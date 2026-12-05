/**
 * Unit tests for the dashboard's storefront VAT-rate decision: the seam
 * between the admin API's channel/tax-rate rows and the price counterpart
 * line's percent — including the storefront→channel mapping, which must
 * follow the edited storefront, never the dashboard's active channel.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_CHANNEL_CODE } from "@vendure/common/lib/shared-constants";
import { STOREFRONT_AUTHORED_SIDE, storefrontChannelCode, storefrontVatPercent } from "./vat-rate";

const huChannel = {
  code: DEFAULT_CHANNEL_CODE,
  defaultTaxZone: { id: "1" },
  customFields: { vatMode: "standard" },
};
const eurChannel = {
  code: "eur",
  defaultTaxZone: { id: "2" },
  customFields: { vatMode: "aam" },
};
const huStandardRate = {
  value: 27,
  enabled: true,
  zone: { id: "1" },
  category: { name: "Standard Tax" },
};
const reducedRate = {
  value: 5,
  enabled: true,
  zone: { id: "1" },
  category: { name: "Reduced" },
};
const otherZoneRate = {
  value: 23,
  enabled: true,
  zone: { id: "2" },
  category: { name: "Standard Tax" },
};
const disabledRate = {
  value: 27,
  enabled: false,
  zone: { id: "1" },
  category: { name: "Standard Tax" },
};

describe("storefrontChannelCode", () => {
  it("maps the HU storefront to the default channel and EUR to its named one", () => {
    expect(storefrontChannelCode("hu")).toBe(DEFAULT_CHANNEL_CODE);
    expect(storefrontChannelCode("eur")).toBe("eur");
  });
});

describe("STOREFRONT_AUTHORED_SIDE", () => {
  it("authors gross on HU and net on EUR", () => {
    expect(STOREFRONT_AUTHORED_SIDE.hu).toBe("gross");
    expect(STOREFRONT_AUTHORED_SIDE.eur).toBe("net");
  });
});

describe("storefrontVatPercent", () => {
  it("reads 0 under AAM regardless of the zone's rows", () => {
    expect(storefrontVatPercent([eurChannel], [huStandardRate], "eur")).toBe(0);
  });

  it("reads the enabled Standard Tax row of the channel's default zone under standard", () => {
    expect(storefrontVatPercent([huChannel], [reducedRate, huStandardRate], "hu")).toBe(27);
  });

  it("ignores rows of another category or zone and disabled rows", () => {
    expect(
      storefrontVatPercent([huChannel], [reducedRate, otherZoneRate, disabledRate], "hu")
    ).toBe(0);
  });

  it("treats a missing Standard Tax row under standard as 0", () => {
    expect(storefrontVatPercent([huChannel], [], "hu")).toBe(0);
  });

  it("treats a missing default tax zone under standard as 0", () => {
    expect(
      storefrontVatPercent([{ ...huChannel, defaultTaxZone: null }], [huStandardRate], "hu")
    ).toBe(0);
  });

  it("reads each storefront's own channel, not the only channel present", () => {
    expect(storefrontVatPercent([eurChannel], [huStandardRate], "hu")).toBe(null);
  });

  it("hides (null) when the storefront's channel or its vatMode is unresolvable", () => {
    expect(storefrontVatPercent([], [], "hu")).toBe(null);
    expect(
      storefrontVatPercent(
        [{ ...huChannel, customFields: { vatMode: null } }],
        [huStandardRate],
        "hu"
      )
    ).toBe(null);
    expect(
      storefrontVatPercent(
        [{ ...huChannel, customFields: { vatMode: "garbage" } }],
        [huStandardRate],
        "hu"
      )
    ).toBe(null);
  });
});
