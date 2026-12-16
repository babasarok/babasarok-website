import { describe, expect, it } from "vitest";
import { customerOrderUrl, parseOrderPageParams, withoutAccessToken } from "./params";

describe("parseOrderPageParams", () => {
  it("reads the access token, the payment-link token and the payment id", () => {
    expect(parseOrderPageParams(new URLSearchParams("t=abc&token=pay1&paymentId=pay-2"))).toEqual({
      accessToken: "abc",
      paymentToken: "pay1",
      paymentId: "pay-2",
    });
  });

  it("reads each param alone", () => {
    expect(parseOrderPageParams(new URLSearchParams("t=abc"))).toEqual({ accessToken: "abc" });
    expect(parseOrderPageParams(new URLSearchParams("token=pay1"))).toEqual({
      paymentToken: "pay1",
    });
    expect(parseOrderPageParams(new URLSearchParams("paymentId=pay-2"))).toEqual({
      paymentId: "pay-2",
    });
  });

  it("ignores empty and unknown params", () => {
    expect(parseOrderPageParams(new URLSearchParams("t=&orderCode=ABC&other=1"))).toEqual({});
    expect(parseOrderPageParams(new URLSearchParams())).toEqual({});
  });
});

describe("customerOrderUrl", () => {
  it("prefixes the non-default locales and leaves the English one bare", () => {
    expect(customerOrderUrl("ABC123", "hu")).toBe("/hu/orders/ABC123");
    expect(customerOrderUrl("ABC123", "sk")).toBe("/sk/orders/ABC123");
    expect(customerOrderUrl("ABC123", "en")).toBe("/orders/ABC123");
  });

  it("encodes the order code for the path", () => {
    expect(customerOrderUrl("A/B C", "en")).toBe("/orders/A%2FB%20C");
  });
});

describe("withoutAccessToken", () => {
  it("strips only the access token, keeping the payment surface's params", () => {
    expect(
      withoutAccessToken("/orders/ABC123", new URLSearchParams("t=abc&paymentId=p1&token=pay"))
    ).toBe("/orders/ABC123?paymentId=p1&token=pay");
  });

  it("drops the query entirely when the token was the only param", () => {
    expect(withoutAccessToken("/hu/orders/ABC123", new URLSearchParams("t=abc"))).toBe(
      "/hu/orders/ABC123"
    );
    expect(withoutAccessToken("/orders/ABC123", new URLSearchParams())).toBe("/orders/ABC123");
  });
});
