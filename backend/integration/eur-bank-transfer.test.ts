/**
 * Seam: the pending-order switch's currency rule against Vendure's
 * per-channel orders (ADR 0022's MVP scope, the order-submission spec). The
 * switch to bank transfer — session-authorized or through the emailed link's
 * token — is refused for a EUR order, because bank transfer settles HUF
 * orders only (the EUR storefront is Barion prepay), while a HUF order still
 * switches with the EUR storefront provisioned beside it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { paymentLinkToken } from "../src/plugins/barion/payment-link";
import { run, startServer, type IntegrationServer } from "./harness";
import { startIntent } from "./barion-flow";
import {
  addLine,
  chooseShipping,
  newShopper,
  setCustomer,
  setOrderNotes,
  transitionTo,
  type Order,
  type Shopper,
} from "./shop";

const EUR_CHANNEL_TOKEN = "m14-eur-switch-int-token";

const SWITCH = `mutation($orderCode: String!) { switchPendingOrderToBankTransfer(orderCode: $orderCode) }`;
const LINK_SWITCH = `mutation($orderCode: String!, $token: String) {
  switchPendingOrderToBankTransfer(orderCode: $orderCode, token: $token)
}`;

const SwitchSchema = z.object({ switchPendingOrderToBankTransfer: z.string() });

let server: IntegrationServer;
let eurSku: string;

beforeAll(async () => {
  server = await startServer({ eurChannelToken: EUR_CHANNEL_TOKEN });
  eurSku = await seedEurReadyMade();
});

afterAll(async () => {
  await server.stop();
});

describe("The switch to bank transfer's currency rule", () => {
  it("refuses a EUR order through the placing session", async () => {
    const { shopper, order } = await placedEurOrder();

    await startIntent(shopper, order.code);

    const refused = await run(shopper.client, SWITCH, { orderCode: order.code }, z.unknown()).catch(
      (e: unknown) => e
    );

    expect(refused).toBeInstanceOf(Error);
    expect((refused as Error).message).toContain("Bank transfer settles HUF orders only");

    // The refusal leaves the Barion track open: the gateway payment is still
    // the order's way to settle.
    const status = await run(
      shopper.client,
      `query($code: String!) { barionPaymentStatus(orderCode: $code) { status currencyCode } }`,
      { code: order.code },
      z.object({
        barionPaymentStatus: z.object({ status: z.string(), currencyCode: z.string().nullable() }),
      })
    );

    expect(status.barionPaymentStatus).toEqual({ status: "Processing", currencyCode: "EUR" });
  });

  it("refuses a EUR order through the emailed link's token", async () => {
    const { order } = await placedEurOrder();
    const device = newShopper(server);

    const refused = await run(
      device.client,
      LINK_SWITCH,
      { orderCode: order.code, token: linkToken(order.code) },
      z.unknown()
    ).catch((e: unknown) => e);

    expect(refused).toBeInstanceOf(Error);
    expect((refused as Error).message).toContain("Bank transfer settles HUF orders only");
  });

  it("still switches a HUF order with the EUR storefront provisioned", async () => {
    const { shopper, order } = await placedHufOrder();

    await startIntent(shopper, order.code);

    const switched = await run(shopper.client, SWITCH, { orderCode: order.code }, SwitchSchema);

    expect(switched.switchPendingOrderToBankTransfer).toBe(order.code);

    const status = await run(
      shopper.client,
      `query($code: String!) { barionPaymentStatus(orderCode: $code) { status currencyCode } }`,
      { code: order.code },
      z.object({
        barionPaymentStatus: z.object({ status: z.string(), currencyCode: z.string().nullable() }),
      })
    );

    expect(status.barionPaymentStatus.status).toBe("Switched");
  });
});

describe("The bank-transfer payment choice at placement", () => {
  it("refuses a EUR order before placement when the API choice is bank transfer", async () => {
    const shopper = await eurOrderShopper("bank-transfer");
    const result = await transitionTo(shopper, "ArrangingPayment");

    expect(result).toEqual({
      refusal: "Bank transfer settles HUF orders only — the EUR storefront pays by Barion.",
    });
  });

  it("still places a HUF order whose payment choice is bank transfer", async () => {
    const shopper = await hufOrderShopper("bank-transfer");
    const result = await transitionTo(shopper, "ArrangingPayment");

    expect(result).toMatchObject({ order: { state: "ArrangingPayment" } });
  });
});

async function placedEurOrder(): Promise<{ shopper: Shopper; order: Order }> {
  return placed(await eurOrderShopper());
}

async function eurOrderShopper(paymentChoice?: "barion" | "bank-transfer"): Promise<Shopper> {
  const shopper = newShopper(server);

  shopper.client.setChannelToken(EUR_CHANNEL_TOKEN);
  await addLine(shopper, { sku: eurSku, quantity: 1 });
  await setCustomer(shopper);
  await setSkAddress(shopper);
  await chooseShipping(shopper, "gls-sk-home");
  await setOrderNotes(shopper, {
    message: "",
    termsAccepted: true,
    ...(paymentChoice === undefined ? {} : { paymentChoice }),
  });

  return shopper;
}

async function placedHufOrder(): Promise<{ shopper: Shopper; order: Order }> {
  return placed(await hufOrderShopper());
}

async function hufOrderShopper(paymentChoice?: "barion" | "bank-transfer"): Promise<Shopper> {
  const shopper = newShopper(server);

  await addLine(shopper, { sku: eurSku, quantity: 1 });
  await setCustomer(shopper);
  await chooseShipping(shopper, "szemelyes");
  await setOrderNotes(shopper, {
    message: "",
    termsAccepted: true,
    ...(paymentChoice === undefined ? {} : { paymentChoice }),
  });

  return shopper;
}

async function placed(shopper: Shopper): Promise<{ shopper: Shopper; order: Order }> {
  const result = await transitionTo(shopper, "ArrangingPayment");

  if (!("order" in result)) {
    throw new Error(JSON.stringify(result.refusal));
  }

  return { shopper, order: result.order };
}

/** One ready-made variant, added to the EUR storefront through the dialog's
 * mutation at 1 999 (€19.99) — the product the EUR and HU orders buy. */
