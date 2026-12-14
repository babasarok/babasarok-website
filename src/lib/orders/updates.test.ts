import { describe, expect, it } from "vitest";
import { parseMessageArgs, updateMessageKey, UPDATE_KINDS } from "./updates";

describe("updateMessageKey", () => {
  it("maps a message code onto the dictionaries' message map", () => {
    expect(updateMessageKey("state.ArrangingPayment")).toBe(
      "orders.update.messages.state.ArrangingPayment"
    );
  });
});

describe("parseMessageArgs", () => {
  it("decodes string and numeric arguments and formats money values", () => {
    expect(parseMessageArgs('{"note":"Készül a csomag"}')).toEqual({ note: "Készül a csomag" });
    expect(parseMessageArgs('{"amount":11000,"currencyCode":"HUF"}')).toEqual({
      amount: "11\u00A0000\u00A0Ft",
      currencyCode: "HUF",
    });
    expect(parseMessageArgs('{"priceChange":-2500,"currencyCode":"HUF"}')).toEqual({
      priceChange: "2500\u00A0Ft",
      currencyCode: "HUF",
    });
  });

  it("answers empty arguments for null, malformed JSON and non-primitive values", () => {
    expect(parseMessageArgs(null)).toEqual({});
    expect(parseMessageArgs("not json")).toEqual({});
    expect(parseMessageArgs('{"nested":{"a":1}}')).toEqual({});
    expect(parseMessageArgs("[]")).toEqual({});
  });
});

describe("UPDATE_KINDS", () => {
  it("pins the five feed kinds the backend emits", () => {
    expect(UPDATE_KINDS).toEqual(["state", "payment", "modification", "shipping", "note"]);
  });
});
