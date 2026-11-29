import { LanguageCode, Promotion, ShippingMethod } from "@vendure/core";
import type {
  PromotionService,
  RequestContext,
  ShippingMethodService,
  TransactionalConnection,
} from "@vendure/core";

import {
  GLS_CASH_ON_DELIVERY_METHOD_CODE,
  GLS_HANDLER_CODE,
  GLS_PREPAID_METHOD_CODE,
} from "../gls/gls-label-request";

const SEED_LOCK_KEY = 5_130_001;

export interface SeedShippingMethod {
  code: string;
  name: string;
  rate: number;
  requiresAddress: boolean;
  /** The deposit (Ft) the variant collects at placement; 0 = full prepay. */
  deposit: number;
  fulfillmentHandler: typeof GLS_HANDLER_CODE | "manual-fulfillment";
}

export const SHIPPING_METHODS: readonly SeedShippingMethod[] = [
  {
    code: GLS_PREPAID_METHOD_CODE,
    name: "GLS házhozszállítás előre utalással",
    rate: 2500,
    requiresAddress: true,
    deposit: 0,
    fulfillmentHandler: GLS_HANDLER_CODE,
  },
  {
    code: GLS_CASH_ON_DELIVERY_METHOD_CODE,
    name: "GLS házhozszállítás utánvéttel (előleg szükséges)",
    rate: 3500,
    requiresAddress: true,
    deposit: 6000,
    fulfillmentHandler: GLS_HANDLER_CODE,
  },
  {
    code: "szemelyes",
    name: "Személyes átvétel Telkibányán",
    rate: 0,
    requiresAddress: false,
    deposit: 0,
    fulfillmentHandler: "manual-fulfillment",
  },
];

export const FREE_SHIPPING_PROMOTION_NAME = "Ingyenes szállítás 60 000 Ft felett";
export const FREE_SHIPPING_THRESHOLD = 60_000;

/**
 * The server and the worker both boot the setup plugin; the advisory lock
 * makes the second one wait and then find the first one's rows.
 */
async function withSeedLock(
  connection: TransactionalConnection,
  work: () => Promise<void>
): Promise<void> {
  const runner = connection.rawConnection.createQueryRunner();

  await runner.connect();
  await runner.query("select pg_advisory_lock($1)", [SEED_LOCK_KEY]);

  try {
    await work();
  } finally {
    await runner.query("select pg_advisory_unlock($1)", [SEED_LOCK_KEY]);
    await runner.release();
  }
}

const SHIPMENT_TAX_RATE_PC = "27";

async function seedShippingMethod(
  connection: TransactionalConnection,
  shippingMethodService: ShippingMethodService,
  ctx: RequestContext,
  method: SeedShippingMethod
): Promise<void> {
  const existing = await connection
    .getRepository(ctx, ShippingMethod)
    .findOne({ where: { code: method.code }, withDeleted: true });

  if (existing !== null) {
    // Shipping carries the 27% HU VAT too — the buyer's price is the gross
    // rate, the rate only feeds the extraction (order tax summary, later
    // invoices). Repair rows seeded while the rate was still 0.
    const taxRateArg = existing.calculator.args.find((arg) => arg.name === "taxRate");

    if (
      existing.calculator.code === "default-shipping-calculator" &&
      taxRateArg?.value !== SHIPMENT_TAX_RATE_PC
    ) {
      existing.calculator.args = existing.calculator.args.map((arg) =>
        arg.name === "taxRate" ? { ...arg, value: SHIPMENT_TAX_RATE_PC } : arg
      );
      await connection.getRepository(ctx, ShippingMethod).save(existing);
    }

    return;
  }

  await shippingMethodService.create(ctx, {
    code: method.code,
    fulfillmentHandler: method.fulfillmentHandler,
    checker: {
      code: "default-shipping-eligibility-checker",
      arguments: [{ name: "orderMinimum", value: "0" }],
    },
    calculator: {
      code: "default-shipping-calculator",
      arguments: [
        { name: "rate", value: String(method.rate) },
        { name: "includesTax", value: "include" },
        { name: "taxRate", value: SHIPMENT_TAX_RATE_PC },
      ],
    },
    translations: [{ languageCode: LanguageCode.hu, name: method.name, description: "" }],
    customFields: { requiresAddress: method.requiresAddress, deposit: method.deposit },
  });
}

async function seedFreeShippingPromotion(
  connection: TransactionalConnection,
  promotionService: PromotionService,
  ctx: RequestContext
): Promise<void> {
  const existing = await connection.getRepository(ctx, Promotion).findOne({
    where: { translations: { name: FREE_SHIPPING_PROMOTION_NAME } },
    withDeleted: true,
  });

  if (existing !== null) {
    return;
  }

  const created = await promotionService.createPromotion(ctx, {
    enabled: true,
    conditions: [
      {
        code: "minimum_order_amount",
        arguments: [
          { name: "amount", value: String(FREE_SHIPPING_THRESHOLD) },
          { name: "taxInclusive", value: "true" },
        ],
      },
    ],
    actions: [{ code: "free_shipping", arguments: [] }],
    translations: [
      { languageCode: LanguageCode.hu, name: FREE_SHIPPING_PROMOTION_NAME, description: "" },
    ],
  });

  if ("errorCode" in created) {
    throw new Error(created.message);
  }
}

/**
 * Create-if-missing, never overwritten: the owner edits the methods and the
 * promotion in the dashboard afterwards (ADR 0013 decisions 2 and 3).
 */
export async function seedDelivery(
  connection: TransactionalConnection,
  shippingMethodService: ShippingMethodService,
  promotionService: PromotionService,
  ctx: RequestContext
): Promise<void> {
  await withSeedLock(connection, async () => {
    for (const method of SHIPPING_METHODS) {
      await seedShippingMethod(connection, shippingMethodService, ctx, method);
    }

    await seedFreeShippingPromotion(connection, promotionService, ctx);
  });
}
