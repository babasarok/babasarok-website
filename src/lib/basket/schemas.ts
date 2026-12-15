import { z } from "zod";
import { RefusalSchema } from "@babasarok/pricing";
import { ProductDefinitionSchema } from "@babasarok/product-definition";
import { LineVariantOptionsSchema } from "@/lib/catalog/variantOptions";
import { SetDiscountSchema, SetStateSchema } from "./setDiscounts";

const DiscountSchema = z.object({
  description: z.string(),
  amountWithTax: z.number(),
  adjustmentSource: z.string(),
});

const OrderLineSchema = z.object({
  id: z.string(),
  quantity: z.number().int(),
  unitPriceWithTax: z.number(),
  linePriceWithTax: z.number(),
  discountedLinePriceWithTax: z.number(),
  discounts: z.array(DiscountSchema),
  customFields: z
    .object({ selections: z.string().nullable(), lengthCm: z.number().nullable() })
    .nullable(),
  invalidReason: RefusalSchema.nullable(),
  setState: SetStateSchema.nullable().optional(),
  productVariant: z.object({
    id: z.string(),
    name: z.string(),
    options: LineVariantOptionsSchema,
    product: z.object({
      slug: z.string(),
      name: z.string(),
      featuredAsset: z
        .object({
          source: z.string(),
          focalPoint: z.object({ x: z.number(), y: z.number() }).nullable(),
        })
        .nullable(),
      productDefinition: ProductDefinitionSchema.nullable(),
      productionTimeDays: z.number().int(),
    }),
  }),
});

const OrderAddressSchema = z.object({
  fullName: z.string().nullable(),
  company: z.string().nullable(),
  streetLine1: z.string().nullable(),
  streetLine2: z.string().nullable(),
  postalCode: z.string().nullable(),
  city: z.string().nullable(),
  countryCode: z.string().nullable(),
});

export type OrderAddress = z.output<typeof OrderAddressSchema>;

/** The GLS pickup point stored on the order, as far as the checkout cares. */
export const PickupPointSchema = z.object({
  id: z.string(),
  type: z.enum(["parcel-shop", "parcel-locker", "depot"]),
  name: z.string(),
  street: z.string(),
  houseNumber: z.string().nullable(),
  houseNumberInfo: z.string().nullable(),
  city: z.string(),
  zipCode: z.string(),
  countryCode: z.string(),
});

export type PickupPoint = z.output<typeof PickupPointSchema>;

/** The API's shape for "no point chosen": the struct with every part null. */
const UnsetPickupPointSchema = z
  .object({
    id: z.null(),
    type: z.null(),
    name: z.null(),
    street: z.null(),
    houseNumber: z.null(),
    houseNumberInfo: z.null(),
    city: z.null(),
    zipCode: z.null(),
    countryCode: z.null(),
  })
  .nullable();

/** The order's pickup point: null unless the buyer chose one. */
const OrderPickupPointSchema = z.union([
  UnsetPickupPointSchema.transform(() => null),
  PickupPointSchema,
]);

export const OrderSchema = z.object({
  id: z.string(),
  code: z.string(),
  state: z.string(),
  currencyCode: z.string(),
  totalQuantity: z.number().int(),
  subTotal: z.number().optional(),
  subTotalWithTax: z.number(),
  shippingWithTax: z.number(),
  totalWithTax: z.number(),
  discounts: z.array(DiscountSchema),
  couponCodes: z.array(z.string()),
  promotions: z.array(z.object({ id: z.string(), couponCode: z.string().nullable() })),
  shippingLines: z.array(
    z.object({
      priceWithTax: z.number(),
      discountedPriceWithTax: z.number(),
      discounts: z.array(DiscountSchema).optional(),
      shippingMethod: z.object({ id: z.string() }),
    })
  ),
  customer: z
    .object({
      firstName: z.string(),
      lastName: z.string(),
      emailAddress: z.string(),
      phoneNumber: z.string().nullable(),
    })
    .nullable(),
  shippingAddress: OrderAddressSchema.nullable(),
  billingAddress: OrderAddressSchema.nullable(),
  customFields: z
    .object({
      message: z.string().nullable(),
      taxNumber: z.string().nullable(),
      pickupPoint: OrderPickupPointSchema,
    })
    .nullable(),
  lines: z.array(OrderLineSchema),
  setDiscounts: z.array(SetDiscountSchema).optional(),
});

export type Order = z.output<typeof OrderSchema>;
export type OrderLine = z.output<typeof OrderLineSchema>;

export const ShippingQuoteSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  priceWithTax: z.number(),
  customFields: z
    .object({
      requiresAddress: z.boolean(),
      requiresPickupPoint: z.boolean(),
      deposit: z.number().int(),
      estimatedDeliveryDaysMin: z.number().int().nullable(),
      estimatedDeliveryDaysMax: z.number().int().nullable(),
    })
    .nullable(),
});

export type ShippingQuote = z.output<typeof ShippingQuoteSchema>;

/** One GLS pickup point of a delivery country, as the shop API returns it. */
export const GlsDeliveryPointSchema = z.object({
  id: z.string(),
  type: z.enum(["parcel-shop", "parcel-locker", "depot"]),
  name: z.string(),
  street: z.string(),
  houseNumber: z.string().nullable(),
  houseNumberInfo: z.string().nullable(),
  city: z.string(),
  zipCode: z.string(),
  countryCode: z.string(),
  cardPaymentAllowed: z.boolean(),
  codHandler: z.boolean(),
  openingHours: z.array(
    z.object({
      dayOfWeek: z.number().int().min(1).max(7),
      open: z.string(),
      breakTime: z.string().nullable(),
    })
  ),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
});

export type GlsDeliveryPoint = z.output<typeof GlsDeliveryPointSchema>;

/** The order's payment-method quote, as far as the payment menu cares. */
export const PaymentMethodQuoteSchema = z.object({
  code: z.string(),
  isEligible: z.boolean(),
});

export type PaymentMethodQuote = z.output<typeof PaymentMethodQuoteSchema>;

/** Methods with this flag need a delivery address at checkout. */
export function requiresAddress(method: ShippingQuote | undefined): boolean {
  return method?.customFields?.requiresAddress === true;
}

/** Methods with this flag deliver to a GLS pickup point the buyer must choose. */
export function requiresPickupPoint(method: ShippingQuote | undefined): boolean {
  return method?.customFields?.requiresPickupPoint === true;
}

/**
 * The variant's payment arrangement (ADR 0021 §1): 0 = full prepay,
 * > 0 = the deposit collected at placement, the remainder at handover.
 */
export function depositAmount(method: ShippingQuote | undefined): number {
  return method?.customFields?.deposit ?? 0;
}

/** The basket's production time: its longest line's, in days. Undefined for an empty basket. */
export function basketProductionDays(order: Order): number | undefined {
  if (order.lines.length === 0) {
    return undefined;
  }

  return Math.max(...order.lines.map((line) => line.productVariant.product.productionTimeDays));
}

export const ProductVariantIdsSchema = z.object({
  product: z.object({ variants: z.array(z.object({ id: z.string() })) }).nullable(),
});
