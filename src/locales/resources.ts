import type { Locale } from "@/lib/i18n";
import en from "./en";
import hu from "./hu";
import sk from "./sk";

export const resources = {
  hu: { translation: hu },
  en: { translation: en },
  sk: { translation: sk },
} as const satisfies Record<Locale, { translation: unknown }>;
