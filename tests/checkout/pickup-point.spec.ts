/** Seam: the checkout's pickup-point picker vs. the shop API's GLS points and
 * the pickup-point placement gate — the fake GLS client's fixed list serves
 * the dialog, the chosen point reaches the order through the queued save, and
 * a point-method order placed without a point is refused by the gate. */
import { expect, test } from "./fixtures";
import {
  acceptTermsAndSubmit,
  addToBasket,
  chooseDelivery,
  chooseOption,
  choosePickupPoint,
  continueFromShipping,
  expectOrderPlaced,
  expectPickupPointHidden,
  expectPickupPointRequired,
  fillContact,
  fillPickupBilling,
  goToCheckoutInApp,
  openProductFromList,
  pickupSummary,
} from "./pages";
import { createProduct } from "./helpers";

test.beforeAll(async () => {
  await createProduct();
});

test("a GLS CsomagPont order is blocked without a point and carries the chosen point onto the order", async ({
  page,
}) => {
  await openProductFromList(page, /E2E Párna/);
  await chooseOption(page, /50x50/);
  await addToBasket(page);
  await goToCheckoutInApp(page);
  await fillContact(page);

  await chooseDelivery(page, /CsomagPont/);
  await expectPickupPointRequired(page);

  // The gate: walking the whole wizard without a point blocks the placement.
  await continueFromShipping(page);
  await fillPickupBilling(page);
  await acceptTermsAndSubmit(page);
  await expect(page.getByTestId("checkout-error")).toContainText("a csomagpont kiválasztása");

  // Back to the delivery step: the picker opens the fake GLS points and the
  // chosen point lands on the order.
  await page
    .getByTestId("review-shipping")
    .getByRole("button", { name: /Módosítás/ })
    .click();
  await expect(page).toHaveURL(/#shipping$/);

  await choosePickupPoint(page, /SPAR/);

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
