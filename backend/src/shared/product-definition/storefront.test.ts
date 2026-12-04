import { describe, expect, it } from "vitest";
import { canonicalJson } from "./canonical-json";
import { lengthProduct, unitProduct } from "../pricing/line-price-fixtures";
import { definitionForStorefront } from "./storefront";

describe("definitionForStorefront", () => {
  it.each([
    ["unit pricing", unitProduct],
    ["length pricing", lengthProduct],
  ])("projects the HU %s definition without changing it", (_name, stored) => {
    const projected = definitionForStorefront(stored, "hu");

    expect(projected).toEqual(stored);
    expect(canonicalJson(projected)).toBe(canonicalJson(stored));
  });
});
