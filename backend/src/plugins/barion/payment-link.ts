import { createHmac, timingSafeEqual } from "node:crypto";

/** Separates this signature from the session cookies signed with the same secret. */
const PURPOSE = "barion-payment-link:";

const PAYMENT_PAGE_PATH = "/payment/confirmation";

/**
 * The emailed payment link's proof of being the buyer (ADR 0021 §5): the
 * order code signed with the server secret. Nothing is stored — the token is
 * recomputed to verify, so only links the backend itself issued work, while
 * the bare order code (printed on GLS labels, used as the bank-transfer
 * reference) opens nothing.
 */
export function paymentLinkToken(secret: string, orderCode: string): string {
  return createHmac("sha256", secret)
    .update(PURPOSE + orderCode)
    .digest("base64url");
}

export function paymentLinkTokenMatches(
  secret: string,
  orderCode: string,
  token?: string | null
): boolean {
  if (token === null || token === undefined || token === "") {
    return false;
  }

  const expected = Buffer.from(paymentLinkToken(secret, orderCode));
  const given = Buffer.from(token);

  if (given.length !== expected.length) {
    return false;
  }

  return timingSafeEqual(expected, given);
}

/** The site's payment page for the order, in the email's language (default language unprefixed). */
export function paymentLinkUrl(
  siteBase: string,
  orderCode: string,
  token: string,
  languageCode: string
): string {
  const prefix = languageCode === "hu" ? "" : `/${languageCode}`;
  const query = `orderCode=${encodeURIComponent(orderCode)}&token=${encodeURIComponent(token)}`;

  return `${siteBase.replace(/\/$/, "")}${prefix}${PAYMENT_PAGE_PATH}?${query}`;
}
