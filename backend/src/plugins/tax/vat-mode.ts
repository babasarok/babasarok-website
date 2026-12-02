import { z } from "zod";

/**
 * The seller's VAT status (Áfa tv.): `aam` — alanyi adómentes, the shop's
 * status while its yearly revenue stays under the limit (no VAT on any
 * document) — or `standard`, the general 27% HU rate once she leaves the
 * exemption. Stored on the channel (the owner's switch) and recorded on
 * each order at placement, so an order keeps the treatment it was sold
 * under after the switch.
 */
export const VAT_MODES = ["aam", "standard"] as const;

export const VatModeSchema = z.enum(VAT_MODES);

export type VatMode = z.output<typeof VatModeSchema>;

export const HU_STANDARD_VAT_PERCENT = 27;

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
export function vatPercentFor(mode: VatMode): number {
  if (mode === "aam") {
    return 0;
  }

  return HU_STANDARD_VAT_PERCENT;
}

/**
 * An invoice line's VAT under `mode`. Under `standard` an order line's own
 * tax lines carry the rate; a line without any (the deposit, a refund
 * correction) takes the HU standard rate.
 */
export function invoiceVat(mode: VatMode, ratePercent?: number): InvoiceVat {
  if (mode === "aam") {
    return { kind: "aam" };
  }

  return { kind: "rate", percent: ratePercent ?? HU_STANDARD_VAT_PERCENT };
}
