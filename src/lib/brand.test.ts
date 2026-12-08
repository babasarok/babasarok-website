import { describe, expect, test } from "vitest";

import { getBrand } from "./brand";

describe("brand registry", () => {
  test("both brands carry every identity asset", () => {
    for (const id of ["babasarok", "bellacot"] as const) {
      const brand = getBrand(id);
      expect(brand.name).toBeTruthy();
      // The import shape (ImageMetadata vs a bare URL string) differs between
      // Astro's pipeline and plain Vitest; astro check owns that type. Here we
      // own completeness: every brand has an asset in every slot.
      expect(brand.logo).toBeTruthy();
      expect(brand.footerLogo).toBeTruthy();
      expect(brand.favicons.ico).toBeTruthy();
      expect(brand.favicons.safariPinnedTab).toBeTruthy();
      expect(brand.themeColor).toMatch(/^#[0-9a-fA-F]{6}$/);
      expect(brand.copyright).toContain(brand.name);
    }
  });
});
