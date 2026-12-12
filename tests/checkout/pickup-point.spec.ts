/** Seam: the checkout's pickup-point picker and Szállítás step validation vs.
 * the shop API's GLS points — the fake GLS client's fixed list serves the
 * dialog, Szállítás blocks advancing until a point is chosen, and the chosen
 * point reaches the order through the queued save. */
import { expect, test } from "./fixtures";
import {
  acceptTermsAndSubmit,
  addToBasket,
  chooseDelivery,
  chooseOption,
  choosePickupPoint,
  continueFromShipping,
  expectOrderPlaced,
  expectPickupMapVisible,
  expectPickupPointHidden,
  expectPickupPointRequired,
  expectShippingAddressCollapsed,
  expectShippingAlertHidden,
  expectShippingBlockedByAddress,
  expectShippingBlockedByPickupPoint,
  fillContact,
  fillPickupBilling,
  goToCheckoutInApp,
  openPickupDialog,
  openProductFromList,
  pickupSummary,
  step,
  switchPickupDialogTab,
} from "./pages";
import { createProduct } from "./helpers";

test.beforeAll(async () => {
  await createProduct();
});

test("a GLS CsomagPont order is blocked at Szállítás without a point and carries the chosen point onto the order", async ({
  page,
}) => {
  await openProductFromList(page, /E2E Párna/);
  await chooseOption(page, /50x50/);
  await addToBasket(page);
  await goToCheckoutInApp(page);
  await fillContact(page);

  await chooseDelivery(page, /CsomagPont/);
  await expectPickupPointRequired(page);
  await expectShippingBlockedByPickupPoint(page);

  await openPickupDialog(page);
  await expectPickupMapVisible(page);
  await choosePickupPoint(page, /SPAR/);
  await expectShippingAlertHidden(page);

  await expect(pickupSummary(page)).toContainText("SPAR");
  await expect(pickupSummary(page)).toContainText("Váci utca 10");
  await expect(pickupSummary(page)).toContainText("1052 Budapest");

  await continueFromShipping(page);
  await fillPickupBilling(page);
  await expect(page.getByTestId("review-shipping")).toContainText("GLS CsomagPont");
  await expect(page.getByTestId("review-shipping")).toContainText("SPAR");
  await expect(page.getByTestId("review-shipping")).toContainText("Váci utca 10, 1052 Budapest");

  await acceptTermsAndSubmit(page);
  await expectOrderPlaced(page);
});

test("the picker's state follows the delivery method: a method without a point shows no picker", async ({
  page,
}) => {
  await openProductFromList(page, /E2E Párna/);
  await chooseOption(page, /50x50/);
  await addToBasket(page);
  await goToCheckoutInApp(page);
  await fillContact(page);

  await chooseDelivery(page, /^GLS házhozszállítás ·/);
  await expectPickupPointHidden(page);

  await chooseDelivery(page, /CsomagPont/);
  await expectPickupPointRequired(page);
});

test("a failed Szállítás continue leaves no stale address error after switching to a point method", async ({
  page,
}) => {
  await openProductFromList(page, /E2E Párna/);
  await chooseOption(page, /50x50/);
  await addToBasket(page);
  await goToCheckoutInApp(page);
  await fillContact(page);

  await chooseDelivery(page, /^GLS házhozszállítás ·/);
  await expectShippingBlockedByAddress(page);

  await chooseDelivery(page, /CsomagPont/);
  await choosePickupPoint(page, /SPAR/);

  await expect(pickupSummary(page)).toContainText("SPAR");
  await expectShippingAddressCollapsed(page);
  await expectShippingAlertHidden(page);
  await expect(step(page, "shipping").getByText("Kérjük, add meg az utcát.")).toHaveCount(0);
});

test("on mobile the pickup dialog stays inside the viewport and loads the map tab without worker errors", async ({
  page,
}) => {
  const workerErrors: string[] = [];

  page.on("console", (msg) => {
    if (msg.type() === "error" && msg.text().includes("Worker failed to load")) {
      workerErrors.push(msg.text());
    }
  });
  page.on("pageerror", (err) => {
    workerErrors.push(err.message);
  });

  await openProductFromList(page, /E2E Párna/);
  await chooseOption(page, /50x50/);
  await addToBasket(page);
  await goToCheckoutInApp(page);
  await fillContact(page);

  await page.setViewportSize({ width: 390, height: 844 });
  await chooseDelivery(page, /CsomagPont/);
  await expectPickupPointRequired(page);

  const dialog = await openPickupDialog(page);
  const dialogBox = await dialog.boundingBox();
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);

  expect(scrollWidth).toBeLessThanOrEqual(390);
  expect(dialogBox).not.toBeNull();
  expect(dialogBox?.y ?? -1).toBeGreaterThanOrEqual(0);
  expect((dialogBox?.y ?? 999) + (dialogBox?.height ?? 999)).toBeLessThanOrEqual(844);
  expect(dialogBox?.width ?? 0).toBeGreaterThan(280);
  expect(dialogBox?.width ?? 999).toBeLessThanOrEqual(390);

  await switchPickupDialogTab(page, "map");
  await expectPickupMapVisible(page);

  const mapBox = await dialog.getByTestId("pickup-map").boundingBox();

  expect(mapBox?.width ?? 0).toBeGreaterThan(200);
  expect(mapBox?.height ?? 0).toBeGreaterThan(200);
  expect(workerErrors).toEqual([]);
});
