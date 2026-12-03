import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { z } from "zod";
import { adminApi, createManualProduct, login, shopApi } from "./helpers";

/**
 * Browser-level e2e for the stock dashboard's fulfillment gate on the
 * deposit branch's orders (ADR 0021 §4): a COD order rests in `DepositPaid`
 * with the 6 000 Ft deposit settled and the remainder outstanding by design
 * (collected at handover — the order ships partially paid), and the same
 * holds for `Returned` on the re-fulfillment path. The seam is the stock
 * gate (`canAddFulfillment` — zero outstanding money) vs. those custom
 * states: the patched gate must still render the Fulfill order action when
 * the state machine itself allows the transition (`DepositPaid → Shipped`).
 *
 * The order is placed through the shop API the way the checkout places it
 * (variant, customer, GLS COD delivery, accepted terms, `ArrangingPayment`);
 * the deposit rides the admin `recordDepositPayment` mutation — the same
 * settled payment the Barion callback or the IPN would record. The UI
 * language is English; the content is Hungarian.
 */

const run = Date.now().toString(36);

// The shop API's IdInterceptor decodes ID scalars into numbers (AGENTS.md,
// shop-API probing); the admin API keeps them strings. Both appear here, so
// every id parses either way and normalizes to the string the admin API and
// the dashboard routes take.
const OrderId = z.union([z.string(), z.number()]).transform(String);

const OrderResult = z.union([
  z.object({ id: OrderId, state: z.string().optional() }),
  z.object({ errorCode: z.string(), message: z.string() }),
]);

type OrderResult = z.output<typeof OrderResult>;

// The shop-api envelope wraps every mutation's union in its field name, and
// `shopApi` parses the whole envelope.
const AddedItem = z.object({ addItemToOrder: OrderResult });
const CustomerSet = z.object({ setCustomerForOrder: OrderResult });
const AddressSet = z.object({ setOrderShippingAddress: OrderResult });
const MethodSet = z.object({ setOrderShippingMethod: OrderResult });
const TermsSet = z.object({ setOrderCustomFields: OrderResult });
const PlacedOrder = z.object({ transitionOrderToState: OrderResult });

const DEPOSIT_TOTAL_MIN = 6000;

const ShippingMethodQuote = z.object({
  id: OrderId,
  customFields: z.object({ deposit: z.number().nullish() }).nullish(),
});

const ShippingQuotes = z.object({
  eligibleShippingMethods: z.array(ShippingMethodQuote),
});

const NativeVariant = z.object({
  product: z
    .object({ variants: z.array(z.object({ id: z.string(), priceWithTax: z.number() })) })
    .nullable(),
});

const RecordedDeposit = z.object({
  recordDepositPayment: z.object({
    id: OrderId,
    state: z.string(),
    totalWithTax: z.number(),
  }),
});

const ADD_ITEM = `mutation AddItemE2E($variantId: ID!, $quantity: Int!) {
  addItemToOrder(productVariantId: $variantId, quantity: $quantity) {
    ... on Order { id state }
    ... on ErrorResult { errorCode message }
  }
}`;

const SET_CUSTOMER = `mutation SetCustomerE2E($input: CreateCustomerInput!) {
  setCustomerForOrder(input: $input) {
    ... on Order { id }
    ... on ErrorResult { errorCode message }
  }
}`;

const SET_ADDRESS = `mutation SetAddressE2E($input: CreateAddressInput!) {
  setOrderShippingAddress(input: $input) {
    ... on Order { id }
    ... on ErrorResult { errorCode message }
  }
}`;

const SHIPPING_QUOTES = `query ShippingQuotesE2E {
  eligibleShippingMethods {
    id
    customFields { deposit }
  }
}`;

const SET_SHIPPING_METHOD = `mutation SetShippingMethodE2E($id: [ID!]!) {
  setOrderShippingMethod(shippingMethodId: $id) {
    ... on Order { id }
    ... on ErrorResult { errorCode message }
  }
}`;

const SET_TERMS = `mutation SetTermsE2E {
  setOrderCustomFields(input: { customFields: { termsAccepted: true } }) {
    ... on Order { id }
    ... on ErrorResult { errorCode message }
  }
}`;

const PLACE_ORDER = `mutation PlaceOrderE2E {
  transitionOrderToState(state: "ArrangingPayment") {
    ... on Order { id state }
    ... on ErrorResult { errorCode message }
  }
}`;

const RECORD_DEPOSIT = `mutation RecordDepositE2E($orderId: ID!) {
  recordDepositPayment(orderId: $orderId) {
    id state totalWithTax
  }
}`;

const NATIVE_VARIANT_ID = `query DepositVariantE2E($id: ID!) {
  product(id: $id) {
    variants { id priceWithTax }
  }
}`;

const UpdatedVariants = z.object({
  updateProductVariants: z.array(z.object({ id: z.string() })),
});

const SET_STOCK = `mutation SetStockE2E($input: UpdateProductVariantInput!) {
  updateProductVariants(input: [$input]) { id }
}`;

