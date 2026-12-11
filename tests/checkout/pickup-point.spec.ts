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
  expectShippingAlertHidden,
  expectShippingBlockedByPickupPoint,
  fillContact,
  fillPickupBilling,
  goToCheckoutInApp,
  openPickupDialog,
  openProductFromList,
  pickupSummary,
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
