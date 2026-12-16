/**
 * The updates feed's wording: the backend emits coded values (`kind` and
 * `messageCode`), the site's dictionaries word them per locale (the ADR 0015
 * pattern for buyer-visible server values). Adding a message code is one
 * entry in the `orders.update.messages` map of each locale file.
 */

import { z } from "zod";
import { formatMoney } from "@/lib/basket/money";
import type { Locale } from "@/lib/i18n";

export const UPDATE_KINDS = ["state", "payment", "modification", "shipping", "note"] as const;

export type UpdateKind = (typeof UPDATE_KINDS)[number];

export const UpdateKindSchema = z.enum(UPDATE_KINDS);

/** The i18n key wording an update's messageCode; unknown codes fall back to the generic wording. */
export function updateMessageKey(messageCode: string): string {
  return `orders.update.messages.${messageCode}`;
}

const MessageArgsSchema = z.record(z.string(), z.union([z.string(), z.number()]));

/** The update's decoded message arguments: {} for absent or malformed JSON. */
export function parseMessageArgs(
  messageArgs: string | null,
  locale: Locale
): Record<string, string> {
  if (messageArgs === null) {
    return {};
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(messageArgs);
  } catch {
    return {};
  }

  const result = MessageArgsSchema.safeParse(parsed);

  if (!result.success) {
    return {};
  }

  const raw = result.data;
  const currencyCode = typeof raw.currencyCode === "string" ? raw.currencyCode : null;
  const formatted: Record<string, string> = {};

  for (const [key, value] of Object.entries(raw)) {
    if (
      typeof value === "number" &&
      (key === "amount" || key === "priceChange") &&
      currencyCode !== null
    ) {
      formatted[key] = formatMoney(Math.abs(value), currencyCode, locale);
      continue;
    }

    formatted[key] = String(value);
  }

  return formatted;
}
