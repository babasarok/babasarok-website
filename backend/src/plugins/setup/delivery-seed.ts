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
  GLS_PICKUP_POINT_METHOD_CODE,
  GLS_PREPAID_METHOD_CODE,
} from "../gls/gls-label-request";
import { POSTA_HANDLER_CODE, POSTA_METHOD_CODE } from "../posta/posta-codes";
import { VAT_MODE_SHIPPING_CALCULATOR_CODE } from "../tax/vat-mode-shipping-calculator";
import { withSetupSeedLock } from "./seed-lock";

export interface SeedShippingMethod {
  code: string;
  name: string;
  rate: number;
  requiresAddress: boolean;
  requiresPickupPoint: boolean;
  deposit: number;
  estimatedDeliveryDaysMin?: number | null;
  estimatedDeliveryDaysMax?: number | null;
  fulfillmentHandler: typeof GLS_HANDLER_CODE | typeof POSTA_HANDLER_CODE | "manual-fulfillment";
  checker?: {
    code: string;
    arguments: Array<{ name: string; value: string }>;
  };
  translations?: Array<{ languageCode: LanguageCode; name: string; description: string }>;
}

const SHIPPING_METHODS: readonly SeedShippingMethod[] = [
  {
    code: GLS_PREPAID_METHOD_CODE,
    name: "GLS házhozszállítás",
    rate: 2500,
    requiresAddress: true,
    requiresPickupPoint: false,
    deposit: 0,
    estimatedDeliveryDaysMin: 1,
    estimatedDeliveryDaysMax: 2,
    fulfillmentHandler: GLS_HANDLER_CODE,
  },
  {
    code: GLS_CASH_ON_DELIVERY_METHOD_CODE,
    name: "GLS házhozszállítás utánvéttel (előleg szükséges)",
    rate: 3500,
    requiresAddress: true,
    requiresPickupPoint: false,
    deposit: 6000,
    estimatedDeliveryDaysMin: 1,
    estimatedDeliveryDaysMax: 2,
    fulfillmentHandler: GLS_HANDLER_CODE,
  },
  {
    code: "szemelyes",
    name: "Személyes átvétel Telkibányán",
    rate: 0,
    requiresAddress: false,
    requiresPickupPoint: false,
    deposit: 0,
    estimatedDeliveryDaysMin: null,
    estimatedDeliveryDaysMax: null,
    fulfillmentHandler: "manual-fulfillment",
  },
  {
    code: GLS_PICKUP_POINT_METHOD_CODE,
    name: "GLS CsomagPont / CsomagAutomata",
    rate: 2500,
    requiresAddress: false,
    requiresPickupPoint: true,
    deposit: 0,
    estimatedDeliveryDaysMin: 1,
    estimatedDeliveryDaysMax: 2,
    fulfillmentHandler: GLS_HANDLER_CODE,
  },
  {
    code: POSTA_METHOD_CODE,
    name: "Magyar Posta házhozszállítás",
    rate: 10_000,
    requiresAddress: true,
    requiresPickupPoint: false,
    deposit: 0,
    estimatedDeliveryDaysMin: 3,
    estimatedDeliveryDaysMax: 7,
    fulfillmentHandler: POSTA_HANDLER_CODE,
  },
];

const FREE_SHIPPING_PROMOTION_NAME = "Ingyenes szállítás 60 000 Ft felett";
const FREE_SHIPPING_THRESHOLD = 60_000;

export async function seedShippingMethod(
  connection: TransactionalConnection,
  shippingMethodService: ShippingMethodService,
  ctx: RequestContext,
  method: SeedShippingMethod
): Promise<void> {
  const existing = await connection
    .getRepository(ctx, ShippingMethod)
    .findOne({ where: { code: method.code }, withDeleted: true });

  if (existing !== null) {
    // The shipping's VAT follows the order's VAT mode (plugins/tax): a row
    // still on Vendure's default calculator, with its fixed taxRate, moves
    // to the VAT-mode calculator keeping its (possibly owner-edited) rate.
    if (existing.calculator.code === "default-shipping-calculator") {
      const rate = existing.calculator.args.find((arg) => arg.name === "rate")?.value;

      existing.calculator = {
        code: VAT_MODE_SHIPPING_CALCULATOR_CODE,
        args: [{ name: "rate", value: rate ?? String(method.rate) }],
      };
      await connection.getRepository(ctx, ShippingMethod).save(existing);
    }

    return;
  }

  await shippingMethodService.create(ctx, {
    code: method.code,
    fulfillmentHandler: method.fulfillmentHandler,
    checker: method.checker ?? {
      code: "default-shipping-eligibility-checker",
      arguments: [{ name: "orderMinimum", value: "0" }],
    },
    calculator: {
      code: VAT_MODE_SHIPPING_CALCULATOR_CODE,
      arguments: [{ name: "rate", value: String(method.rate) }],
    },
    translations: method.translations ?? [
      { languageCode: LanguageCode.hu, name: method.name, description: "" },
    ],
    customFields: {
      requiresAddress: method.requiresAddress,
      requiresPickupPoint: method.requiresPickupPoint,
      deposit: method.deposit,
      estimatedDeliveryDaysMin: method.estimatedDeliveryDaysMin ?? null,
      estimatedDeliveryDaysMax: method.estimatedDeliveryDaysMax ?? null,
    },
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
  await withSetupSeedLock(connection, async () => {
    for (const method of SHIPPING_METHODS) {
      await seedShippingMethod(connection, shippingMethodService, ctx, method);
    }

    await seedFreeShippingPromotion(connection, promotionService, ctx);
  });
}
