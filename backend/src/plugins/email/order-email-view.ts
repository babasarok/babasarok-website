import { messages, messageLanguage } from "../../shared/messages";
import { paymentArrangement, type ArrangementOrder } from "../../shared/arrangement";
import { formatMoney as sharedFormatMoney } from "../../shared/currency";
import type { EmailDetail } from "../../shared/product-definition/index";
import type { PickupPointSnapshot } from "../gls/gls-pickup-point";

export interface EmailViewLine {
  quantity: number;
  discounts: ReadonlyArray<{
    adjustmentSource: string;
    type: string;
    description: string;
    amountWithTax: number;
  }>;
}

/** The order's promotions, as far as naming their coupon codes goes. */
export interface EmailViewPromotion {
  id: string | number;
  couponCode: string | null;
}

export interface EmailViewAddress {
  fullName?: string | null;
  company?: string | null;
  streetLine1?: string | null;
  streetLine2?: string | null;
  postalCode?: string | null;
  city?: string | null;
}

export interface EmailViewOrder {
  currencyCode: string;
  totalWithTax: number;
  lines: readonly EmailViewLine[];
  shippingLines: ReadonlyArray<{
    shippingMethod: {
      name: string;
      customFields?: { requiresPickupPoint?: boolean | null };
    };
    priceWithTax: number;
    discountedPriceWithTax: number;
  }>;
  shippingAddress: EmailViewAddress;
  billingAddress: EmailViewAddress;
  customFields: {
    taxNumber?: string | null;
    pickupPoint?: PickupPointSnapshot | null;
  };
  promotions: readonly EmailViewPromotion[];
}

/** What the order's lines resolve to from their selections, aligned with `order.lines`. */
interface NativeLineBase {
  title: string;
  details: EmailDetail[];
  /** The line's resolved production time in days (dashboard override or the kind's default). */
  productionDays: number;
}

export type NativeLineContent = NativeLineBase &
  (
    | {
        /** A definition-less (ready-made) line ships from stock instead of production. */
        stocked: true;
        /**
         * The line's variant on the dashboard, null when it no longer
         * resolves (soft-deleted on a legacy order).
         */
        variantId: string | null;
      }
    | { stocked: false }
  );

export interface EmailProductView {
  number: number;
  title: string;
  quantity: number;
  stocked: boolean;
  details: Array<EmailDetail & { paddingLeft: number; indent: number }> | undefined;
  /** The ready-made line's variant page in the dashboard; the owner notification renders it. */
  adminVariantUrl: string | undefined;
}

export interface EmailBillingView {
  sameAsDelivery: boolean;
  lines: string[];
  taxNumber: string;
}

export interface OrderEmailView {
  products: EmailProductView[];
  deliveryAddress: string[];
  billing: EmailBillingView | undefined;
  deliveryName: string;
  deliveryPrice: string;
  total: string;
  discountSummary: string;
  /** The order holds at least one made-to-order line, so production time applies. */
  madeToOrder: boolean;
  /** The longest line's production time, worded in the email's language. */
  productionTime: string;
}

export interface EmailMoney {
  currencyCode: string;
}

export function formatMoney(
  amount: number,
  { currencyCode }: EmailMoney,
  languageCode: string
): string {
  return sharedFormatMoney(amount, currencyCode, `${messageLanguage(languageCode)}-HU`);
}

/**
  The confirmation email's payment path (the arrangement axis, ADR 0021 §1):
  the formatted deposit when the remainder is collected on delivery,
  undefined when the order is prepaid in full — a deposit at or above the
  total prepaids the whole order, so those get the prepay wording too.
  */
export function depositView(
  order: ArrangementOrder,
  money: EmailMoney,
  languageCode: string
): string | undefined {
  const arrangement = paymentArrangement(order);

  if (arrangement.kind !== "deposit" || arrangement.deposit >= order.totalWithTax) {
    return undefined;
  }

  return formatMoney(arrangement.deposit, money, languageCode);
}

