/**
 * The EUR storefront's fixtures: a ready-made product assigned to the `eur`
 * storefront at its EUR price, and the Slovak-buyer order flow through the
 * EUR channel (Barion only — bank transfer settles HUF orders only). The
 * channel itself is provisioned by ChannelSetupPlugin when the server boots
 * with a token (startServer({ eurChannelToken })).
 */
import { z } from "zod";
import { run, type IntegrationServer } from "./harness";
import { addReadyMadeToStorefront } from "./storefront-membership";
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

export async function seedEurReadyMade(
  server: IntegrationServer,
  options: { name: string; slug: string; sku: string; hufPrice: number; eurPrice: number }
): Promise<string> {
  await createReadyMadeProduct(server, options.name, options.slug, [
    { sku: options.sku, price: options.hufPrice },
  ]);

  const productId = await productIdOf(server, options.name);
  const variantId = await variantIdOf(server, options.sku);

  await addReadyMadeToStorefront(server, productId, "hu", [{ variantId, price: options.hufPrice }]);
  await addReadyMadeToStorefront(server, productId, "eur", [
    { variantId, price: options.eurPrice },
  ]);

  return options.sku;
}

export async function eurShopper(
  server: IntegrationServer,
  channelToken: string,
  sku: string,
  paymentChoice?: "barion" | "bank-transfer"
): Promise<Shopper> {
  const shopper = newShopper(server);

  shopper.client.setChannelToken(channelToken);
  await addLine(shopper, { sku, quantity: 1 });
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

export async function placedEurOrder(
  server: IntegrationServer,
  channelToken: string,
  sku: string,
  paymentChoice?: "barion" | "bank-transfer"
): Promise<{ shopper: Shopper; order: Order }> {
  const shopper = await eurShopper(server, channelToken, sku, paymentChoice);

  const result = await transitionTo(shopper, "ArrangingPayment");

  if (!("order" in result)) {
    throw new Error(JSON.stringify(result.refusal));
  }

  return { shopper, order: result.order };
}

async function setSkAddress(shopper: Shopper): Promise<void> {
  await run(
    shopper.client,
    `mutation($input: CreateAddressInput!) { setOrderShippingAddress(input: $input) { ... on Order { code } } }`,
    {
      input: {
        fullName: "Ján Novák",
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

async function createReadyMadeProduct(
  server: IntegrationServer,
  name: string,
  slug: string,
  variants: Array<{ sku: string; price: number }>
): Promise<void> {
  const product = await run(
    server.supersetAdmin,
    `mutation($input: CreateProductInput!) { createProduct(input: $input) { id } }`,
    { input: { translations: [{ languageCode: "hu", name, slug, description: "" }] } },
    z.object({ createProduct: z.object({ id: z.string() }) })
  );

  const group = await run(
    server.supersetAdmin,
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
    server.supersetAdmin,
    `mutation($productId: ID!, $optionGroupId: ID!) {
      addOptionGroupToProduct(productId: $productId, optionGroupId: $optionGroupId) { id }
    }`,
    { productId: product.createProduct.id, optionGroupId: group.createProductOptionGroup.id },
    z.unknown()
  );

  await run(
    server.supersetAdmin,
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

async function productIdOf(server: IntegrationServer, name: string): Promise<string> {
  const { products } = await run(
    server.supersetAdmin,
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

async function variantIdOf(server: IntegrationServer, sku: string): Promise<string> {
  const { productVariants } = await run(
    server.supersetAdmin,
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
