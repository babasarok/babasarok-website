import { z } from "zod";

/**
 * The seller's VAT status (Áfa tv.): `aam` — alanyi adómentes, the shop's
 * status while its yearly revenue stays under the limit (no VAT on any
 * document) — or `standard`, the applicable country rate once she leaves the
 * exemption. Stored on the channel (the owner's switch) and recorded on
 * each order at placement, so an order keeps the treatment it was sold
 * under after the switch.
 */
export const VAT_MODES = ["aam", "standard"] as const;

export const VatModeSchema = z.enum(VAT_MODES);

export type VatMode = z.output<typeof VatModeSchema>;

export const STANDARD_VAT_RATE_BY_COUNTRY = {
  HU: 27,
  SK: 23,
} satisfies Record<"HU" | "SK", number>;

export type VatRateCountryCode = keyof typeof STANDARD_VAT_RATE_BY_COUNTRY;

function isVatRateCountryCode(value: unknown): value is VatRateCountryCode {
  if (typeof value !== "string") {
    return false;
  }

  return Object.hasOwn(STANDARD_VAT_RATE_BY_COUNTRY, value);
}

export const VatRateCountryCodeSchema = z.custom<VatRateCountryCode>(
  isVatRateCountryCode,
  "Country has no configured standard VAT rate"
);

export function standardVatRateForCountry(countryCode: string): number {
  if (!isVatRateCountryCode(countryCode)) {
    throw new Error(`No standard VAT rate configured for country ${countryCode}`);
  }

  return STANDARD_VAT_RATE_BY_COUNTRY[countryCode];
}

/** An invoice line's VAT: the AAM exemption (Számlázz.hu `AAM`), or a rate. */
export type InvoiceVat = { kind: "aam" } | { kind: "rate"; percent: number };

/** The mode before an order records its own (a fresh channel reads as AAM). */
export function channelVatMode(channel: { customFields: { vatMode?: string | null } }): VatMode {
  const parsed = VatModeSchema.safeParse(channel.customFields.vatMode);

  if (!parsed.success) {
    return "aam";
  }

  return parsed.data;
}

/** The order's recorded mode, or — before placement — the channel's current one. */
export function orderVatMode(
  order: { customFields: { vatMode?: string | null } },
  channel: { customFields: { vatMode?: string | null } }
): VatMode {
  const recorded = VatModeSchema.safeParse(order.customFields.vatMode);

  if (recorded.success) {
    return recorded.data;
  }

  return channelVatMode(channel);
}

/** The rate Vendure's tax lines and the shipping calculator apply under `mode`. */
export function vatPercentFor(mode: VatMode, standardRatePercent: number): number {
  if (mode === "aam") {
    return 0;
  }

  return standardRatePercent;
}

/**
 * An invoice line's VAT under `mode`. Under `standard` an order line's own
 * tax lines carry the rate; callers supply the standard rate for a line
 * without tax lines.
 */
export function invoiceVat(mode: VatMode, ratePercent: number): InvoiceVat {
  if (mode === "aam") {
    return { kind: "aam" };
  }

  return { kind: "rate", percent: ratePercent };
}
