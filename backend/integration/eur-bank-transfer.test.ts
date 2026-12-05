/**
 * Seam: the bank-transfer availability rule against Vendure's per-channel
 * orders (ADR 0022 decision 10). Which storefronts offer bank transfer is
 * the channel's payment-method assignment; the transfer pipeline's currency
 * capability (HUF only until Számlázz.hu reads cents) rides the method's
 * eligibility checker. The switch to bank transfer — session-authorized or
 * through the emailed link's token — follows the order's own channel, and a
 * mis-assigned method stays ineligible through the checker.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { ChannelService, PaymentMethod, RequestContextService } from "@vendure/core";
import {
  BANK_TRANSFER_CHECKER_CODE,
  BANK_TRANSFER_PAYMENT_METHOD_CODE,
} from "../src/bank-transfer-handler";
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

const ELIGIBLE = `query { eligiblePaymentMethods { code isEligible } }`;
const PENDING_METHODS = `query { barionPendingPaymentMethods { code isEligible } }`;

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

describe("The payment menu's methods (ADR 0022 decision 10)", () => {
  const MethodsSchema = z.object({
    eligiblePaymentMethods: z.array(z.object({ code: z.string(), isEligible: z.boolean() })),
  });

  async function shopperIn(token?: string): Promise<Shopper> {
    const shopper = newShopper(server);

    if (token !== undefined) {
      shopper.client.setChannelToken(token);
    }

    // The shop API's eligiblePaymentMethods resolves the session's active
    // order, so the quoting session holds one.
    await addLine(shopper, { sku: eurSku, quantity: 1 });

    return shopper;
  }

  it("offers the EUR channel's assignment: Barion only", async () => {
    const shopper = await shopperIn(EUR_CHANNEL_TOKEN);
    const result = await run(shopper.client, ELIGIBLE, {}, MethodsSchema);

    expect(result.eligiblePaymentMethods).toEqual([{ code: "barion", isEligible: true }]);
  });

  it("offers the default channel's assignment: both methods", async () => {
    const shopper = await shopperIn();
    const result = await run(shopper.client, ELIGIBLE, {}, MethodsSchema);

    expect(result.eligiblePaymentMethods).toHaveLength(2);
    expect(result.eligiblePaymentMethods).toContainEqual({
      code: "barion",
      isEligible: true,
    });
    expect(result.eligiblePaymentMethods).toContainEqual({
      code: "bank-transfer",
      isEligible: true,
    });

    // The seed attaches the capability checker (bank-transfer-handler), the
    // single source of the currency gate.
    const seeded = await run(
      server.admin,
      `query { paymentMethods { items { code checker { code } } } }`,
      {},
      z.object({
        paymentMethods: z.object({
          items: z.array(
            z.object({
              code: z.string(),
              checker: z.object({ code: z.string() }).nullable(),
            })
          ),
        }),
      })
    );

    expect(
      seeded.paymentMethods.items.find((item) => item.code === "bank-transfer")?.checker?.code
    ).toBe("bank-transfer-ineligible");
  });

  it("offers the pending order's own channel's methods, while the session browses another storefront", async () => {
    const { shopper, order } = await placedHufOrder();
    await startIntent(shopper, order.code);

    // The same session now browses the EUR storefront: the request's channel
    // differs from the placed order's, and the menu follows the order.
    shopper.client.setChannelToken(EUR_CHANNEL_TOKEN);

    const result = await run(
      shopper.client,
      PENDING_METHODS,
      {},
      z.object({
        barionPendingPaymentMethods: z.array(
          z.object({ code: z.string(), isEligible: z.boolean() })
        ),
      })
    );

    expect(result.barionPendingPaymentMethods).toHaveLength(2);
    expect(result.barionPendingPaymentMethods).toContainEqual({
      code: "barion",
      isEligible: true,
    });
    expect(result.barionPendingPaymentMethods).toContainEqual({
      code: "bank-transfer",
      isEligible: true,
    });
  });

  it("drops a disabled method from the menu and refuses the switch", async () => {
    const ids = await run(
      server.admin,
      `query { paymentMethods { items { id code } } }`,
      {},
      z.object({
        paymentMethods: z.object({
          items: z.array(z.object({ id: z.string(), code: z.string() })),
        }),
      })
    );
    const method = ids.paymentMethods.items.find((item) => item.code === "bank-transfer");

    expect(method).toBeDefined();

    if (method === undefined) {
      return;
    }

    const disabled = await run(
      server.admin,
      `mutation($input: UpdatePaymentMethodInput!) { updatePaymentMethod(input: $input) { id enabled } }`,
      { input: { id: method.id, enabled: false } },
      z.object({ updatePaymentMethod: z.object({ enabled: z.boolean() }) })
    );

    expect(disabled.updatePaymentMethod.enabled).toBe(false);

    const menuShopper = await shopperIn();
    const menu = await run(menuShopper.client, ELIGIBLE, {}, MethodsSchema);

    expect(menu.eligiblePaymentMethods).toEqual([{ code: "barion", isEligible: true }]);

    const { shopper, order } = await placedHufOrder();
    await startIntent(shopper, order.code);

    const refused = await run(shopper.client, SWITCH, { orderCode: order.code }, z.unknown()).catch(
      (e: unknown) => e
    );

    expect(refused).toBeInstanceOf(Error);
    expect((refused as Error).message).toContain("Bank transfer settles HUF orders only");

    // Vendure's partial updatePaymentMethod wipes the unloaded checker and
    // handler columns (the dashboard always sends the full operation), so
    // the re-enable restores both explicitly.
    const reenabled = await run(
      server.admin,
      `mutation($input: UpdatePaymentMethodInput!) { updatePaymentMethod(input: $input) { id enabled checker { code } handler { code } } }`,
      {
        input: {
          id: method.id,
          enabled: true,
          checker: { code: BANK_TRANSFER_CHECKER_CODE, arguments: [] },
          handler: { code: BANK_TRANSFER_PAYMENT_METHOD_CODE, arguments: [] },
        },
      },
      z.object({
        updatePaymentMethod: z.object({
          enabled: z.boolean(),
          checker: z.object({ code: z.string() }).nullable(),
        }),
      })
    );

    expect(reenabled.updatePaymentMethod.enabled).toBe(true);
    expect(reenabled.updatePaymentMethod.checker?.code).toBe("bank-transfer-ineligible");
  });

  it("marks bank transfer ineligible on a mis-assigned non-HUF channel, and the switch still refuses", async () => {
    const assigned = await run(
      server.admin,
      `query { paymentMethods { items { id code enabled checker { code } } } channels { items { id code } } }`,
      {},
      z.object({
        paymentMethods: z.object({
          items: z.array(
            z.object({
              id: z.string(),
              code: z.string(),
              enabled: z.boolean(),
              checker: z.object({ code: z.string() }).nullable(),
            })
          ),
        }),
        channels: z.object({ items: z.array(z.object({ id: z.string(), code: z.string() })) }),
      })
    );
    const method = assigned.paymentMethods.items.find((item) => item.code === "bank-transfer");
    const channel = assigned.channels.items.find((item) => item.code === "eur");
    const ctx = await server.app.get(RequestContextService).create({ apiType: "admin" });

    // The seed attaches the capability checker (bank-transfer-handler).
    expect(method?.checker?.code).toBe("bank-transfer-ineligible");
    expect(method).toBeDefined();
    expect(channel).toBeDefined();

    if (method === undefined || channel === undefined) {
      return;
    }

    await server.app
      .get(ChannelService)
      .assignToChannels(ctx, PaymentMethod, method.id, [channel.id]);

    const quotingShopper = await shopperIn(EUR_CHANNEL_TOKEN);
    const quoted = await run(quotingShopper.client, ELIGIBLE, {}, MethodsSchema);
    expect(quoted.eligiblePaymentMethods).toContainEqual({
      code: "bank-transfer",
      isEligible: false,
    });

    const placed = await placedEurOrder();
    await startIntent(placed.shopper, placed.order.code);

    const refused = await run(
      placed.shopper.client,
      SWITCH,
      { orderCode: placed.order.code },
      z.unknown()
    ).catch((e: unknown) => e);

    expect(refused).toBeInstanceOf(Error);
    expect((refused as Error).message).toContain("Bank transfer settles HUF orders only");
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
