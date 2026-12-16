/**
 * The customer-order page's shop-API contract (docs/adr/0028): the view the
 * backend serves an authorized caller, the lifecycle updates feed, and the
 * payment options the server derives (the page renders exactly what this
 * returns). Zod-validated: the response is external data.
 */

import { z } from "zod";

const CustomerOrderAddressSchema = z.object({
  fullName: z.string(),
  streetLine1: z.string(),
  streetLine2: z.string().nullable(),
  city: z.string(),
  postcode: z.string(),
  country: z.string(),
  phoneNumber: z.string().nullable(),
});

export type CustomerOrderAddress = z.output<typeof CustomerOrderAddressSchema>;

export const CustomerOrderTotalsSchema = z.object({
  subTotal: z.number().int(),
  shipping: z.number().int(),
  totalWithTax: z.number().int(),
  depositAmount: z.number().int().nullable(),
});

export type CustomerOrderTotals = z.output<typeof CustomerOrderTotalsSchema>;

export const CustomerOrderLineSchema = z.object({
  id: z.string(),
  productName: z.string(),
  productSlug: z.string().nullable(),
  quantity: z.number().int(),
  unitPriceWithTax: z.number().int(),
  linePriceWithTax: z.number().int(),
  /** The human-readable one-line summary (configText/selections/length). */
  selections: z.string().nullable(),
});

export type CustomerOrderLine = z.output<typeof CustomerOrderLineSchema>;

export const CustomerOrderPaymentSchema = z.object({
  id: z.string(),
  amount: z.number().int(),
  method: z.string(),
  state: z.string(),
  createdAt: z.string(),
});

export type CustomerOrderPayment = z.output<typeof CustomerOrderPaymentSchema>;

export const CustomerOrderDeliverySchema = z.object({
  method: z.string(),
  trackingUrl: z.string().nullable(),
  address: CustomerOrderAddressSchema.nullable(),
});

export type CustomerOrderDelivery = z.output<typeof CustomerOrderDeliverySchema>;

/** The lifecycle events: state timeline, payments, modifications, shipping, public notes. */
export const CustomerOrderUpdateSchema = z.object({
  date: z.string(),
  kind: z.string(),
  /** A coded value the site's dictionaries word per locale (ADR 0015 pattern). */
  messageCode: z.string(),
  /** JSON-encoded arguments for the message's placeholders. */
  messageArgs: z.string().nullable(),
  trackingUrl: z.string().nullable(),
});

export type CustomerOrderUpdate = z.output<typeof CustomerOrderUpdateSchema>;

/** The methods the server offers for the outstanding amount ("barion" | "bank-transfer"). */
export const CustomerOrderPaymentOptionSchema = z.object({
  method: z.string(),
  amount: z.number().int(),
});

export type CustomerOrderPaymentOption = z.output<typeof CustomerOrderPaymentOptionSchema>;

export const CustomerOrderSchema = z.object({
  code: z.string(),
  state: z.string(),
  currencyCode: z.string(),
  createdAt: z.string(),
  /** "full" | "deposit" (the variant's payment arrangement). */
  paymentArrangement: z.string().nullable(),
  /** What the customer still owes (0 when covered). */
  outstandingAmount: z.number().int(),
  /** null for non-COD orders; the amount the courier collects. */
  codRemainderAmount: z.number().int().nullable(),
  totals: CustomerOrderTotalsSchema,
  lines: z.array(CustomerOrderLineSchema),
  payments: z.array(CustomerOrderPaymentSchema),
  delivery: CustomerOrderDeliverySchema.nullable(),
  billing: CustomerOrderAddressSchema.nullable(),
  updates: z.array(CustomerOrderUpdateSchema),
  paymentOptions: z.array(CustomerOrderPaymentOptionSchema),
});

export type CustomerOrder = z.output<typeof CustomerOrderSchema>;

/** The Vendure order states (the merged process) the page words per locale. */
export const ORDER_STATES = [
  "AddingItems",
  "ArrangingPayment",
  "ArrangingAdditionalPayment",
  "DepositPaid",
  "PaymentSettled",
  "PartiallyShipped",
  "Shipped",
  "PartiallyDelivered",
  "Delivered",
  "Cancelled",
  "Modifying",
  "Returned",
] as const satisfies readonly string[];

export type OrderStateName = (typeof ORDER_STATES)[number];

/** The Vendure payment states the page words per locale. */
export const PAYMENT_STATES = [
  "Created",
  "Authorized",
  "Settled",
  "Pending",
  "Error",
  "Declined",
] as const satisfies readonly string[];

export type PaymentStateName = (typeof PAYMENT_STATES)[number];
