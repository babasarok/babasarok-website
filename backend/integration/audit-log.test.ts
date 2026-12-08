/**
 * Seam: the catalog write path vs. the audit log (ADR 0027). An admin
 * mutation must leave exactly one attributable row per action — including the
 * label-only material edit the stock events miss, and the sync job whose
 * worker context carries no user (its actor rides the job data, captured at
 * enqueue time).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { materialField, seedCatalog, type Catalog } from "./fixtures";
import { run, startServer, type IntegrationServer } from "./harness";
import { formatMoney } from "../src/shared/currency";

const AUDIT_MATRIX = {
  id: "int-audit",
  basePrice: 1000,
  pricing: { kind: "unit" },
  forbiddenMaterialCombinations: [],
  fields: [materialField("anyag", "Anyag")],
} as const;

const CreatedSchema = z.object({
  createProductDefinition: z.object({ productId: z.string() }),
});

const SyncStateSchema = z.object({
  productDefinition: z.object({ syncState: z.string(), syncError: z.string().nullable() }),
});

const AuditEntrySchema = z.object({
  id: z.string(),
  action: z.string(),
  source: z.string(),
  entityType: z.string(),
  entityKey: z.string(),
  actorIdentifier: z.string().nullable(),
  summary: z.string().nullable(),
  details: z
    .array(z.object({ field: z.string(), from: z.string().nullable(), to: z.string().nullable() }))
    .nullable(),
});

const AuditSchema = z.object({
  auditLogEntries: z.object({
    totalItems: z.number(),
    items: z.array(AuditEntrySchema),
  }),
});

const MaterialsSchema = z.object({
  materials: z.array(
    z.object({
      id: z.string(),
      slug: z.string(),
      translations: z.array(
        z.object({ languageCode: z.string(), label: z.string(), subtitle: z.string() })
      ),
      colors: z.array(
        z.object({
          id: z.string(),
          hex: z.string().nullable(),
          translations: z.array(z.object({ languageCode: z.string(), label: z.string() })),
        })
      ),
    })
  ),
});

const UpdatedMaterialSchema = z.object({ updateMaterial: z.object({ slug: z.string() }) });

const PromotionsSchema = z.object({
  promotions: z.object({
    items: z.array(
      z.object({
        id: z.string(),
        translations: z.array(z.object({ languageCode: z.string(), name: z.string() })),
      })
    ),
  }),
});

const UpdatedPromotionSchema = z.object({
  updatePromotion: z.object({
    id: z.string(),
    translations: z.array(z.object({ languageCode: z.string(), name: z.string() })),
  }),
});

const CreatedPromotionSchema = z.object({ createPromotion: z.object({ id: z.string() }) });

let server: IntegrationServer;
let catalog: Catalog;
let productId: string;

async function waitForSync(): Promise<void> {
  for (let attempt = 0; attempt < 240; attempt += 1) {
    const { productDefinition } = await run(
      server.admin,
      `query($productId: String!) { productDefinition(productId: $productId) { syncState syncError } }`,
      { productId },
      SyncStateSchema
    );

    if (productDefinition.syncState === "failed") {
      throw new Error(`sync failed: ${productDefinition.syncError}`);
    }

    if (productDefinition.syncState === "synced") {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error("the definition did not sync in time.");
}

async function auditEntries(
  entityType: string | null
): Promise<{ totalItems: number; items: Array<z.output<typeof AuditEntrySchema>> }> {
  const { auditLogEntries } = await run(
    server.admin,
    `query($options: AuditLogListOptions) {
      auditLogEntries(options: $options) {
        totalItems
        items {
          id action source entityType entityKey actorIdentifier summary
          details { field from to }
        }
      }
    }`,
    { options: { take: 100, entityType } },
    AuditSchema
  );

  return auditLogEntries;
}

/** The audit row lands right after the sync state flips; poll for it. */
async function waitForAuditRow(
  entityType: string,
  action: string,
  entityKey?: string
): Promise<z.output<typeof AuditEntrySchema>> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const { items } = await auditEntries(entityType);
    const row = items.find(
      (entry) =>
        entry.action === action && (entityKey === undefined || entry.entityKey === entityKey)
    );

    if (row !== undefined) {
      return row;
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error(`no ${entityType}/${action} audit row appeared in time.`);
}

beforeAll(async () => {
  server = await startServer();
  catalog = await seedCatalog(server);

  const created = await run(
    server.supersetAdmin,
    `mutation($definition: JSON!, $name: String!) {
      createProductDefinition(definition: $definition, name: $name) { productId }
    }`,
    { definition: AUDIT_MATRIX, name: "Audit mátrix" },
    CreatedSchema
  );
  productId = created.createProductDefinition.productId;
  await waitForSync();
});