async function seedEurReadyMade(): Promise<string> {
  const sku = "m14-atutalas-a";

  await createReadyMadeProduct("M14 átutalás", "m14-atutalas", [{ sku, price: 15_000 }]);

  await run(
    server.admin,
    `mutation($input: AddProductToStorefrontInput!) {
      addProductToStorefront(input: $input) { productAssigned }
    }`,
    {
      input: {
        productId: await productIdOf("M14 átutalás"),
        storefrontCode: "eur",
        prices: [{ variantId: await variantIdOf(sku), price: 1999 }],
      },
    },
    z.unknown()
  );

  return sku;
}

async function createReadyMadeProduct(
  name: string,
  slug: string,
  variants: Array<{ sku: string; price: number }>
): Promise<void> {
  const product = await run(
    server.admin,
    `mutation($input: CreateProductInput!) { createProduct(input: $input) { id } }`,
    { input: { translations: [{ languageCode: "hu", name, slug, description: "" }] } },
    z.object({ createProduct: z.object({ id: z.string() }) })
  );

  const group = await run(
    server.admin,
    `mutation($input: CreateProductOptionGroupInput!) {
      createProductOptionGroup(input: $input) { id options { id } }
    }`,
    {
      input: {
        code: `${slug}-meret`,
        translations: [{ languageCode: "hu", name: "Méret" }],
        options: [{ code: `${slug}-o1`, translations: [{ languageCode: "hu", name: "egy" }] }],
      },
    },
    z.object({
      createProductOptionGroup: z.object({
        id: z.string(),
        options: z.array(z.object({ id: z.string() })).min(1),
      }),
    })
  );

  await run(
    server.admin,
    `mutation($productId: ID!, $optionGroupId: ID!) {
      addOptionGroupToProduct(productId: $productId, optionGroupId: $optionGroupId) { id }
    }`,
    { productId: product.createProduct.id, optionGroupId: group.createProductOptionGroup.id },
    z.unknown()
  );

  await run(
    server.admin,
    `mutation($input: [CreateProductVariantInput!]!) { createProductVariants(input: $input) { id } }`,
    {
      input: variants.map((variant, at) => ({
        productId: product.createProduct.id,
        translations: [{ languageCode: "hu", name: variant.sku }],
        sku: variant.sku,
        price: variant.price,
        stockOnHand: 10,
        optionIds: [group.createProductOptionGroup.options[at]?.id],
      })),
    },
    z.unknown()
  );
}

async function productIdOf(name: string): Promise<string> {
  const { products } = await run(
    server.admin,
    `query($name: String!) {
      products(options: { filter: { name: { eq: $name } } }) { items { id } }
    }`,
    { name },
    z.object({ products: z.object({ items: z.array(z.object({ id: z.string() })).min(1) }) })
  );

  const id = products.items.at(0)?.id;

  if (id === undefined) {
    throw new Error(`No product named ${name}.`);
  }

  return id;
}

async function variantIdOf(sku: string): Promise<string> {
  const { productVariants } = await run(
    server.admin,
    `query($sku: String!) {
      productVariants(options: { filter: { sku: { eq: $sku } } }) { items { id } }
    }`,
    { sku },
    z.object({
      productVariants: z.object({ items: z.array(z.object({ id: z.string() })).min(1) }),
    })
  );

  const id = productVariants.items.at(0)?.id;

  if (id === undefined) {
    throw new Error(`No variant with sku ${sku}.`);
  }

  return id;
}

async function setSkAddress(shopper: Shopper): Promise<void> {
  await run(
    shopper.client,
    `mutation($input: CreateAddressInput!) { setOrderShippingAddress(input: $input) { ... on Order { code } } }`,
    {
      input: {
        streetLine1: "Hlavná",
        streetLine2: "1",
        postalCode: "81101",
        city: "Bratislava",
        countryCode: "SK",
      },
    },
    z.unknown()
  );
}

function linkToken(orderCode: string): string {
  const secret = process.env.TOKEN_SECRET;

  if (secret === undefined) {
    throw new Error("the integration env must carry TOKEN_SECRET");
  }

  return paymentLinkToken(secret, orderCode);
}
