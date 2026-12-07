import { describe, expect, it } from "vitest";
import { storefrontChannelRefusal } from "./storefront-channel-guard.interceptor";

const assignmentMutations = ["assignProductsToChannel", "assignProductVariantsToChannel"];
const creationMutations = ["createProduct", "createProductVariants"];

describe("storefront channel guard decisions", () => {
  it.each([...assignmentMutations, ...creationMutations])(
    "allows %s in the HU channel",
    (mutation) => {
      expect(storefrontChannelRefusal(mutation, true)).toBeUndefined();
    }
  );

  it.each(assignmentMutations)("refuses %s targeting a storefront channel", (mutation) => {
    expect(storefrontChannelRefusal(mutation, false)).toBe(
      "A csatornához rendelés a forintárat változatlan számmal másolná át az áruház eladási áraként. " +
        "Ne ezt a műveletet használd: az árat a termék oldalán, az áruház árainak megadásával add meg."
    );
  });

  it.each(creationMutations)("refuses %s outside the HU channel", (mutation) => {
    expect(storefrontChannelRefusal(mutation, false)).toBe(
      "Terméket és variánst csak a(z) „hu” csatornában hozz létre: ott születik minden termék, " +
        "a többi áruházba a termék oldaláról kerül, a saját áraival. " +
        "Válts a dashboardban a(z) „hu” csatornára."
    );
  });

  it("ignores unrelated mutations", () => {
    expect(storefrontChannelRefusal("updateProduct", false)).toBeUndefined();
  });
});
