import { describe, expect, test } from "vitest";

import { HOST_TO_BRAND, brandFromHost, getDefaultBrand, getBrand, traderName } from "./brand";

describe("brandFromHost", () => {
  test("maps each brand's apex domain", () => {
    expect(brandFromHost("babasarok.net")).toBe("babasarok");
    expect(brandFromHost("bellacot.eu")).toBe("bellacot");
  });

  test("strips www and is case-insensitive", () => {
    expect(brandFromHost("www.babasarok.net")).toBe("babasarok");
    expect(brandFromHost("WWW.BellaCot.EU")).toBe("bellacot");
  });

  test("strips the port and a trailing dot from a Host header", () => {
    expect(brandFromHost("localhost:4321")).toBe("babasarok");
    expect(brandFromHost("bellacot.eu:443")).toBe("bellacot");
    expect(brandFromHost("babasarok.net.")).toBe("babasarok");
  });

  test("defaults unknown hosts — previews, localhost, empty", () => {
    expect(brandFromHost("feat-something.babasarok.net")).toBe("babasarok");
    expect(brandFromHost("localhost")).toBe("babasarok");
    expect(brandFromHost(null)).toBe("babasarok");
    expect(brandFromHost("")).toBe("babasarok");
  });

  test("trim surrounding whitespace from a raw header value", () => {
    expect(brandFromHost(" bellacot.eu ")).toBe("bellacot");
  });
});

describe("brand registry", () => {
  test("every host map entry names a known brand", () => {
    for (const id of Object.values(HOST_TO_BRAND)) {
      expect(Object.keys(getBrand(id))).toContain("name");
    }
  });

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

  test("the default brand is babasarok and the trader never switches", () => {
    expect(getDefaultBrand().id).toBe("babasarok");
    expect(traderName).toBe(getBrand("babasarok").name);
  });
});
