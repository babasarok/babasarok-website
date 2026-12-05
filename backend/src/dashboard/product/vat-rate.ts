/**
 * The storefront channels' effective VAT rate for the dashboard's price
 * counterparts (ADR 0022 decision 3): 0 under AAM, the enabled `Standard Tax`
 * TaxRate row of the channel's default tax zone under `standard` — the same
 * rate Vendure's tax machinery applies, so the derived line never disagrees
 * with what the shop charges. Pure decisions, no React, no API access;
 * unit-tested by vat-rate.test.ts.
 */
import { DEFAULT_CHANNEL_CODE } from "@vendure/common/lib/shared-constants";
import { STOREFRONTS, type StorefrontCode } from "../../shared/storefront";

const STANDARD_TAX_CATEGORY = "Standard Tax";

/** The channels query's per-channel shape the rate decision reads. */
export interface StorefrontVatChannel {
  code: string;
  defaultTaxZone: { id: string } | null;
  customFields: { vatMode: string | null } | null;
}

/** The taxRates query's per-row shape the rate decision reads. */
export interface StorefrontVatRateRow {
  value: number;
  enabled: boolean;
  zone: { id: string };
  category: { name: string };
}

/** Which side of the VAT a storefront's price inputs author: the HU channel
 * stores gross prices, the EUR one net. The counterpart line shows the other
 * side. */
export const STOREFRONT_AUTHORED_SIDE: Record<StorefrontCode, "gross" | "net"> = {
  hu: "gross",
  eur: "net",
};

export function storefrontChannelCode(storefront: StorefrontCode): string {
  const channel = STOREFRONTS[storefront].channel;

  return channel.type === "named" ? channel.code : DEFAULT_CHANNEL_CODE;
}

/** The storefront channel's effective VAT percent, or null when the rate
 * cannot be resolved (the channel is missing, its `vatMode` is not one of the
 * two modes) — the caller hides the counterpart line instead of guessing. A
 * missing `Standard Tax` row under `standard` reads as 0, Vendure's own
 * effective rate in that state. */
export function storefrontVatPercent(
  channels: ReadonlyArray<StorefrontVatChannel>,
  taxRates: ReadonlyArray<StorefrontVatRateRow>,
  storefront: StorefrontCode
): number | null {
  const code = storefrontChannelCode(storefront);
  const channel = channels.find((candidate) => candidate.code === code);

  if (channel === undefined) {
    return null;
  }

  if (channel.customFields?.vatMode === "aam") {
    return 0;
  }

  if (channel.customFields?.vatMode !== "standard") {
    return null;
  }

  const zoneId = channel.defaultTaxZone?.id;

  if (zoneId === undefined) {
    return 0;
  }

  const row = taxRates.find(
    (candidate) =>
      candidate.enabled &&
      candidate.category.name === STANDARD_TAX_CATEGORY &&
      candidate.zone.id === zoneId
  );

  return row?.value ?? 0;
}
