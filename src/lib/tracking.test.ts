// Seam: the domains the site is served on vs. the pixel ids assigned in Meta
// Business Manager — one build serves both domains, so the pick is by hostname.
import { describe, expect, it } from "vitest";
import { metaPixelId, needsReload, type Consent } from "./tracking";

const at = "2026-10-22T00:00:00.000Z";

function consent(analytics: boolean, marketing: boolean): Consent {
  return {
    analytics,
    marketing,
    at,
  };
}

describe("metaPixelId", () => {
  it("uses the Bellacot pixel on bellacot.eu", () => {
    expect(metaPixelId("bellacot.eu")).toBe("1818721342502307");
  });

  it("uses the Babasárok pixel on babasarok.net and any other hostname", () => {
    expect(metaPixelId("babasarok.net")).toBe("1683952989437942");
    expect(metaPixelId("localhost")).toBe("1683952989437942");
  });
});

describe("needsReload", () => {
  it("never reloads when nothing was loaded before", () => {
    expect(needsReload(null, { analytics: true, marketing: true })).toBe(false);
  });

  it("does not reload when adding a tracker", () => {
    expect(needsReload(consent(true, false), { analytics: true, marketing: true })).toBe(false);
  });

  it("does not reload when a tracker stays loaded under the other purpose", () => {
    expect(needsReload(consent(true, false), { analytics: false, marketing: true })).toBe(false);
  });

  it("reloads when the last GTM purpose is withdrawn", () => {
    expect(needsReload(consent(true, false), { analytics: false, marketing: false })).toBe(true);
  });

  it("reloads when marketing (Meta) is withdrawn", () => {
    expect(needsReload(consent(false, true), { analytics: false, marketing: false })).toBe(true);
    expect(needsReload(consent(true, true), { analytics: true, marketing: false })).toBe(true);
  });
});