afterAll(async () => {
  await server.stop();
});

describe("the audit log over the admin write path", () => {
  it("records a definition create and attributes its sync completion to the same admin", async () => {
    const created = await waitForAuditRow("product-definition", "created");
    const synced = await waitForAuditRow("product-definition", "synced");

    expect(created.entityKey).toBe(productId);
    expect(created.summary).toBe("Audit mátrix");
    expect(created.source).toBe("admin");
    expect(created.actorIdentifier).not.toBeNull();
    expect(synced.source).toBe("sync");
    expect(synced.actorIdentifier).toBe(created.actorIdentifier);
  });

  it("records the label-only material edit the stock events miss", async () => {
    const { materials } = await run(
      server.admin,
      `query { materials { id slug translations { languageCode label subtitle } colors { id hex translations { languageCode label } } } }`,
      {},
      MaterialsSchema
    );
    const material = materials.find((m) => m.slug === "int-pamut");

    if (material === undefined) {
      throw new Error("int-pamut was not seeded.");
    }

    const subtitle = material.translations.find((t) => t.languageCode === "hu")?.subtitle ?? "";
    const changed = subtitle.trim() === "" ? "(módosítva)" : `${subtitle} (módosítva)`;

    // A subtitle-only change touches nothing a product reads, yet the log must see it.
    const input = {
      slug: material.slug,
      translations: material.translations.map((t) => ({
        ...t,
        subtitle: t.languageCode === "hu" ? changed : t.subtitle,
      })),
      colors: material.colors.map((c) => ({
        id: c.id,
        hex: c.hex ?? undefined,
        translations: c.translations.map((t) => ({ ...t })),
      })),
    };

    await run(
      server.admin,
      `mutation($id: ID!, $input: MaterialInput!) { updateMaterial(id: $id, input: $input) { slug } }`,
      { id: material.id, input },
      UpdatedMaterialSchema
    );

    const row = await waitForAuditRow("material", "updated", "int-pamut");

    expect(row.source).toBe("admin");
    expect(row.actorIdentifier).not.toBeNull();
    expect(row.summary).toBe(material.translations.find((t) => t.languageCode === "hu")?.label);
    expect(row.details).toContainEqual({
      field: "Alcím (hu)",
      from: subtitle.trim() === "" ? null : subtitle,
      to: changed,
    });
  });

  it("records what a definition save changed and what its sync applied", async () => {
    const { productDefinition } = await run(
      server.admin,
      `query($productId: String!) { productDefinition(productId: $productId) { nativeProductId } }`,
      { productId },
      z.object({
        productDefinition: z.object({ nativeProductId: z.number().nullable() }),
      })
    );

    if (productDefinition.nativeProductId === null) {
      throw new Error("the definition has no native product.");
    }

    const definition = { ...AUDIT_MATRIX, basePrice: 3000 };

    await run(
      server.admin,
      `mutation($productId: String!, $definition: JSON!) {
        updateProductDefinition(productId: $productId, definition: $definition) { productId }
      }`,
      { productId, definition },
      z.object({ updateProductDefinition: z.object({ productId: z.string() }) })
    );

    const updated = await waitForAuditRow("product-definition", "updated");

    expect(updated.details).toEqual([
      {
        field: "Alapár",
        from: formatMoney(1000, "HUF", "hu-HU"),
        to: formatMoney(3000, "HUF", "hu-HU"),
      },
    ]);

    await waitForSync();

    const synced = await waitForAuditRow("product-definition", "synced");

    expect(synced.summary).toBe("Audit mátrix");
    expect(synced.details).toEqual([
      {
        field: "Ár",
        from: formatMoney(1000, "HUF", "hu-HU"),
        to: formatMoney(3000, "HUF", "hu-HU"),
      },
    ]);
  });

  it("records a stock-form rename with the name diff as its details", async () => {
    const { productDefinition } = await run(
      server.admin,
      `query($productId: String!) { productDefinition(productId: $productId) { nativeProductId } }`,
      { productId },
      z.object({
        productDefinition: z.object({ nativeProductId: z.number().nullable() }),
      })
    );

    if (productDefinition.nativeProductId === null) {
      throw new Error("the definition has no native product.");
    }

    await run(
      server.supersetAdmin,
      `mutation($input: UpdateProductInput!) {
        updateProduct(input: $input) { __typename ... on Product { id } }
      }`,
      {
        input: {
          id: String(productDefinition.nativeProductId),
          translations: [{ languageCode: "hu", name: "Audit mátrix (átnevezve)" }],
        },
      },
      z.object({ updateProduct: z.object({ __typename: z.string() }) })
    );

    const row = await waitForAuditRow("product", "updated");

    expect(row.summary).toBe("Audit mátrix (átnevezve)");
    expect(row.details).toEqual([
      {
        field: "Fordítás / hu / Név",
        from: "Audit mátrix",
        to: "Audit mátrix (átnevezve)",
      },
    ]);
  });

  it("records a set-promotion rename through the guarded stock mutation", async () => {
    const { promotions } = await run(
      server.admin,
      `query { promotions(options: { take: 10 }) { items { id translations { languageCode name } } } }`,
      {},
      PromotionsSchema
    );
    const alap = promotions.items.find((promotion) =>
      promotion.translations.some((t) => t.languageCode === "hu" && t.name === "Alap szett")
    );

    if (alap === undefined) {
      throw new Error("the seeded Alap szett promotion was not found.");
    }

    const parnaId = catalog.nativeIds.get("int-parna");
    const takaroId = catalog.nativeIds.get("int-takaro");

    if (parnaId === undefined || takaroId === undefined) {
      throw new Error("the set members were not seeded.");
    }

    const renamed = await run(
      server.admin,
      `mutation($input: UpdatePromotionInput!) {
        updatePromotion(input: $input) { __typename ... on Promotion { id translations { languageCode name } } }
      }`,
      {
        input: {
          id: alap.id,
          enabled: true,
          conditions: [
            {
              code: "babasarok-product-set-members",
              arguments: [{ name: "productIds", value: JSON.stringify([parnaId, takaroId]) }],
            },
          ],
          actions: [
            {
              code: "babasarok-product-set-discount",
              arguments: [{ name: "amount", value: "1500" }],
            },
          ],
          translations: [{ languageCode: "hu", name: "Alap szett (átnevezve)" }],
        },
      },
      UpdatedPromotionSchema
    );

    const row = await waitForAuditRow("set-promotion", "updated");

    expect(row.entityKey).toBe(renamed.updatePromotion.id);
    expect(row.summary).toBe("Alap szett (átnevezve)");
    expect(row.source).toBe("admin");
    expect(row.actorIdentifier).not.toBeNull();

    const others = [
      ...(await auditEntries("coupon-promotion")).items,
      ...(await auditEntries("other-promotion")).items,
    ];

    expect(others.filter((entry) => entry.entityKey === renamed.updatePromotion.id)).toEqual([]);
  });

  it("records coupon and other promotions under their own kinds", async () => {
    const coupon = await run(
      server.admin,
      `mutation($input: CreatePromotionInput!) {
        createPromotion(input: $input) { __typename ... on Promotion { id } }
      }`,
      {
        input: {
          enabled: true,
          couponCode: "AUDIT-KOSAR",
          usageLimit: 1,
          conditions: [],
          actions: [
            {
              code: "order_percentage_discount",
              arguments: [{ name: "discount", value: "10" }],
            },
          ],
          translations: [{ languageCode: "hu", name: "Kosár emlékeztető" }],
        },
      },
      CreatedPromotionSchema
    );
    const couponId = coupon.createPromotion.id;
    const created = await waitForAuditRow("coupon-promotion", "created", couponId);

    expect(created.summary).toBe("Kosár emlékeztető (AUDIT-KOSAR)");
    expect(created.details).toBeNull();
    expect(created.actorIdentifier).not.toBeNull();

    await run(
      server.admin,
      `mutation($input: UpdatePromotionInput!) {
        updatePromotion(input: $input) { __typename ... on Promotion { id } }
      }`,
      {
        input: {
          id: couponId,
          actions: [
            {
              code: "order_percentage_discount",
              arguments: [{ name: "discount", value: "15" }],
            },
          ],
        },
      },
      z.object({ updatePromotion: z.object({ id: z.string() }) })
    );

    const updated = await waitForAuditRow("coupon-promotion", "updated", couponId);

    expect(updated.details).toEqual([
      { field: "Műveletek", from: "rendelés −10%", to: "rendelés −15%" },
    ]);

    const plain = await run(
      server.admin,
      `mutation($input: CreatePromotionInput!) {
        createPromotion(input: $input) { __typename ... on Promotion { id } }
      }`,
      {
        input: {
          enabled: false,
          conditions: [
            {
              code: "minimum_order_amount",
              arguments: [
                { name: "amount", value: "999999" },
                { name: "taxInclusive", value: "true" },
              ],
            },
          ],
          actions: [
            {
              code: "order_percentage_discount",
              arguments: [{ name: "discount", value: "5" }],
            },
          ],
          translations: [{ languageCode: "hu", name: "Audit egyéb" }],
        },
      },
      CreatedPromotionSchema
    );
    const other = await waitForAuditRow("other-promotion", "created", plain.createPromotion.id);

    expect(other.summary).toBe("Audit egyéb");
  });
});