const CANCEL_ORDER = `mutation CancelOrderE2E($orderId: ID!) {
  cancelOrder(input: { orderId: $orderId }) {
    ... on Order { state }
    ... on ErrorResult { errorCode message }
  }
}`;

const ORDER_STATE = `query OrderStateE2E($id: ID!) {
  order(id: $id) { state totalWithTax payments { state refunds { id } } }
}`;

const OrderState = z.object({
  order: z.object({
    state: z.string(),
    totalWithTax: z.number(),
    payments: z.array(
      z.object({ state: z.string(), refunds: z.array(z.object({ id: z.string() })) })
    ),
  }),
});

const CancelledOrder = z.object({ cancelOrder: z.object({ state: z.literal("Cancelled") }) });

/** Throws when the shop API returned an error variant; resolves the Order. */
function orderOf(step: string, result: OrderResult): { id: string; state?: string | undefined } {
  if ("errorCode" in result) {
    throw new Error(`A(z) ${step} lépés nem sikerült: ${result.errorCode} — ${result.message}`);
  }

  return result;
}

/** Places a COD deposit order through the shop API as the checkout does
 * (the readiness gate needs contact, delivery, address and the accepted
 * terms) and returns its id, resting in `ArrangingPayment`. */
async function placeCodDepositOrder(
  guest: APIRequestContext,
  variantId: string,
  quantity = 1
): Promise<string> {
  orderOf(
    "add-to-order",
    (await shopApi(guest, ADD_ITEM, { variantId, quantity }, AddedItem)).addItemToOrder
  );

  orderOf(
    "setCustomer",
    (
      await shopApi(
        guest,
        SET_CUSTOMER,
        {
          input: {
            emailAddress: `e2e-deposit-${run}@babasarok.local`,
            firstName: "E2E",
            lastName: "Előleg",
          },
        },
        CustomerSet
      )
    ).setCustomerForOrder
  );

  orderOf(
    "setShippingAddress",
    (
      await shopApi(
        guest,
        SET_ADDRESS,
        {
          input: {
            streetLine1: "Fő u.",
            streetLine2: "1.",
            postalCode: "3993",
            city: "Telkibánya",
            countryCode: "HU",
          },
        },
        AddressSet
      )
    ).setOrderShippingAddress
  );

  const quotes = (await shopApi(guest, SHIPPING_QUOTES, {}, ShippingQuotes))
    .eligibleShippingMethods;
  const codMethod = quotes.find((method) => (method.customFields?.deposit ?? 0) > 0);

  if (codMethod === undefined) {
    throw new Error("A seeded szállítási módok között nincs előleget szedő (COD) változat.");
  }

  orderOf(
    "setShippingMethod",
    (await shopApi(guest, SET_SHIPPING_METHOD, { id: [codMethod.id] }, MethodSet))
      .setOrderShippingMethod
  );

  orderOf(
    "setOrderCustomFields",
    (await shopApi(guest, SET_TERMS, {}, TermsSet)).setOrderCustomFields
  );

  const placed = orderOf(
    "place-order",
    (await shopApi(guest, PLACE_ORDER, {}, PlacedOrder)).transitionOrderToState
  );

  if (placed.state !== "ArrangingPayment") {
    throw new Error(`A leadott rendelés állapota ${placed.state} — ArrangingPayment lett volna.`);
  }

  return placed.id;
}

/** A manual product's variant with stock, for the shop API's add-to-order. */
async function stockedVariant(page: Page, suffix: string): Promise<string> {
  const productId = await createManualProduct(
    page,
    `e2e-deposit-${suffix}-${run}`,
    `E2E Előleg ${suffix} ${run}`
  );
  const { product } = await adminApi(page, NATIVE_VARIANT_ID, { id: productId }, NativeVariant);

  if (product === null || product.variants.length === 0) {
    throw new Error("A manuális terméket nem sikerült változattal ellátni.");
  }

  // The fixture variant is created without stock: the shop API refuses the
  // add-to-order with INSUFFICIENT_STOCK_ERROR otherwise.
  const variantId = product.variants[0].id;
  await adminApi(page, SET_STOCK, { input: { id: variantId, stockOnHand: 5 } }, UpdatedVariants);

  return variantId;
}

