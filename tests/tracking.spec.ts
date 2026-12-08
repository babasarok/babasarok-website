import { test, expect } from "@playwright/test";
import {
  ACCEPT_ALL_BUTTON,
  MEASUREMENT_REQUEST,
  beaconOf,
  dismissRegionDialog,
  trackErrors,
  trackRequests,
} from "./tracking-helpers";

// Normative scenarios of docs/specs/consent-tracking.md ("No consent, no
// requests", "Accept all") against the built site. localhost falls back to the
// babasarok.net pixel (see metaPixelId in src/lib/tracking.ts); the
// bellacot.eu variant runs in the chromium-bellacot project.

const BABASAROK_PIXEL = "1683952989437942";

test("no consent, no measurement requests", async ({ page }) => {
  const requests = trackRequests(page, MEASUREMENT_REQUEST);
  const errors = trackErrors(page);

  await page.goto("/");

  // The region dialog may open over the banner and block its buttons.
  await dismissRegionDialog(page);

  await expect(page.getByRole("button", { name: ACCEPT_ALL_BUTTON })).toBeVisible();
  // A tracker that leaks past consent would fire on mount; give it a beat.
  await page.waitForTimeout(2000);

  expect(requests, "measurement requests before any consent").toEqual([]);
  expect(errors, "errors on an unconsented page").toEqual([]);
});

test("accepting all loads GTM and the babasarok pixel", async ({ page }) => {
  const gtm = trackRequests(page, /googletagmanager\.com\/gtm\.js/);
  const fbevents = trackRequests(page, /connect\.facebook\.net\/en_US\/fbevents\.js/);
  const beacons = trackRequests(page, /facebook\.com\/tr/);
  const errors = trackErrors(page);

  await page.goto("/");
  await dismissRegionDialog(page);
  await page.getByRole("button", { name: ACCEPT_ALL_BUTTON }).click();

  await expect.poll(() => gtm.length > 0, { timeout: 10_000 }).toBe(true);
  await expect.poll(() => fbevents.length > 0, { timeout: 10_000 }).toBe(true);
  await expect
    .poll(() => beaconOf(beacons, "PageView").id, { timeout: 10_000 })
    .toBe(BABASAROK_PIXEL);

  expect(errors, "errors from the consent-gated trackers").toEqual([]);
});
