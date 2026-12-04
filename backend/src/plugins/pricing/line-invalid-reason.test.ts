import { DEFAULT_CHANNEL_CODE } from "@vendure/common/lib/shared-constants";
import {
  definitionForStorefront,
  ProductDefinitionSchema,
  storeProductDefinition,
} from "../../shared/product-definition/index";
import {
  Channel,
  LanguageCode,
  Order,
  OrderLine,
  ProductVariant,
  RequestContext,
} from "@vendure/core";
import { describe, expect, it } from "vitest";
import { ProductDefinition } from "../product/product.entity";
import { lineInvalidReason, type LineInvalidReasonDeps } from "./line-invalid-reason";

const definition = ProductDefinitionSchema.parse({
  id: "parna",
  basePrice: 9000,
  pricing: { kind: "unit" },
  forbiddenMaterialCombinations: [],
  fields: [],
});

const ctx = new RequestContext({
  apiType: "shop",
  isAuthorized: false,
  authorizedAsOwnerOnly: false,
  channel: new Channel({ code: DEFAULT_CHANNEL_CODE }),
  languageCode: LanguageCode.hu,
});

const lockRequests: boolean[] = [];

function depsFor(
  row: ProductDefinition | null,
  saleable = Number.MAX_SAFE_INTEGER
): LineInvalidReasonDeps {
  return {
    findDefinition: async () => row,
    productName: async () => "Párna",
    lineFacts: () => ({
      generatedDefinition: async () =>
        row === null ? undefined : definitionForStorefront(row.definition, "hu"),
      productName: async () => "Párna",
      materialColors: async () => new Map(),
      knownThreadColors: async () => new Set(),
    }),
    saleableStock: async (_ctx, _variant, lock) => {
      lockRequests.push(lock);

      return saleable;
    },
  };
}

function lineOf(
  variantFields: Partial<ProductVariant>,
  selections: string | null = null,
  orderPlacedAt?: Date
): OrderLine {
  return new OrderLine({
    order: new Order({ orderPlacedAt }),
    productVariant: new ProductVariant({
      id: 7,
      productId: 3,
      enabled: true,
      deletedAt: null,
      listPrice: 9000,
      options: [],
      ...variantFields,
    }),
    customFields: { selections },
  });
}

const row = new ProductDefinition({
  definition: storeProductDefinition(definition),
  productId: "parna",
});

describe("lineInvalidReason", () => {
  it("is undefined for a line the definition still prices", async () => {
    expect(await lineInvalidReason(depsFor(row), ctx, lineOf({}))).toBeUndefined();
  });

  it("is undefined for a product without a definition", async () => {
    expect(await lineInvalidReason(depsFor(null), ctx, lineOf({}))).toBeUndefined();
  });

  it("reports a disabled variant", async () => {
    const reason = await lineInvalidReason(depsFor(row), ctx, lineOf({ enabled: false }));

    expect(reason).toEqual({ code: "VARIANT_UNAVAILABLE", productName: "Párna" });
  });

  it("reports a deleted variant", async () => {
    const reason = await lineInvalidReason(depsFor(row), ctx, lineOf({ deletedAt: new Date() }));

    expect(reason?.code).toBe("VARIANT_UNAVAILABLE");
  });

  it("reports a line whose quantity exceeds the saleable stock", async () => {
    lockRequests.length = 0;
    const line = lineOf({});

    line.quantity = 1;

    const reason = await lineInvalidReason(depsFor(null, 0), ctx, line, { lockStock: true });

    expect(reason).toEqual({ code: "OUT_OF_STOCK", productName: "Párna" });
    expect(lockRequests).toEqual([true]);
  });

  it("does not count a placed order's own allocated units against the free stock", async () => {
    lockRequests.length = 0;
    const line = lineOf({}, null, new Date());

    line.quantity = 1;

    expect(await lineInvalidReason(depsFor(null, 0), ctx, line)).toBeUndefined();
    expect(lockRequests).toEqual([]);
  });

  it("does not lock the stock rows for the read-only check", async () => {
    lockRequests.length = 0;

    await lineInvalidReason(depsFor(null, 0), ctx, lineOf({}));

    expect(lockRequests).toEqual([false]);
  });

  it("reports selections the definition no longer offers", async () => {
    const reason = await lineInvalidReason(
      depsFor(row),
      ctx,
      lineOf({}, JSON.stringify({ gone: { kind: "option", value: "x" } }))
    );

    expect(reason).toMatchObject({ code: "UNKNOWN_FIELD", fieldId: "gone" });
  });
});
