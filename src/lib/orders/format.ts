import { INTL_LOCALE, type Locale } from "@/lib/i18n";

/** The order page's dates: the placed date, payment and update timestamps. */
export function formatOrderDate(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], {
    dateStyle: "long",
    timeZone: "UTC",
  }).format(new Date(iso));
}
