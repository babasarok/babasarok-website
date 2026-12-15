import { brandFromHost, getBrandIdentity, HOST_TO_BRAND } from "../../shared/brand";
import { messageLanguage } from "../../shared/messages";
import { originDomainOf } from "../checkout/storefront-origin";

/** The site routing's locale prefix (ADR 0024): the English default unprefixed. */
export function localePrefix(languageCode: string): string {
  const language = messageLanguage(languageCode);

  return language === "en" ? "" : `/${language}`;
}

/**
 * The site origin for emailed order links: in production (`siteBase` is a
 * brand domain), follow the order's own brand (`babasarok.net` or
 * `bellacot.eu`); on preview deployments and local dev (`siteBase` is a
 * workers.dev preview or localhost), keep links on that deployment's origin.
 */
export function orderPageBase(originDomain: string | null | undefined, siteBase?: string): string {
  if (siteBase !== undefined && siteBase !== "") {
    const siteHost = originDomainOf(siteBase);

    if (siteHost === null || !(siteHost in HOST_TO_BRAND)) {
      return siteBase.replace(/\/$/, "");
    }
  }

  return getBrandIdentity(brandFromHost(originDomain)).url.replace(/\/$/, "");
}

/** The order page's URL in the order's language, on the order's own site. */
export function orderPageUrl(
  originDomain: string | null | undefined,
  orderCode: string,
  languageCode: string,
  siteBase?: string
): string {
  const base = orderPageBase(originDomain, siteBase);

  return `${base}${localePrefix(languageCode)}/orders/${encodeURIComponent(orderCode)}`;
}

/** The recovery email's capability link; the token is exchanged on landing. */
export function orderPageLinkUrl(
  originDomain: string | null | undefined,
  orderCode: string,
  token: string,
  languageCode: string,
  siteBase?: string
): string {
  return `${orderPageUrl(originDomain, orderCode, languageCode, siteBase)}?t=${encodeURIComponent(token)}`;
}
