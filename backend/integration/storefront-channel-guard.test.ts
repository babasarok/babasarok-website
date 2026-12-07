/**
 * Seam: the admin GraphQL resolver must run the global interceptor before
 * Vendure's product services can assign products or create them in a channel:
 * products are created in the default channel and reach any other channel
 * only through the storefront card (ADR 0025).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { run, startServer, type IntegrationServer } from "./harness";

const CreatedChannelSchema = z.discriminatedUnion("__typename", [
  z.object({ __typename: z.literal("Channel"), id: z.string(), token: z.string() }),
  z.object({ __typename: z.literal("LanguageNotAvailableError"), message: z.string() }),
]);

let server: IntegrationServer;
let huChannelToken: string;
let huChannelId: string;
let storefrontChannelId: string;
let storefrontChannelToken: string;
let productId: string;
let productVariantId: string;

beforeAll(async () => {
  server = await startServer();

  const { activeChannel } = await run(
    server.admin,
    `query {
      activeChannel {
        id
        token
        defaultTaxZone { id }
        defaultShippingZone { id }
      }
    }`,
    {},
    z.object({
      activeChannel: z.object({
        id: z.string(),
        token: z.string(),
        defaultTaxZone: z.object({ id: z.string() }),
        defaultShippingZone: z.object({ id: z.string() }),
      }),
    })
  );
  huChannelToken = activeChannel.token;
  huChannelId = activeChannel.id;
  const { createChannel } = await run(
    server.admin,
    `mutation($input: CreateChannelInput!) {
      createChannel(input: $input) {
        __typename
        ... on Channel { id token }
        ... on LanguageNotAvailableError { message }
      }
    }`,
    {
      input: {
        code: "storefront-guard-int",
        token: "storefront-guard-int-token",
        defaultLanguageCode: "hu",
        pricesIncludeTax: true,
        defaultCurrencyCode: "HUF",
        availableCurrencyCodes: ["HUF"],
        defaultTaxZoneId: activeChannel.defaultTaxZone.id,
        defaultShippingZoneId: activeChannel.defaultShippingZone.id,
      },
    },
    z.object({ createChannel: CreatedChannelSchema })
  );

  if (createChannel.__typename !== "Channel") {
    throw new Error(createChannel.message);
  }

  storefrontChannelId = createChannel.id;
  storefrontChannelToken = createChannel.token;

  const product = await run(
    server.supersetAdmin,
    `mutation($input: CreateProductInput!) {
      createProduct(input: $input) { id }
    }`,
    {
      input: {
        translations: [
          {
            languageCode: "hu",
            name: "Storefront guard test",
            slug: "storefront-guard-test",
            description: "",
          },
        ],
      },
    },
    z.object({ createProduct: z.object({ id: z.string() }) })
  );

  productId = product.createProduct.id;

  const variant = await run(
    server.supersetAdmin,
    `mutation($input: [CreateProductVariantInput!]!) {
      createProductVariants(input: $input) { id }
    }`,
    {
      input: [
        {
          productId,
          translations: [{ languageCode: "hu", name: "Storefront guard test" }],
          sku: "storefront-guard-test",
          price: 15_000,
        },
      ],
    },
    z.object({ createProductVariants: z.tuple([z.object({ id: z.string() })]) })
  );

  productVariantId = variant.createProductVariants[0].id;
});

afterAll(async () => {
  await server.stop();
});

describe("the storefront channel guard at the admin API boundary", () => {
  it("refuses both stock product assignment mutations to another channel", async () => {
    await expect(
      run(
        server.admin,
        `mutation($input: AssignProductsToChannelInput!) {
          assignProductsToChannel(input: $input) { id }
        }`,
        { input: { productIds: [productId], channelId: storefrontChannelId } },
        z.unknown()
      )
    ).rejects.toThrow("A csatornához rendelés");

    await expect(
      run(
        server.admin,
        `mutation($input: AssignProductVariantsToChannelInput!) {
          assignProductVariantsToChannel(input: $input) { id }
        }`,
        { input: { productVariantIds: [productVariantId], channelId: storefrontChannelId } },
        z.unknown()
      )
    ).rejects.toThrow("A csatornához rendelés");

    await expect(
      run(
        server.supersetAdmin,
        `mutation($input: AssignProductsToChannelInput!) {
          assignProductsToChannel(input: $input) { id }
        }`,
        { input: { productIds: [productId], channelId: huChannelId } },
        z.unknown()
      )
    ).rejects.toThrow("„Áruházak” kártyán");
  });

  it("refuses product, configurator product and variant creation and product duplication in the hu channel", async () => {
    await expect(
      run(
        server.admin,
        `mutation($input: CreateProductInput!) {
          createProduct(input: $input) { id }
        }`,
        {
          input: {
            translations: [
              {
                languageCode: "hu",
                name: "Blocked hu product",
                slug: "blocked-hu-product",
                description: "",
              },
            ],
          },
        },
        z.unknown()
      )
    ).rejects.toThrow("az alapértelmezett csatornában hozz létre");

    await expect(
      run(
        server.admin,
        `mutation($definition: JSON!, $name: String!) {
          createProductDefinition(definition: $definition, name: $name) { productId }
        }`,
        {
          definition: {
            id: "blocked-hu-definition",
            basePrice: { hu: 1000 },
            pricing: { kind: "unit" },
            fields: [],
            forbiddenMaterialCombinations: [],
          },
          name: "Blocked hu definition",
        },
        z.unknown()
      )
    ).rejects.toThrow("az alapértelmezett csatornában hozz létre");

    await expect(
      run(
        server.admin,
        `mutation($input: DuplicateEntityInput!) {
          duplicateEntity(input: $input) {
            __typename
            ... on DuplicateEntitySuccess { newEntityId }
          }
        }`,
        {
          input: {
            entityName: "Product",
            entityId: productId,
            duplicatorInput: { code: "product-duplicator", arguments: [] },
          },
        },
        z.unknown()
      )
    ).rejects.toThrow("az alapértelmezett csatornában hozz létre");
  });

  it("duplicates a product in the default channel, into no storefront", async () => {
    const { duplicateEntity } = await run(
      server.supersetAdmin,
      `mutation($input: DuplicateEntityInput!) {
        duplicateEntity(input: $input) {
          __typename
          ... on DuplicateEntitySuccess { newEntityId }
        }
      }`,
      {
        input: {
          entityName: "Product",
          entityId: productId,
          duplicatorInput: {
            code: "product-duplicator",
            arguments: [{ name: "includeVariants", value: "true" }],
          },
        },
      },
      z.object({
        duplicateEntity: z.object({
          __typename: z.literal("DuplicateEntitySuccess"),
          newEntityId: z.string(),
        }),
      })
    );

    const { product } = await run(
      server.admin,
      `query($id: ID!) { product(id: $id) { id } }`,
      { id: duplicateEntity.newEntityId },
      z.object({ product: z.null() })
    );

    expect(product).toBeNull();
  });

  it("refuses product and variant creation in a storefront context", async () => {
    server.admin.setChannelToken(storefrontChannelToken);

    try {
      await expect(
        run(
          server.admin,
          `mutation($input: CreateProductInput!) {
            createProduct(input: $input) { id }
          }`,
          {
            input: {
              translations: [
                {
                  languageCode: "hu",
                  name: "Blocked storefront product",
                  slug: "blocked-storefront-product",
                  description: "",
                },
              ],
            },
          },
          z.unknown()
        )
      ).rejects.toThrow("az alapértelmezett csatornában hozz létre");

      await expect(
        run(
          server.admin,
          `mutation($input: [CreateProductVariantInput!]!) {
            createProductVariants(input: $input) { id }
          }`,
          {
            input: [
              {
                productId,
                translations: [{ languageCode: "hu", name: "Blocked storefront variant" }],
                sku: "blocked-storefront-variant",
                price: 15_000,
              },
            ],
          },
          z.unknown()
        )
      ).rejects.toThrow("az alapértelmezett csatornában hozz létre");
    } finally {
      server.admin.setChannelToken(huChannelToken);
    }
  });
});