test("a DepositPaid deposit order offers fulfillment despite the outstanding remainder", async ({
  page,
  playwright,
}) => {
  await login(page, "/orders");

  const variantId = await stockedVariant(page, "fulfillment");

  // The buyer is a guest session of its own: the browser session is the
  // logged-in administrator, and the shop API refuses setCustomerForOrder
  // for a logged-in session (the isolated context's cookie jar stays empty).
  const guest = await playwright.request.newContext();

  try {
    const orderId = await placeCodDepositOrder(guest, variantId);

    // The deposit is clamped to the total (a cheaper order would be fully
    // prepaid by it): the fixture must stay partially paid, otherwise this
    // spec would pass even without the gate patch.
    const recorded = await adminApi(page, RECORD_DEPOSIT, { orderId }, RecordedDeposit);

    expect(recorded.recordDepositPayment.state).toBe("DepositPaid");
    expect(recorded.recordDepositPayment.totalWithTax).toBeGreaterThan(DEPOSIT_TOTAL_MIN);

    await page.goto(`/dashboard/orders/${orderId}`);

    await expect(page.getByRole("button", { name: "Fulfill order" })).toBeVisible();

    // The owner's deposit-branch blocks (ADR 0021 §4, §7) sit on this page.
    await expect(page.getByText("Munkafolyamat", { exact: true })).toBeVisible();
    await expect(page.getByText("Visszatérítés", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Gyártás elindítva" }).click();

    await expect(page.getByText(/^Gyártás elindítva: /)).toBeVisible();
    await expect(page.getByRole("button", { name: "Gyártás elindítva" })).toHaveCount(0);
  } finally {
    await guest.dispose();
  }

  // A cancelled order is never produced: its fulfillment-start action is disabled.
  const cancelledBuyer = await playwright.request.newContext();

  try {
    const cancelledId = await placeCodDepositOrder(cancelledBuyer, variantId);

    await adminApi(page, CANCEL_ORDER, { orderId: cancelledId }, CancelledOrder);
    await page.goto(`/dashboard/orders/${cancelledId}`);

    await expect(page.getByText("A rendelés törölve van", { exact: false })).toBeVisible();
    await expect(page.getByRole("button", { name: "Gyártás elindítva" })).toBeDisabled();
  } finally {
    await cancelledBuyer.dispose();
  }
});

test("the ⋯ menu cancels a DepositPaid order and leaves its deposit for the refund dialog", async ({
  page,
  playwright,
}) => {
  await login(page, "/orders");

  const variantId = await stockedVariant(page, "cancel");
  const guest = await playwright.request.newContext();

  try {
    const orderId = await placeCodDepositOrder(guest, variantId);

    await adminApi(page, RECORD_DEPOSIT, { orderId }, RecordedDeposit);
    await page.goto(`/dashboard/orders/${orderId}`);

    await page.getByTestId("action-bar-dropdown-trigger").click();
    await page.getByRole("menuitem", { name: "Rendelés törlése" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Rendelés törlése" }).click();

    await expect
      .poll(async () => (await adminApi(page, ORDER_STATE, { id: orderId }, OrderState)).order)
      .toMatchObject({ state: "Cancelled", payments: [{ state: "Settled", refunds: [] }] });
  } finally {
    await guest.dispose();
  }
});

test("the ⋯ menu opens the refund dialog on a phone", async ({ page, playwright }) => {
  await login(page, "/orders");

  const variantId = await stockedVariant(page, "refund");
  const guest = await playwright.request.newContext();

  try {
    const orderId = await placeCodDepositOrder(guest, variantId);

    await adminApi(page, RECORD_DEPOSIT, { orderId }, RecordedDeposit);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/dashboard/orders/${orderId}`);
    await page.getByTestId("action-bar-dropdown-trigger").click();
    await page.getByRole("menuitem", { name: "Refund & Cancel" }).click();

    const dialog = page.getByRole("dialog");

    await expect(dialog.getByText("Refund and cancel order")).toBeVisible();
    await expect(dialog.getByTestId("refund-quantity").first()).toBeVisible();
  } finally {
    await guest.dispose();
  }
});

test("a DepositPaid order's decrease within the unpaid remainder needs no refund", async ({
  page,
  playwright,
}) => {
  await login(page, "/orders");

  const variantId = await stockedVariant(page, "modify");
  const guest = await playwright.request.newContext();

  try {
    // 2 × 15 400 Ft + COD shipping; one unit fewer still exceeds the 6 000 Ft deposit.
    const orderId = await placeCodDepositOrder(guest, variantId, 2);

    await adminApi(page, RECORD_DEPOSIT, { orderId }, RecordedDeposit);

    const before = (await adminApi(page, ORDER_STATE, { id: orderId }, OrderState)).order;

    await page.goto(`/dashboard/orders/${orderId}`);
    await page.getByTestId("action-bar-dropdown-trigger").click();
    await page.getByRole("menuitem", { name: "Modify" }).click();

    const quantity = page.getByTestId("order-line-quantity");

    await quantity.fill("1");
    await quantity.press("Enter");
    await page.getByRole("button", { name: "Preview changes" }).click();

    const preview = page.getByRole("dialog");

    await expect(preview.getByText("No payment or refund required")).toBeVisible();
    await expect(preview.getByText("Refund required", { exact: true })).toHaveCount(0);
    await preview.getByRole("button", { name: "Confirm" }).click();

    await expect
      .poll(async () => (await adminApi(page, ORDER_STATE, { id: orderId }, OrderState)).order)
      .toMatchObject({
        state: "DepositPaid",
        totalWithTax: before.totalWithTax - 15_400,
        payments: [{ state: "Settled", refunds: [] }],
      });
  } finally {
    await guest.dispose();
  }
});
