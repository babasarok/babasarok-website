/** Seam: the Language and Region dialog's manual storefront switch vs. the
 * per-storefront checkout (ADR 0022 M13/M14): the HU basket and its forint
 * totals stay behind, the Europe storefront starts with an empty basket,
 * prices the same configuration in euros, unlocks its address-gated delivery
 * for a Slovak address, and offers Barion alone on the payment step. The
 * gateway itself is out of scope: the journey stops at the offered methods. */
import { expect, test } from "./fixtures";
import {
  addToBasket,
  chooseDelivery,
  chooseOption,
  chooseRegion,
  continueFromBilling,
  continueFromShipping,
  expectEmptyBasket,
  expectLine,
  expectTotal,
  fillContact,
  fillSlovakAddress,
  goToCheckoutInApp,
  openCheckout,
  openProductFromList,
  step,
} from "./pages";
import { createProduct } from "./helpers";

test.beforeAll(async () => {
  await createProduct();
});

test("the shipping card asks the destination before the delivery method", async ({ page }) => {
  await openProductFromList(page, /E2E Párna/);
  await chooseOption(page, /40x40/);
  await addToBasket(page);
  await goToCheckoutInApp(page);
  await fillContact(page);

  const shipping = step(page, "shipping");
  const country = shipping.getByLabel(/^Ország/);
  const street = shipping.getByLabel(/^Utca/);

  await test.step("the country row leads the card, above the method radios", async () => {
    const countryRow = shipping.locator("> *").first();
    const radio = shipping.getByRole("radio").first();

    await expect(countryRow).toContainText(/^Ország/);
    await expect(countryRow.getByRole("combobox")).toBeVisible();
    await expect(country).toBeVisible();
    await expect(radio).toBeVisible();
  });

  await test.step("an address-gated method opens the fields below the methods", async () => {
    await chooseDelivery(page, /utánvéttel/);

    await expect(street).toBeVisible();
  });

  await test.step("personal pickup collapses the fields, the country row stays", async () => {
    await chooseDelivery(page, /Személyes átvétel/);

    const collapsed = shipping.locator("> div[aria-hidden='true']");

    await expect(collapsed.getByLabel(/^Utca/)).toBeAttached();
    await expect(country).toBeVisible();
  });
});

test("the manual region switch moves the checkout from HUF to the Europe storefront", async ({
  page,
}) => {
  await test.step("HU: the configurator's forint total in the basket", async () => {
    await openProductFromList(page, /E2E Párna/);
    await chooseOption(page, /40x40/);
    await addToBasket(page);
    await goToCheckoutInApp(page);
    await expectLine(page, /40x40/, 1);
    await expectTotal(page, /9\s?000\s?Ft/);
    await expect(page.getByTestId("checkout-total").first()).not.toContainText("€");
  });

  await test.step("HU: the shipping card's country select offers Hungary alone", async () => {
    const country = step(page, "shipping").getByLabel(/^Ország/);

    await expect(country).toBeDisabled();
    await expect(country.locator("option[value='HU']")).toHaveCount(1);
    await expect(country.locator("option[value='SK']")).toHaveCount(0);
  });

  await test.step("the dialog's country choice switches to the EUR channel", async () => {
    await chooseRegion(page, /Szlovákia \(€\)/);
  });

  await test.step("the catalog prices in euros and the basket is separate", async () => {
    await openCheckout(page);
    await expectEmptyBasket(page);

    await openProductFromList(page, /E2E Párna/);
    await chooseOption(page, /40x40/);
    await expect(page.getByText(/20[.,]00\s?(EUR|€)/).first()).toBeVisible();

    await addToBasket(page);
    await goToCheckoutInApp(page);
    await expectLine(page, /40x40/, 1);
    await expectTotal(page, /20[.,]00\s?(EUR|€)/);
  });

  await test.step("the shipping step: Slovakia in the Ország select, the method eligible at once", async () => {
    await fillContact(page);

    const shipping = step(page, "shipping");
    const country = shipping.getByLabel(/^Ország/);

    await expect(country).toBeDisabled();
    await expect(country.locator("option[value='SK']")).toHaveText("Szlovákia");
    await expect(country.locator("option[value='HU']")).toHaveCount(0);

    // The step saves the storefront's country on arrival, which is what
    // makes the destination-country-gated method eligible — no address
    // needed to see it, the address fields open once it is chosen.
    await expect(shipping.getByRole("radio", { name: /GLS home delivery/ })).toBeVisible();

    await chooseDelivery(page, /GLS home delivery/);
    await fillSlovakAddress(page);
    await continueFromShipping(page);
  });

  await test.step("the payment step offers Barion only, totals in euros", async () => {
    await continueFromBilling(page);

    const payment = step(page, "payment");

    await expect(payment.getByTestId("payment-barion")).toBeAttached();
    await expect(payment.getByTestId("payment-bank-transfer")).toHaveCount(0);
    await expectTotal(page, /20[.,]00\s?(EUR|€)/);
  });
});
