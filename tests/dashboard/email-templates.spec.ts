import { expect, test } from "@playwright/test";
import { login } from "./helpers";

/**
 * Seam: the dashboard's email template preview page vs. the admin API's
 * preview query and the bundled Handlebars files. The owner switches
 * templates, scenarios and languages without sending real email; a template
 * with no English body shows the Hungarian fallback with a note.
 */
test("previews and switches email templates, scenarios and languages", async ({ page }) => {
  await login(page, "/email-templates");

  const frame = page.frameLocator("iframe[title^='Rendelés visszaigazolás']");

  await expect(page.getByRole("button", { name: "Rendelés visszaigazolás" })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect(page.getByText("Köszönjük a rendelésed: A7K2M9Q4R8T3X6VP")).toBeVisible();
  await expect(frame.locator("body")).toContainText("Utalási adatok");
  await expect(frame.locator("body")).toContainText("DÍJ-2026-0042");

  await page.getByRole("combobox").first().click();
  await page.getByRole("option", { name: "Angol" }).click();

  await expect(page.getByText("Thank you for your order: A7K2M9Q4R8T3X6VP")).toBeVisible();
  await expect(page.locator("iframe")).toHaveAttribute("title", /angol/);
  await expect(frame.locator("body")).toContainText("Dear customer");
  await expect(frame.locator("body")).toContainText("IBAN");

  await page.getByRole("combobox").nth(1).click();
  await page.getByRole("option", { name: "Utánvét előleggel — Barion" }).click();

  await expect(frame.locator("body")).toContainText("your order carries a deposit of");
  await expect(frame.locator("body")).toContainText("Barion's secure payment page");

  await page.getByRole("button", { name: "Új rendelés (tulajdonosnak)" }).click();

  await expect(page.getByText(/nincs angol változat/)).toBeVisible();
  await expect(page.getByText("Új rendelés: A7K2M9Q4R8T3X6VP")).toBeVisible();
  await expect(page.frameLocator("iframe").locator("body")).toContainText("Új rendelés");
  await expect(page.getByRole("button", { name: "Új rendelés (tulajdonosnak)" })).toHaveAttribute(
    "aria-pressed",
    "true"
  );

  await page.getByRole("button", { name: "GLS csomag feladva" }).click();

  await expect(page.getByText(/nincs angol változat/)).toHaveCount(0);
  await expect(page.getByText("Your order is on its way: A7K2M9Q4R8T3X6VP")).toBeVisible();
  await expect(page.frameLocator("iframe").locator("body")).toContainText("GLS");

  await page.getByRole("combobox").nth(1).click();
  await page.getByRole("option", { name: "Csomagpont" }).click();

  await expect(page.frameLocator("iframe").locator("body")).toContainText("Szerencs Posta");
});
