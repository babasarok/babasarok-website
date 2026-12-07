import { test } from "@playwright/test";
import { dismissRegionDialog } from "./tracking-helpers";
import {
  clickHeaderLogo,
  expectPage,
  switchLanguage,
  useBrowserLanguages,
  useStoredLocale,
} from "./language-helpers";

// Language negotiation (ADR 0024): bare URLs are the English canonical, a
// Hungarian visitor is sent to the /hu/ twin of any bare page, and prefixed
// URLs are authoritative.

test("a Hungarian browser on a bare deep link lands on its /hu/ twin", async ({ page }) => {
  await useBrowserLanguages(page, ["hu-HU", "hu"]);

  await page.goto("/contact/?ref=ad#form");

  await expectPage(page, "/hu/contact/?ref=ad#form", "hu");
});

test("the first matching browser language wins", async ({ page }) => {
  await useBrowserLanguages(page, ["de-DE", "hu", "en"]);

  await page.goto("/product/");

  await expectPage(page, "/hu/product/", "hu");
});

test("an English browser stays on the bare canonical", async ({ page }) => {
  await useBrowserLanguages(page, ["en-US", "en"]);

  await page.goto("/contact/");

  await expectPage(page, "/contact/", "en");
});

test("a stored English choice beats a Hungarian browser", async ({ page }) => {
  await useBrowserLanguages(page, ["hu-HU"]);
  await useStoredLocale(page, "en");

  await page.goto("/contact/");

  await expectPage(page, "/contact/", "en");
});

test("an explicit /en/ URL is not redirected", async ({ page }) => {
  await useBrowserLanguages(page, ["hu-HU"]);

  await page.goto("/en/contact/");

  await expectPage(page, "/en/contact/", "en");
});

test("an in-app navigation to a bare URL lands on its /hu/ twin", async ({ page }) => {
  await useStoredLocale(page, "hu");
  await page.goto("/en/contact/");
  await dismissRegionDialog(page);

  await clickHeaderLogo(page);

  await expectPage(page, "/hu/", "hu");
});

test("Back after switching to Hungarian shows the English page it left", async ({ page }) => {
  await useBrowserLanguages(page, ["en-US"]);
  await page.goto("/contact/");
  await switchLanguage(page, /magyar/i);
  await expectPage(page, "/hu/contact/", "hu");

  await page.goBack();

  await expectPage(page, "/contact/", "en");
});
