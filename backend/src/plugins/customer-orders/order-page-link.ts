import { brandFromHost, getBrandIdentity } from "../../shared/brand";
import { messageLanguage } from "../../shared/messages";

/** The site routing's locale prefix (ADR 0024): the English default unprefixed. */
export function localePrefix(languageCode: string): string {
  const language = messageLanguage(languageCode);

  return language === "en" ? "" : `/${language}`;
}

/** The order page's URL in the order's language, on the order's own site. */
export function orderPageUrl(
  originDomain: string | null | undefined,
  orderCode: string,
  languageCode: string
): string {
  const base = getBrandIdentity(brandFromHost(originDomain)).url.replace(/\/$/, "");

  return `${base}${localePrefix(languageCode)}/orders/${encodeURIComponent(orderCode)}`;
}

/** The recovery email's capability link; the token is exchanged on landing. */
export function orderPageLinkUrl(
  originDomain: string | null | undefined,
  orderCode: string,
  token: string,
  languageCode: string
): string {
  return `${orderPageUrl(originDomain, orderCode, languageCode)}?t=${encodeURIComponent(token)}`;
}
