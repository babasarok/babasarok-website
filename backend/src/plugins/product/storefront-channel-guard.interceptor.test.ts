import { describe, expect, it } from "vitest";
import {
  PRODUCT_ASSIGNMENT_REFUSAL,
  PRODUCT_CREATION_REFUSAL,
  storefrontChannelRefusal,
} from "./storefront-channel-guard.interceptor";

const assignmentMutations = ["assignProductsToChannel", "assignProductVariantsToChannel"];
const creationMutations = [
  "createProduct",
  "createProductDefinition",
  "createProductVariants",
  "duplicateEntity",
];

describe("storefront channel guard decisions", () => {
  it.each([...assignmentMutations, ...creationMutations])(
    "allows %s in the default channel",
    (mutation) => {
      expect(storefrontChannelRefusal(mutation, true)).toBeUndefined();
    }
  );

  it.each(assignmentMutations)("refuses %s targeting any other channel", (mutation) => {
    expect(storefrontChannelRefusal(mutation, false)).toBe(PRODUCT_ASSIGNMENT_REFUSAL);
    expect(PRODUCT_ASSIGNMENT_REFUSAL).toContain("„Áruházak” kártyán");
  });

  it.each(creationMutations)("refuses %s in any other channel", (mutation) => {
    expect(storefrontChannelRefusal(mutation, false)).toBe(PRODUCT_CREATION_REFUSAL);
    expect(PRODUCT_CREATION_REFUSAL).toContain("alapértelmezett csatornában");
  });

  it("ignores unrelated mutations", () => {
    expect(storefrontChannelRefusal("updateProduct", false)).toBeUndefined();
  });
});
