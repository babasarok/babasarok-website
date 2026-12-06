import { z } from "zod";
import type { Locale } from "@/lib/i18n";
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

export type TransferRowKey =
  "beneficiary" | "accountNumber" | "iban" | "swift" | "amount" | "reference" | "deadline";

export interface TransferRow {
  key: TransferRowKey;
  value: string;
}

const DATE_LOCALES: Record<Locale, string> = { hu: "hu-HU", en: "en-GB" };

/**
 * The transfer table's rows: the IBAN and SWIFT only for the English page,
 * whose buyer may pay from abroad; no reference row before the díjbekérő
 * exists.
 */
export function transferRows(instructions: TransferInstructions, locale: Locale): TransferRow[] {
  const rows: TransferRow[] = [
    { key: "beneficiary", value: instructions.beneficiary },
    { key: "accountNumber", value: instructions.accountNumber },
  ];

  if (locale === "en" && instructions.iban !== null) {
    rows.push({ key: "iban", value: instructions.iban });
  }

  if (locale === "en" && instructions.swift !== null) {
    rows.push({ key: "swift", value: instructions.swift });
  }

  rows.push({ key: "amount", value: formatMoney(instructions.amount, instructions.currencyCode) });

  if (instructions.reference !== null) {
    rows.push({ key: "reference", value: instructions.reference });
  }

  rows.push({
    key: "deadline",
    value: new Intl.DateTimeFormat(DATE_LOCALES[locale], {
      dateStyle: "long",
      timeZone: "UTC",
    }).format(new Date(`${instructions.deadline}T00:00:00Z`)),
  });

  return rows;
}
