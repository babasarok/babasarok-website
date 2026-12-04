/** Seam: storefront-specific browser sessions vs. Vendure's active order across selection and reload. */
import { test } from "./fixtures";
import {
  addToBasket,
  chooseOption,
  expectEmptyBasket,
  expectLine,
  goToCheckoutInApp,
  openCheckout,
  openProductFromList,
} from "./pages";
import { createProduct, setStorefrontOverride } from "./helpers";

test.beforeAll(async () => {
  await createProduct();
});

test("switching storefronts restores only that storefront's basket", async ({
  page,
  context,
  baseURL,
}) => {
  if (baseURL === undefined) {
    throw new Error("the checkout project needs a baseURL to set storefront selection");
  }

  await setStorefrontOverride(context, baseURL, "eur");
  await openProductFromList(page, /E2E Párna/);
  await chooseOption(page, /40x40/);
  await addToBasket(page);
  await goToCheckoutInApp(page);
  await expectLine(page, /40x40/, 1);

  await setStorefrontOverride(context, baseURL, "hu");
  await openCheckout(page);
  await expectEmptyBasket(page);

  await setStorefrontOverride(context, baseURL, "eur");
  await openCheckout(page);
  await expectLine(page, /40x40/, 1);
});
