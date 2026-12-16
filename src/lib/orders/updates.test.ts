import { describe, expect, it } from "vitest";
import { formatMoney } from "@/lib/basket/money";
import { parseMessageArgs, updateMessageKey, UPDATE_KINDS } from "./updates";

describe("updateMessageKey", () => {
  it("maps a message code onto the dictionaries' message map", () => {
    expect(updateMessageKey("state.ArrangingPayment")).toBe(
      "orders.update.messages.state.ArrangingPayment"
    );
  });
});

describe("parseMessageArgs", () => {
  it("decodes string and numeric arguments and formats money values in the page locale", () => {
    expect(parseMessageArgs('{"note":"Készül a csomag"}', "hu")).toEqual({
      note: "Készül a csomag",
    });
    expect(parseMessageArgs('{"amount":11000,"currencyCode":"HUF"}', "hu")).toEqual({
      amount: formatMoney(11_000, "HUF", "hu"),
      currencyCode: "HUF",
    });
    expect(parseMessageArgs('{"priceChange":-2500,"currencyCode":"HUF"}', "hu")).toEqual({
      priceChange: formatMoney(2500, "HUF", "hu"),
      currencyCode: "HUF",
    });
    expect(parseMessageArgs('{"amount":1250,"currencyCode":"EUR"}', "en")).toEqual({
      amount: formatMoney(1250, "EUR", "en"),
      currencyCode: "EUR",
    });
  });

  it("answers empty arguments for null, malformed JSON and non-primitive values", () => {
    expect(parseMessageArgs(null, "hu")).toEqual({});
    expect(parseMessageArgs("not json", "hu")).toEqual({});
    expect(parseMessageArgs('{"nested":{"a":1}}', "hu")).toEqual({});
    expect(parseMessageArgs("[]", "hu")).toEqual({});
  });
});

describe("UPDATE_KINDS", () => {
  it("pins the five feed kinds the backend emits", () => {
    expect(UPDATE_KINDS).toEqual(["state", "payment", "modification", "shipping", "note"]);
  });
});
