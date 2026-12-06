import { test, expect } from "@playwright/test";
import {
  ACCEPT_ALL_BUTTON,
  beaconOf,
  dismissRegionDialog,
  trackErrors,
  trackRequests,
} from "./tracking-helpers";

// Runs only in the chromium-bellacot project (see playwright.config.ts), whose
// Chromium maps bellacot.eu to 127.0.0.1 — no DNS, but the page really runs
// under the bellacot.eu hostname, so metaPixelId() must pick the Bellacot
// pixel (docs/specs/consent-tracking.md, "one build serves both shop domains").

const BELLACOT_PIXEL = "2252420048818889";
const SITE_PORT = 4321;

test("the bellacot.eu domain loads the Bellacot pixel", async ({ page }) => {
  const beacons = trackRequests(page, /facebook\.com\/tr/);

  await page.goto(`http://bellacot.eu:${SITE_PORT}/`);
  await dismissRegionDialog(page);
  await page.getByRole("button", { name: ACCEPT_ALL_BUTTON }).click();

  await expect
    .poll(() => beaconOf(beacons, "PageView").id, { timeout: 10_000 })
    .toBe(BELLACOT_PIXEL);

  expect(trackErrors(page), "errors from the consent-gated trackers").toEqual([]);
});
