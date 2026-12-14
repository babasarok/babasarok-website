import type { Order, RequestContext } from "@vendure/core";
import {
  ORDER_SESSION_COOKIE_NAME,
  readRequestCookie,
  verifyOrderSessionCookie,
} from "../customer-orders/order-access";
import { env } from "../../env";

/**
 * Whether the request's order-access cookie authorizes the order: the
 * customer order page's short-lived, order-scoped session cookie
 * (docs/specs/customer-order-page.md — access model, ADR 0028). The cookie is
 * an expiry and an HMAC signature binding the order code and the order's
 * CURRENT `accessToken` — a rotated token invalidates every cookie minted
 * from it. The cookie helpers are the customer-orders plugin's pure
 * order-access seam; the Barion resolvers accept the cookie beside the paths
 * they already accepted (the placing session, the session's own intent, the
 * buyer, the emailed link's token).
 */
export function orderAccessCookieAuthorizes(ctx: RequestContext, order: Order): boolean {
  return verifyOrderSessionCookie(
    env.tokenSecret,
    readRequestCookie(ctx.req?.headers, ORDER_SESSION_COOKIE_NAME),
    order.code,
    order.customFields.accessToken
  );
}
