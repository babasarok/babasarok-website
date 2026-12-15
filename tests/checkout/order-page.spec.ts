/**
 * Seam: the browser session vs. the customer order page's access model
 * (docs/specs/customer-order-page.md) — the placing session opens the order,
 * a stranger's device reaches the generic refusal and recovers by email, the
 * emailed `?t=` link exchanges for the session cookie and leaves the URL,
 * and the already-sent confirmation URL redirects onto the order page.
 */
import { expect, test } from "./fixtures";
import {
  acceptTermsAndSubmit,
  addToBasket,
  chooseOption,
  completeDetailsWithPickup,
  emailedOrderLink,
  expectOrderPlaced,
  goToCheckoutInApp,
  openProductFromList,
} from "./pages";
import { createProduct, setHuStorefrontOverride } from "./helpers";

test.beforeAll(async () => {
  await createProduct();
});

test("a placed order opens on the order page, recovers by email, and the old confirmation URL redirects", async ({
  page,
  browser,
}, testInfo) => {
  await openProductFromList(page, /E2E Párna/);
  await chooseOption(page, /50x50/);
  await addToBasket(page);
  await goToCheckoutInApp(page);
  await completeDetailsWithPickup(page);
  await acceptTermsAndSubmit(page);

  // Placing a transfer order lands directly on the order page for the placing
  // session, with the full view and the díjbekérő transfer details visible.
  const code = await expectOrderPlaced(page);

  expect(code).not.toBe("");
  await expect(page.getByTestId("order-payment-options")).toBeVisible();

  const baseURL = testInfo.project.use.baseURL;

  if (baseURL === undefined) {
    throw new Error(
      "the checkout project needs a baseURL to open the order page on another device"
    );
  }

  const device = await browser.newContext({ baseURL });
  await setHuStorefrontOverride(device, baseURL);
  const stranger = await device.newPage();

  try {
    // Another device, no token: the generic refusal, never order data.
    await stranger.goto(`/hu/orders/${code}`, { waitUntil: "domcontentloaded" });
    await expect(stranger.getByTestId("order-unauthorized")).toBeVisible();

    // The refusal leads to the recovery form with the order code prefilled.
    await stranger.getByTestId("order-recovery-link").click();
    await expect(stranger).toHaveURL(new RegExp(String.raw`/hu/orders/?\?code=${code}$`));
    await expect(stranger.getByLabel(/^Rendelésszám/)).toHaveValue(code);
    await stranger.getByLabel(/^Email cím/).fill("teszt@example.com");
    await stranger.getByTestId("order-recovery-submit").click();
    await expect(stranger.getByText("Elküldtük a linket")).toBeVisible();

    // The recovery email's capability link opens the order on any device,
    // and the token never rests in the URL.
    const link = await emailedOrderLink(stranger.request);
    await stranger.goto(link, { waitUntil: "domcontentloaded" });
    await expect(stranger.getByTestId("order-view")).toBeVisible();
    await expect(stranger.getByTestId("order-page-code")).toContainText(code);
    expect(new URL(stranger.url()).searchParams.has("t")).toBe(false);
  } finally {
    await device.close();
  }

  // Already-sent confirmation emails' URL forwards onto the order page,
  // where the placing session's view renders.
  await page.goto(`/hu/payment/confirmation?orderCode=${code}`, { waitUntil: "domcontentloaded" });
  await page.waitForURL(new RegExp(`/hu/orders/${code}`));
  await expect(page.getByTestId("order-view")).toBeVisible();
});