/** The payment step's choice the confirmation's wording follows; undefined for an order placed without one. */
export type EmailPaymentPath = "barion" | "bank-transfer" | undefined;

export function emailPaymentPath(choice?: string | null): EmailPaymentPath {
  if (choice === "barion" || choice === "bank-transfer") {
    return choice;
  }

  return undefined;
}

function indented(details: readonly EmailDetail[]): NonNullable<EmailProductView["details"]> {
  return details.map((detail) => ({
    ...detail,
    paddingLeft: 14 + detail.depth * 14,
    indent: detail.depth * 14,
  }));
}

function filled(values: ReadonlyArray<string | null | undefined>): string[] {
  return values.map((value) => value?.trim() ?? "").filter((value) => value !== "");
}

/** Street and house number, then postcode and city; none when the address has no street. */
export function addressLines(address: EmailViewAddress): string[] {
  const street = filled([address.streetLine1, address.streetLine2]).join(" ");

  if (street === "") {
    return [];
  }

  return filled([street, filled([address.postalCode, address.city]).join(" ")]);
}

function pickupPointAddressLines(point: PickupPointSnapshot): string[] {
  return filled([
    point.name,
    filled([point.street, point.houseNumber]).join(" "),
    filled([point.zipCode, point.city]).join(" "),
  ]);
}

function deliveryAddressLines(order: EmailViewOrder): string[] {
  const requiresPickupPoint =
    order.shippingLines.at(0)?.shippingMethod.customFields?.requiresPickupPoint === true;
  const point = order.customFields.pickupPoint;

  if (requiresPickupPoint && point) {
    return pickupPointAddressLines(point);
  }

  return addressLines(order.shippingAddress);
}

/**
 * Who the invoice goes to: the buyer's own billing address when they gave
 * one, otherwise the delivery address with the company stored on it.
 * Undefined when the order holds no billing detail at all.
 */
export function billingView(order: EmailViewOrder): EmailBillingView | undefined {
  const taxNumber = order.customFields.taxNumber?.trim() ?? "";
  const billingLines = addressLines(order.billingAddress);

  if (billingLines.length > 0) {
    return {
      sameAsDelivery: false,
      lines: [
        ...filled([order.billingAddress.fullName, order.billingAddress.company]),
        ...billingLines,
      ],
      taxNumber,
    };
  }

  const sameAsDelivery = addressLines(order.shippingAddress).length > 0;
  const lines = filled([order.shippingAddress.company]);

  if (!sameAsDelivery && lines.length === 0 && taxNumber === "") {
    return undefined;
  }

  return { sameAsDelivery, lines, taxNumber };
}

/** Vendure's adjustment type for an order-level discount spread over the lines. */
const ORDER_LEVEL_DISCOUNT = "DISTRIBUTED_ORDER_PROMOTION";

function couponCodeOf(
  adjustmentSource: string,
  promotions: readonly EmailViewPromotion[]
): string | null {
  const promotion = promotions.find(
    (candidate) => `PROMOTION:${String(candidate.id)}` === adjustmentSource
  );

  if (promotion === undefined || promotion.couponCode === null || promotion.couponCode === "") {
    return null;
  }

  return promotion.couponCode;
}

/**
 * One line per discount on the order: a product discount (a set discount)
 * names the products it covers; an order discount (a coupon) covers the
 * whole order and names its coupon code instead.
 */
