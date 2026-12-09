// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { loadBarionPixel } from "./barionPixel";

describe("loadBarionPixel", () => {
  beforeEach(() => {
    delete globalThis.window.bp;
    delete globalThis.window.barion_pixel_id;
    document.head.innerHTML = "";
    document.body.innerHTML = "";
  });

  it("does nothing when pixelId is absent", () => {
    loadBarionPixel();
    loadBarionPixel("");

    expect(globalThis.window.bp).toBeUndefined();
    expect(document.querySelectorAll("script")).toHaveLength(0);
  });

  it("loads bp.js once and queues the init event", () => {
    loadBarionPixel("BP-0000000000-00");
    loadBarionPixel("BP-0000000000-00");

    const scripts = document.querySelectorAll('script[src="https://pixel.barion.com/bp.js"]');

    expect(scripts).toHaveLength(1);
    expect(globalThis.window.barion_pixel_id).toBe("BP-0000000000-00");
    expect(globalThis.window.bp?.q).toEqual([["init", "addBarionPixelId", "BP-0000000000-00"]]);
  });
});
