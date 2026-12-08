import { describe, expect, it } from "vitest";
import { crossCurrencyAssignmentRefusal } from "./storefront-scope";

describe("cross-currency assignment refusal", () => {
  it.each(["promotion", "shipping-method"] as const)(
    "allows a %s into a channel of the same currency",
    (entity) => {
      expect(crossCurrencyAssignmentRefusal(entity, "HUF", "HUF")).toBeUndefined();
    }
  );

  it("refuses a forint promotion into the EUR channel", () => {
    expect(crossCurrencyAssignmentRefusal("promotion", "HUF", "EUR")).toBe(
      "A promóció összegei HUF pénznemben vannak megadva, a célcsatornáé EUR: " +
        "ott ugyanazok a számok EUR összegként érvényesülnének. " +
        "Ne rendeld hozzá: hozz létre külön promóciót a célcsatornában, EUR összegekkel."
    );
  });

  it("refuses a euro shipping method into the forint channel", () => {
    expect(crossCurrencyAssignmentRefusal("shipping-method", "EUR", "HUF")).toBe(
      "A szállítási mód összegei EUR pénznemben vannak megadva, a célcsatornáé HUF: " +
        "ott ugyanazok a számok HUF összegként érvényesülnének. " +
        "Ne rendeld hozzá: hozz létre külön szállítási módot a célcsatornában, HUF összegekkel."
    );
  });
});
