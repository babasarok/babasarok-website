import { describe, expect, it } from "vitest";
import {
  canAccessCustomerOrder,
  orderAccessTokenMatches,
  orderSessionCookieHeader,
  ORDER_SESSION_COOKIE_NAME,
  ORDER_SESSION_TTL_SECONDS,
  orderSessionCookieValue,
  readRequestCookie,
  verifyOrderSessionCookie,
  type OrderForAccess,
} from "./order-access";

const SECRET = "test-secret-0123456789";
const NOW = new Date("2026-12-13T12:00:00Z");

function orderWith(overrides: Partial<OrderForAccess> = {}): OrderForAccess {
  return {
    code: "ABCD1234",
    customFields: { accessToken: null, placementSessionId: null },
    customer: null,
    ...overrides,
  };
}

describe("the order-scoped session cookie", () => {
  it("round-trips value and verification", () => {
    const value = orderSessionCookieValue(SECRET, "ABCD1234", "token-1", NOW);

    expect(verifyOrderSessionCookie(SECRET, value, "ABCD1234", "token-1", NOW)).toBe(true);
  });

  it("expires after its TTL", () => {
    const value = orderSessionCookieValue(SECRET, "ABCD1234", "token-1", NOW);
    const later = new Date(NOW.getTime() + (ORDER_SESSION_TTL_SECONDS + 1) * 1000);

    expect(verifyOrderSessionCookie(SECRET, value, "ABCD1234", "token-1", later)).toBe(false);
  });

  it("binds to the order code", () => {
    const value = orderSessionCookieValue(SECRET, "ABCD1234", "token-1", NOW);

    expect(verifyOrderSessionCookie(SECRET, value, "OTHER999", "token-1", NOW)).toBe(false);
  });

  it("binds to the token, so a rotation invalidates minted cookies", () => {
    const value = orderSessionCookieValue(SECRET, "ABCD1234", "token-1", NOW);

    expect(verifyOrderSessionCookie(SECRET, value, "ABCD1234", "token-2", NOW)).toBe(false);
    expect(verifyOrderSessionCookie(SECRET, value, "ABCD1234", null, NOW)).toBe(false);
  });

  it("rejects a tampered signature and a malformed value", () => {
    const value = orderSessionCookieValue(SECRET, "ABCD1234", "token-1", NOW);
    const [expiry, signature = ""] = value.split(".");
    const forged = `${expiry}.${signature.slice(0, -2)}xx`;

    expect(verifyOrderSessionCookie(SECRET, forged, "ABCD1234", "token-1", NOW)).toBe(false);
    expect(verifyOrderSessionCookie(SECRET, "garbage", "ABCD1234", "token-1", NOW)).toBe(false);
    expect(verifyOrderSessionCookie(SECRET, undefined, "ABCD1234", "token-1", NOW)).toBe(false);
    expect(verifyOrderSessionCookie(SECRET, value, "ABCD1234", "token-2", NOW)).toBe(false);
  });

  it("renders the Set-Cookie header with httpOnly and a capped max age", () => {
    const header = orderSessionCookieHeader("v.1", false);

    expect(header.startsWith(`${ORDER_SESSION_COOKIE_NAME}=v.1;`)).toBe(true);
    expect(header).toContain("HttpOnly");
    expect(header).toContain("SameSite=Lax");
    expect(header).toContain(`Max-Age=${ORDER_SESSION_TTL_SECONDS}`);
    expect(header).not.toContain("Secure");

    expect(orderSessionCookieHeader("v.1", true)).toContain("Secure");
  });
});

describe("reading the cookie header", () => {
  it("finds the order session cookie among pairs", () => {
    const headers = {
      cookie: `other=1; ${ORDER_SESSION_COOKIE_NAME}=abc.123; session=xyz`,
    };

    expect(readRequestCookie(headers, ORDER_SESSION_COOKIE_NAME)).toBe("abc.123");
    expect(readRequestCookie(headers, "session")).toBe("xyz");
    expect(readRequestCookie(headers, "missing")).toBeUndefined();
    expect(readRequestCookie(undefined, ORDER_SESSION_COOKIE_NAME)).toBeUndefined();
  });
});

describe("the access token comparison", () => {
  it("accepts only the stored token", () => {
    const order = orderWith({ customFields: { accessToken: "tok-3", placementSessionId: null } });

    expect(orderAccessTokenMatches(order, "tok-3")).toBe(true);
    expect(orderAccessTokenMatches(order, "tok-4")).toBe(false);
    expect(orderAccessTokenMatches(order, null)).toBe(false);
    expect(orderAccessTokenMatches(orderWith(), "tok-3")).toBe(false);
  });
});

describe("the access seam", () => {
  const tokened = orderWith({ customFields: { accessToken: "tok-1", placementSessionId: null } });

  it("authorizes the matching session cookie first", () => {
    const value = orderSessionCookieValue(SECRET, "ABCD1234", "tok-1", NOW);
    const ctx = { req: { headers: { cookie: `customer_order_session=${value}` } } };

    expect(canAccessCustomerOrder(SECRET, ctx, tokened, undefined, NOW)).toBe(true);
    expect(canAccessCustomerOrder(SECRET, ctx, tokened, "wrong", NOW)).toBe(true);
  });

  it("authorizes a matching accessToken argument", () => {
    expect(canAccessCustomerOrder(SECRET, {}, tokened, "tok-1")).toBe(true);
  });

  it("authorizes the placing session", () => {
    const placed = orderWith({
      customFields: { accessToken: null, placementSessionId: "session-9" },
    });

    expect(canAccessCustomerOrder(SECRET, { session: { id: "session-9" } }, placed)).toBe(true);
    expect(canAccessCustomerOrder(SECRET, { session: { id: "session-8" } }, placed)).toBe(false);
  });

  it("authorizes the registered buyer", () => {
    const owned = orderWith({ customer: { user: { id: "42" } } });

    expect(canAccessCustomerOrder(SECRET, { activeUserId: "42" }, owned)).toBe(true);
    expect(canAccessCustomerOrder(SECRET, { activeUserId: "43" }, owned)).toBe(false);
    expect(canAccessCustomerOrder(SECRET, {}, owned)).toBe(false);
  });

  it("rejects everyone else", () => {
    expect(canAccessCustomerOrder(SECRET, {}, tokened)).toBe(false);
    expect(canAccessCustomerOrder(SECRET, {}, tokened, "tok-2")).toBe(false);
  });
});