export function discountSummary(
  lines: ReadonlyArray<{ line: EmailViewLine; number: number }>,
  promotions: readonly EmailViewPromotion[],
  money: EmailMoney,
  languageCode: string
): string {
  const bySource = new Map<
    string,
    { description: string; orderLevel: boolean; amount: number; numbers: number[] }
  >();

  for (const { line, number } of lines) {
    for (const discount of line.discounts) {
      const entry = bySource.get(discount.adjustmentSource) ?? {
        description: discount.description,
        orderLevel: discount.type === ORDER_LEVEL_DISCOUNT,
        amount: 0,
        numbers: [],
      };

      entry.amount += discount.amountWithTax;
      entry.numbers.push(number);
      bySource.set(discount.adjustmentSource, entry);
    }
  }

  return [...bySource.entries()]
    .map(([source, entry]) => {
      const amount = formatMoney(entry.amount, money, languageCode);

      if (entry.orderLevel) {
        const code = couponCodeOf(source, promotions);
        const name = code === null ? entry.description : `${entry.description} (${code})`;

        return `${name}: ${amount}`;
      }

      const products = entry.numbers
        .map((number) => messages(languageCode).productOrdinal(number))
        .join(", ");

      return `${entry.description}: ${amount} (${products})`;
    })
    .join("\n");
}

/** The order's production time is its longest line's. */
function longestProductionDays(lines: ReadonlyArray<{ productionDays: number }>): number {
  return lines.reduce((longest, line) => Math.max(longest, line.productionDays), 0);
}

/**
 * The email's order content (ADR 0013 decision 7): built from the order's
 * lines and shipping line. Ready-made lines lead the list (they ship from
 * stock while the rest is in production) and the numbering follows the
 * displayed order. Orders from the legacy mutation keep their own handlers
 * and templates, built from the stored payload.
 */
export function orderEmailView(
  order: EmailViewOrder,
  nativeLines: readonly NativeLineContent[],
  money: EmailMoney,
  languageCode: string,
  adminVariantUrl?: (variantId: string) => string
): OrderEmailView {
  const shipping = order.shippingLines.at(0);
  const freed =
    shipping !== undefined && shipping.priceWithTax > 0 && shipping.discountedPriceWithTax === 0;

  const display = displayOrder(order, nativeLines);

  return {
    products: emailProducts(order, nativeLines, adminVariantUrl),
    deliveryAddress: deliveryAddressLines(order),
    billing: billingView(order),
    deliveryName: shipping?.shippingMethod.name ?? "",
    deliveryPrice: freed
      ? messages(languageCode).deliveryFree()
      : formatMoney(shipping?.discountedPriceWithTax ?? 0, money, languageCode),
    total: formatMoney(order.totalWithTax, money, languageCode),
    discountSummary: discountSummary(display, order.promotions, money, languageCode),
    madeToOrder: display.some(({ content }) => !content.stocked),
    productionTime: messages(languageCode).productionTime(longestProductionDays(nativeLines)),
  };
}

/** The lines in email display order: ready-made lead (they ship from stock), then numbering. */
function displayOrder(
  order: Pick<EmailViewOrder, "lines">,
  nativeLines: readonly NativeLineContent[]
): Array<{ line: EmailViewLine; content: NativeLineContent; number: number }> {
  const numbered = order.lines.map((line, index) => ({ line, content: nativeLines[index] }));
  const stocked = numbered.filter((entry) => entry.content.stocked);
  const madeToOrder = numbered.filter((entry) => !entry.content.stocked);

  return [...stocked, ...madeToOrder].map((entry, index) => ({ ...entry, number: index + 1 }));
}

/** The email's product cards: ready-made lines lead (they ship from stock), then numbering. */
export function emailProducts(
  order: Pick<EmailViewOrder, "lines">,
  nativeLines: readonly NativeLineContent[],
  adminVariantUrl?: (variantId: string) => string
): EmailProductView[] {
  return displayOrder(order, nativeLines).map(({ line, content, number }) => ({
    number,
    title: content.title,
    quantity: line.quantity,
    stocked: content.stocked,
    details: indented(content.details),
    adminVariantUrl: variantLinkOf(content, adminVariantUrl),
  }));
}

function variantLinkOf(
  content: NativeLineContent,
  adminVariantUrl: ((variantId: string) => string) | undefined
): string | undefined {
  if (!content.stocked || content.variantId === null || adminVariantUrl === undefined) {
    return undefined;
  }

  return adminVariantUrl(content.variantId);
}
