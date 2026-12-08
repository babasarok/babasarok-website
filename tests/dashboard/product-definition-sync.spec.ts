import { expect, test } from "@playwright/test";
import { createManualProduct, login, stockTable } from "./helpers";

/**
 * Seam: dashboard Money formatting vs. server ForintMoneyStrategy (precision 0,
 * so a stored 15400 renders as whole Forints rather than 154.00).
 */

test("the stock variants table renders the price as whole Forints", async ({ page }) => {
  await login(page, "/products");

  const manualProductId = await createManualProduct(page, "e2e-manual");
  await page.goto(`/dashboard/products/${manualProductId}`);

  const varianta = stockTable(page).getByRole("row", { name: /E2E Manual Variant/ });
  await expect(varianta).toContainText(/15[,\u00A0 ]?400/);
  await expect(varianta).not.toContainText("154.00");
});
