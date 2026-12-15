import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Mints a per-order unguessable capability token (256 bits, URL-safe). */
export function generateOrderAccessToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * The order page's access seam (docs/specs/customer-order-page.md): pure,
 * importable helpers with no plugin-system coupling — the customer-orders
 * service composes them, and the Barion resolvers reuse the session-cookie
 * functions beside their own authorization paths.
 */
export const ORDER_SESSION_COOKIE_NAME = "customer_order_session";

/** A new exchange re-issues the cookie; the token rotation always outlives it. */
export const ORDER_SESSION_TTL_SECONDS = 43_200;

const SIGNATURE_PURPOSE = "customer-order-session:";

/** The part of the Express response the cookie setter needs. */
export interface CookieSink {
  append(name: string, value: string): unknown;
}

/** The slice of a loaded order the seam reads. */
export interface OrderForAccess {
  code: string;
  customFields: { accessToken: string | null; placementSessionId: string | null };
  customer?: { user?: { id: string | number } | null } | null;
}

/** The slice of the RequestContext the seam reads (structural for tests and reuse). */
export type AccessContext = {
  req?: { headers: { cookie?: string } } | undefined;
  session?: { id?: string | number } | undefined;
  activeUserId?: string | number;
};

/**
 * The order-scoped session cookie's value: an expiry and an HMAC signature
 * binding the expiry, the order code and the CURRENT access token. The
 * order code stays out of the clear value; rotation invalidates every
 * cookie minted from the rotated token.
 */
export function orderSessionCookieValue(
  secret: string,
  orderCode: string,
  accessToken: string,
  now: Date = new Date()
): string {
  const expiresAt = now.getTime() + ORDER_SESSION_TTL_SECONDS * 1000;

  return `${expiresAt}.${sessionSignature(secret, orderCode, accessToken, expiresAt)}`;
}

export function verifyOrderSessionCookie(
  secret: string,
  value: string | undefined,
  orderCode: string,
  accessToken: string | null,
  now: Date = new Date()
): boolean {
  if (accessToken === null) {
    return false;
  }

  if (value === undefined) {
    return false;
  }

  const separator = value.indexOf(".");

  if (separator <= 0) {
    return false;
  }

  const expiresAt = Number(value.slice(0, separator));

  if (!Number.isFinite(expiresAt) || expiresAt <= now.getTime()) {
    return false;
  }

  const expected = Buffer.from(sessionSignature(secret, orderCode, accessToken, expiresAt));
  const given = Buffer.from(value.slice(separator + 1));

  if (given.length !== expected.length) {
    return false;
  }

  return timingSafeEqual(expected, given);
}

/** The Set-Cookie header the exchange mutation appends to the response. */
export function orderSessionCookieHeader(value: string, secure: boolean): string {
  const attributes = [
    `${ORDER_SESSION_COOKIE_NAME}=${value}`,
    "Path=/",
    `Max-Age=${ORDER_SESSION_TTL_SECONDS}`,
    "HttpOnly",
    "SameSite=Lax",
  ];

  if (secure) {
    attributes.push("Secure");
  }

  return attributes.join("; ");
}

export function readRequestCookie(
  headers: { cookie?: string } | undefined,
  name: string
): string | undefined {
  const header = headers?.cookie;

  if (header === undefined) {
    return undefined;
  }

  for (const pair of header.split(";")) {
    const separator = pair.indexOf("=");

    if (separator <= 0) {
      continue;
    }

    if (pair.slice(0, separator).trim() === name) {
      return pair.slice(separator + 1).trim();
    }
  }

  return undefined;
}

export function orderAccessTokenMatches(
  order: OrderForAccess,
  token: string | null | undefined
): boolean {
  const stored = order.customFields.accessToken;

  if (stored === null || stored === "") {
    return false;
  }

  if (token === null || token === undefined || token === "") {
    return false;
  }

  const expected = Buffer.from(stored);
  const given = Buffer.from(token);

  if (given.length !== expected.length) {
    return false;
  }

  return timingSafeEqual(expected, given);
}

/**
 * The single seam every buyer-facing order read and action goes through
 * (docs/specs/customer-order-page.md), in the spec's order: the order-scoped
 * session cookie for that code, a matching accessToken argument, the placing
 * session, the registered buyer.
 */
export function canAccessCustomerOrder(
  secret: string,
  ctx: AccessContext,
  order: OrderForAccess,
  token?: string | null,
  now: Date = new Date()
): boolean {
  if (
    verifyOrderSessionCookie(
      secret,
      readRequestCookie(ctx.req?.headers, ORDER_SESSION_COOKIE_NAME),
      order.code,
      order.customFields.accessToken,
      now
    )
  ) {
    return true;
  }

  if (orderAccessTokenMatches(order, token)) {
    return true;
  }

  if (
    order.customFields.placementSessionId !== null &&
    order.customFields.placementSessionId === String(ctx.session?.id)
  ) {
    return true;
  }

  return buyerMatches(ctx, order);
}

/** Appends the exchange's Set-Cookie header; no-op outside an HTTP request. */
export function setCustomerOrderSessionCookie(
  res: CookieSink | undefined,
  secret: string,
  orderCode: string,
  accessToken: string,
  secure: boolean
): void {
  if (res === undefined) {
    return;
  }

  res.append(
    "Set-Cookie",
    orderSessionCookieHeader(orderSessionCookieValue(secret, orderCode, accessToken), secure)
  );
}

function sessionSignature(
  secret: string,
  orderCode: string,
  accessToken: string,
  expiresAt: number
): string {
  return createHmac("sha256", secret)
    .update(`${SIGNATURE_PURPOSE}${orderCode}:${expiresAt}:${accessToken}`)
    .digest("base64url");
}

function buyerMatches(ctx: AccessContext, order: OrderForAccess): boolean {
  if (ctx.activeUserId === undefined || order.customer?.user == null) {
    return false;
  }

  return String(order.customer.user.id) === String(ctx.activeUserId);
}
