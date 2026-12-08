import { describe, expect, test } from "vitest";

import { brandFromHost, brandNameForOrder } from "./brand";

describe("brandFromHost", () => {
  test("maps each brand's apex domain", () => {
    expect(brandFromHost("babasarok.net")).toBe("babasarok");
    expect(brandFromHost("bellacot.eu")).toBe("bellacot");
  });

  test("strips www and is case-insensitive", () => {
    expect(brandFromHost("www.babasarok.net")).toBe("babasarok");
    expect(brandFromHost("WWW.BellaCot.EU")).toBe("bellacot");
  });

  test("trims surrounding whitespace", () => {
    expect(brandFromHost(" bellacot.eu ")).toBe("bellacot");
  });

  test("strips the port and a trailing dot from a Host header", () => {
    expect(brandFromHost("localhost:4000")).toBe("babasarok");
    expect(brandFromHost("bellacot.eu:443")).toBe("bellacot");
    expect(brandFromHost("babasarok.net.")).toBe("babasarok");
  });

  test("defaults unknown hosts — previews, localhost, empty", () => {
    expect(brandFromHost("feat-something.babasarok.net")).toBe("babasarok");
    expect(brandFromHost("localhost")).toBe("babasarok");
    expect(brandFromHost(null)).toBe("babasarok");
    expect(brandFromHost("")).toBe("babasarok");
  });
});

describe("brandNameForOrder", () => {
  test("the order's origin domain picks the brand name", () => {
    expect(brandNameForOrder("babasarok.net")).toBe("Babasarok");
    expect(brandNameForOrder("bellacot.eu")).toBe("BellaCot");
    expect(brandNameForOrder("www.babasarok.net")).toBe("Babasarok");
  });

  test("an order without an origin domain belongs to the default brand", () => {
    expect(brandNameForOrder(null)).toBe("Babasarok");
    expect(brandNameForOrder("")).toBe("Babasarok");
  });
});
