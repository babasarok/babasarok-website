import { expect, type Page } from "@playwright/test";

/**
 * Seam: the consent banner's wiring vs. the real third-party measurement
 * endpoints on the built site. These events are test traffic only — the
 * browser runs flagged for automation, so Meta's bot filtering should drop
 * them; nothing here feeds real reporting.
 */

/** Every measurement endpoint the consent-gated trackers may touch. */
export const MEASUREMENT_REQUEST =
  /googletagmanager\.com|connect\.facebook\.net|(^|\.)facebook\.com/;

/** The banner's accept-all button, in both site languages. */
export const ACCEPT_ALL_BUTTON = /összes elfogadása|accept all/i;

/** The "Language and region" dialog, which auto-opens when the visitor's
 * country can't be resolved (e.g. under `wrangler dev`) and blocks clicks
 * until dismissed. */
export const REGION_DIALOG = /nyelv és régió|language and region/i;

/**
 * Closes the region dialog if it opened. The storefront lookup it waits on is
 * async, so tests that click anything else must call this first.
 */
export async function dismissRegionDialog(page: Page): Promise<void> {
  const dialog = page.getByRole("dialog", { name: REGION_DIALOG });

  try {
    await dialog.waitFor({ state: "visible", timeout: 5000 });
  } catch {
    return;
  }

  await dialog.getByRole("button", { name: /bezárás|close/i }).click();
  await expect(dialog).toBeHidden();
}

/** Collects every request URL matching `pattern` from the moment of the call. */
export function trackRequests(page: Page, pattern: RegExp): string[] {
  const urls: string[] = [];

  page.on("request", (request) => {
    if (pattern.test(request.url())) {
      urls.push(request.url());
    }
  });

  return urls;
}

/**
 * Collects uncaught page errors and console errors — the "broken pixel with a
 * script error" failure mode this suite exists to catch, which the hydration
 * suite deliberately ignores as third-party noise.
 */
export function trackErrors(page: Page): string[] {
  const messages: string[] = [];

  page.on("pageerror", (error) => {
    messages.push(String(error));
  });

  page.on("console", (message) => {
    if (message.type() === "error") {
      messages.push(message.text());
    }
  });

  return messages;
}

/** The pixel id and event name carried by a `facebook.com/tr` beacon URL. */
export function beaconOf(urls: string[], eventName: string): { id: string | null } {
  const beacon = urls
    .map((url) => new URL(url))
    .find((url) => url.searchParams.get("ev") === eventName);
  return { id: beacon?.searchParams.get("id") ?? null };
}
