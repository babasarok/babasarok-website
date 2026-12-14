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

/**
 * The reference value's display state: a pending marker while the panel still
 * polls, the díjbekérő's number once issued, or the email fallback once the
 * panel's budget ran out.
 */
export type ReferenceValue =
  { kind: "pending" } | { kind: "number"; value: string } | { kind: "email" };

export function referenceValue(reference: string | null, elapsedMs: number): ReferenceValue {
  if (reference !== null) {
    return { kind: "number", value: reference };
  }

  return elapsedMs < DIJBEKERO_POLL_BUDGET_MS ? { kind: "pending" } : { kind: "email" };
}

type TransferRowKey =
  "beneficiary" | "accountNumber" | "iban" | "swift" | "amount" | "reference" | "deadline";

export interface TransferRow {
  key: TransferRowKey;
  value: string;
}

/**
 * The transfer table's rows: the IBAN and SWIFT only outside the Hungarian
 * page, whose buyer may pay from abroad. The reference row is always present
 * — its value slot renders the panel's `ReferenceValue` state.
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

  rows.push(
    { key: "amount", value: formatMoney(instructions.amount, instructions.currencyCode, locale) },
    { key: "reference", value: instructions.reference ?? "" },
    {
      key: "deadline",
      value: new Intl.DateTimeFormat(INTL_LOCALE[locale], {
        dateStyle: "long",
        timeZone: "UTC",
      }).format(new Date(`${instructions.deadline}T00:00:00Z`)),
    }
  );

  return rows;
}
