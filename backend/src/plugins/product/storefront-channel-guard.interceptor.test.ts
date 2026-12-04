import { describe, expect, it } from "vitest";
import { storefrontChannelRefusal } from "./storefront-channel-guard.interceptor";

const assignmentMutations = ["assignProductsToChannel", "assignProductVariantsToChannel"];
const creationMutations = ["createProduct", "createProductVariants"];

describe("storefront channel guard decisions", () => {
  it.each([...assignmentMutations, ...creationMutations])(
    "allows %s in the default channel",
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

  it.each(creationMutations)("refuses %s in a storefront context", (mutation) => {
    expect(storefrontChannelRefusal(mutation, false)).toBe(
      "Terméket és variánst csak az alapértelmezett csatornában hozz létre. " +
        "Más csatornában a Vendure a megadott ár számát az alapértelmezett csatorna áraként is rögzíti. " +
        "Válts az alapértelmezett csatornára a dashboardban."
    );
  });

  it("ignores unrelated mutations", () => {
    expect(storefrontChannelRefusal("updateProduct", false)).toBeUndefined();
  });
});
