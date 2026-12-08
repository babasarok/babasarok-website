import { z } from "zod";
import { INTL_LOCALE, type Locale } from "@/lib/i18n";
import { formatMoney } from "./money";

export const TransferInstructionsSchema = z.object({
  beneficiary: z.string(),
  accountNumber: z.string(),
  iban: z.string().nullable(),
  swift: z.string().nullable(),
  amount: z.number().int(),
  currencyCode: z.string(),
  /** The díjbekérő's number once issued; null before it exists. */
  reference: z.string().nullable(),
  deadline: z.iso.date(),
});

export type TransferInstructions = z.output<typeof TransferInstructionsSchema>;

/** How often the transfer panels re-read the instructions while the díjbekérő is issuing. */
export const DIJBEKERO_POLL_INTERVAL_MS = 3000;

/**
 * The bounded poll for the díjbekérő's number: it issues seconds after the
 * order is placed, so the buyer waiting on the page gets a short budget —
 * past it, the fallback note points to the díjbekérő's own email (the
 * emails wait longer server-side, ADR 0021).
 */
export const DIJBEKERO_POLL_BUDGET_MS = 15_000;

/** Whether the panel should keep polling for the reference. */
export function referencePending(instructions: TransferInstructions, elapsedMs: number): boolean {
  return instructions.reference === null && elapsedMs < DIJBEKERO_POLL_BUDGET_MS;
}

export type TransferRowKey =
  "beneficiary" | "accountNumber" | "iban" | "swift" | "amount" | "reference" | "deadline";

export interface TransferRow {
  key: TransferRowKey;
  value: string;
}

/**
 * The transfer table's rows: the IBAN and SWIFT only outside the Hungarian
 * page, whose buyer may pay from abroad; no reference row before the
 * díjbekérő exists.
 */
export function transferRows(instructions: TransferInstructions, locale: Locale): TransferRow[] {
  const rows: TransferRow[] = [
    { key: "beneficiary", value: instructions.beneficiary },
    { key: "accountNumber", value: instructions.accountNumber },
  ];

  if (locale !== "hu" && instructions.iban !== null) {
    rows.push({ key: "iban", value: instructions.iban });
  }

  if (locale !== "hu" && instructions.swift !== null) {
    rows.push({ key: "swift", value: instructions.swift });
  }

  rows.push({ key: "amount", value: formatMoney(instructions.amount, instructions.currencyCode) });

  if (instructions.reference !== null) {
    rows.push({ key: "reference", value: instructions.reference });
  }

  rows.push({
    key: "deadline",
    value: new Intl.DateTimeFormat(INTL_LOCALE[locale], {
      dateStyle: "long",
      timeZone: "UTC",
    }).format(new Date(`${instructions.deadline}T00:00:00Z`)),
  });

  return rows;
}
