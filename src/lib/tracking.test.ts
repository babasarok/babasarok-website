// Seam: the domains the site is served on vs. the pixel ids assigned in Meta
// Business Manager — one build serves both domains, so the pick is by hostname.
import { describe, expect, it } from "vitest";
import { metaPixelId } from "./tracking";

describe("metaPixelId", () => {
  it("uses the Bellacot pixel on bellacot.eu", () => {
    expect(metaPixelId("bellacot.eu")).toBe("2252420048818889");
  });

  it("uses the Babasárok pixel on babasarok.net", () => {
    expect(metaPixelId("babasarok.net")).toBe("1683952989437942");
  });

  it("falls back to the Babasárok pixel on any other hostname", () => {
    expect(metaPixelId("localhost")).toBe("1683952989437942");
  });
});
