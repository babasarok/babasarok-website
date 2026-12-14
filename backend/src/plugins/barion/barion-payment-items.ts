/**
 * The pure Barion decisions: the payment-state convergence plans, the
 * stored-minor-units → Barion-major-units conversion, and the Payment/Start
 * request builder (items, payer hints). No I/O — the service and the tests
 * share these.
 */
import type { ID } from "@vendure/core";
import { toMajorUnits } from "../../shared/currency";
import { isLanguage, type Language } from "../../shared/languages";
import type {
  BarionAddress,
  BarionGatewayStatus,
  BarionItem,
  BarionPayer,
  BarionStartPaymentRequest,
} from "./barion-client";

/**
 * The intent's lifecycle on our side. "Processing"/"Succeeded"/"Failed"/
 * "Expired" mirror the gateway's verdicts; "Switched" is local only — the
 * buyer gave up on the gateway payment and switched the order to bank
 * transfer, closing the Barion track (new intents are refused, the pending
 * basket stops rendering). Distinct from Barion's own "Canceled" state,
 * which maps to "Failed".
 */
export type BarionStatus = "Processing" | "Succeeded" | "Failed" | "Expired" | "Switched";

/**
 * What one fresh gateway state does to a `BarionPayment` row and the money
 * behind it: nothing (the row is already converged, or the gateway has no
 * verdict yet), a verdict mark on the row, or the full settle of the payment
 * into the order.
 */
export type BarionReconcilePlan =
  { kind: "none" } | { kind: "mark"; status: "Failed" | "Expired" } | { kind: "settle" };

/**
 * Idempotent by the row's own verdict: a row that already carries a terminal
 * verdict never re-converges, so a repeated callback (or a sweep run racing
 * the callback queue) applies the same state once. A switched row stays
 * switched unless the buyer paid the abandoned gateway payment anyway: that
 * money is real and settles like any other.
 */
export function barionReconcilePlan(
  rowStatus: BarionStatus,
  gatewayStatus: BarionGatewayStatus
): BarionReconcilePlan {
  if (rowStatus === "Switched") {
    return gatewayStatus === "Succeeded" ? { kind: "settle" } : { kind: "none" };
  }

  if (rowStatus !== "Processing" || gatewayStatus === "Pending") {
    return { kind: "none" };
  }

  if (gatewayStatus === "Failed" || gatewayStatus === "Expired") {
    return { kind: "mark", status: gatewayStatus };
  }

  return { kind: "settle" };
}

/**
 * The slice of the order the settle plan reads: its money and its state machine position.
 * `refunds` carries each payment's refunds when they were loaded (the
 * refund-adjusted coverage of `ArrangingAdditionalPayment` reads them).
 */
export interface BarionReconcileOrder {
  id: ID;
  state: string;
  totalWithTax: number;
  payments: {
    state: string;
    amount: number;
    transactionId: string | null;
    refunds?: { state: string; total: number }[];
  }[];
}

/**
 * What recording a Succeeded gateway payment does to the order: record it,
 * recognize it as already recorded (a repeated callback — silent), or refuse
 * it because the order does not take this money (paid twice, a second
 * deposit, an order that left the payable states) — the owner refunds those.
 */
export type BarionSettlePlan =
  | { kind: "missingOrder" }
  | { kind: "duplicate" }
  | { kind: "notNeeded"; orderState: string }
  | { kind: "unrecordableState"; orderState: string }
  | { kind: "record"; order: BarionReconcileOrder; deposit: boolean };

/**
 * Vendure's coverage rule: Error/Declined/Cancelled payments do not count.
 */
export function coveredByPayments(order: {
  totalWithTax: number;
  payments: { state: string; amount: number }[];
}): boolean {
  const covered = order.payments
    .filter(
      (payment) =>
        payment.state !== "Error" && payment.state !== "Declined" && payment.state !== "Cancelled"
    )
    .reduce((sum, payment) => sum + payment.amount, 0);

  return covered >= order.totalWithTax;
}

/**
 * The Succeeded branch of the convergence, decided on the order's reality:
 * this very payment already on the order is a repeated callback; an order
 * that is covered, or whose deposit is recorded, does not need the money
 * (the buyer paid twice); an order still collecting — `ArrangingPayment`, or
 * `ArrangingAdditionalPayment` while a deficit remains — takes the
 * recording; any other state takes no payment at all.
 */
export function barionSettlePlan(
  order: BarionReconcileOrder | null,
  role: string,
  paymentId: string
): BarionSettlePlan {
  if (order === null) {
    return { kind: "missingOrder" };
  }

  if (order.payments.some((payment) => payment.transactionId === paymentId)) {
    return { kind: "duplicate" };
  }

  if (order.state === "ArrangingAdditionalPayment") {
    // Gross coverage can hide a deficit (a settled refund took money back
    // out): the recording decision reads the same refund-adjusted coverage
    // the ArrangingAdditionalPayment exit guard does.
    const covered = refundAdjustedCovered(order.payments);

    if (covered >= order.totalWithTax) {
      return { kind: "notNeeded", orderState: order.state };
    }

    return { kind: "record", order, deposit: false };
  }

  if (coveredByPayments(order) || order.state === "DepositPaid") {
    return { kind: "notNeeded", orderState: order.state };
  }

  if (order.state === "ArrangingPayment") {
    return { kind: "record", order, deposit: role === "deposit" };
  }

  return { kind: "unrecordableState", orderState: order.state };
}

/** Vendure's refund-adjusted coverage: non-failed payments minus their settled refunds. */
function refundAdjustedCovered(
  payments: { state: string; amount: number; refunds?: { state: string; total: number }[] }[]
): number {
  return payments
    .filter(
      (payment) =>
        payment.state !== "Error" && payment.state !== "Declined" && payment.state !== "Cancelled"
    )
    .reduce(
      (sum, payment) =>
        sum +
        payment.amount -
        Math.abs(
          (payment.refunds ?? [])
            .filter((refund) => refund.state === "Settled")
            .reduce((refunded, refund) => refunded + refund.total, 0)
        ),
      0
    );
}

export interface BarionOrderSnapshot {
  code: string;
  currencyCode: string;
  languageCode: string;
  totalWithTax: number;
  shippingWithTax: number;
  lines: {
    name: string;
    description: string | null;
    quantity: number;
    proratedLinePriceWithTax: number;
  }[];
  customer: { emailAddress: string; fullName: string; phoneNumber: string | null } | null;
  shippingAddress: BarionAddress | null;
}

const MAX_ITEM_DESCRIPTION_LENGTH = 250;

interface GatewayText {
  shippingName: string;
  shippingDescription: string;
  unit: string;
  productName: string;
  lineDescription: (orderCode: string) => string;
  depositName: (orderCode: string, brandName: string) => string;
  depositDescription: (orderCode: string) => string;
  additionalPaymentName: (orderCode: string, brandName: string) => string;
  additionalPaymentDescription: (orderCode: string) => string;
}

/** The gateway's own item wording, in the order's language. */
const GATEWAY_TEXT = {
  hu: {
    shippingName: "Szállítás",
    shippingDescription: "Kiszállítás a megrendeléshez",
    unit: "db",
    productName: "Termék",
    lineDescription: (orderCode) => `A(z) #${orderCode} rendelés tétele`,
    depositName: (orderCode, brandName) => `Előleg — ${brandName} rendelés #${orderCode}`,
    depositDescription: (orderCode) =>
      `A(z) #${orderCode} rendelés előlege — a fennmaradó összeget a kézbesítéskor kell megfizetni.`,
    additionalPaymentName: (orderCode, brandName) =>
      `Kiegészítő fizetés — ${brandName} rendelés #${orderCode}`,
    additionalPaymentDescription: (orderCode) =>
      `A(z) #${orderCode} rendelés hátralékának kiegyenlítése.`,
  },
  en: {
    shippingName: "Shipping",
    shippingDescription: "Delivery of your order",
    unit: "pcs",
    productName: "Product",
    lineDescription: (orderCode) => `Item of order #${orderCode}`,
    depositName: (orderCode, brandName) => `Deposit — ${brandName} order #${orderCode}`,
    depositDescription: (orderCode) =>
      `The deposit for order #${orderCode} — the remainder is collected at delivery.`,
    additionalPaymentName: (orderCode, brandName) =>
      `Additional payment — ${brandName} order #${orderCode}`,
    additionalPaymentDescription: (orderCode) =>
      `Paying the outstanding balance of order #${orderCode}.`,
  },
  sk: {
    shippingName: "Doprava",
    shippingDescription: "Doručenie vašej objednávky",
    unit: "ks",
    productName: "Produkt",
    lineDescription: (orderCode) => `Položka objednávky #${orderCode}`,
    depositName: (orderCode, brandName) => `Záloha — ${brandName} objednávka #${orderCode}`,
    depositDescription: (orderCode) =>
      `Záloha na objednávku #${orderCode} — zvyšok sa platí pri doručení.`,
    additionalPaymentName: (orderCode, brandName) =>
      `Doplatok — ${brandName} objednávka #${orderCode}`,
    additionalPaymentDescription: (orderCode) =>
      `Doplatok na objednávku #${orderCode} — vyrovnanie zostatku.`,
  },
} satisfies Record<Language, GatewayText>;

const BARION_LOCALES = {
  hu: "hu-HU",
  en: "en-US",
  sk: "sk-SK",
} as const satisfies Record<Language, string>;

/** The order's language on the gateway; languages Barion is not offered in fall back to English. */
function gatewayLanguage(languageCode: string): Language {
  const language = languageCode.toLowerCase().split(/[-_]/)[0];

  return isLanguage(language) ? language : "en";
}

function gatewayText(languageCode: string): GatewayText {
  return GATEWAY_TEXT[gatewayLanguage(languageCode)];
}

/** The shipping line's gateway name and description, in the order's language. */
function shippingItem(languageCode: string): { name: string; description: string } {
  const text = gatewayText(languageCode);

  return { name: text.shippingName, description: text.shippingDescription };
}

/**
 * The line's gateway description: its configuration summary, or — for a
 * ready-made product with none — the order reference (Barion requires one).
 */
function lineItemDescription(
  configuration: string | null,
  orderCode: string,
  languageCode: string
): string {
  if (configuration) {
    return configuration.slice(0, MAX_ITEM_DESCRIPTION_LENGTH);
  }

  return gatewayText(languageCode).lineDescription(orderCode);
}

/**
 * The COD deposit's gateway line: a single bare deposit item — the gateway's
 * cardinal rule is what-you-see-is-what-you-pay, so no itemized order
 * context may suggest the items are today's charge (ADR 0021 §2).
 */
export function depositItemName(
  orderCode: string,
  languageCode: string,
  brandName: string
): string {
  return gatewayText(languageCode).depositName(orderCode, brandName);
}

/**
 * The deposit payment's request: total = the deposit, items = the one bare
 * deposit line; the payer hints ride along (3DS pass rate), the order's
 * lines and shipping do not.
 */
export function barionDepositStartRequest(
  order: BarionOrderSnapshot,
  deposit: number,
  options: {
    orderCode: string;
    attempt: number;
    payeeEmail: string;
    redirectUrl: string;
    callbackUrl: string;
    brandName: string;
  }
): BarionStartPaymentRequest {
  const total = toMajorUnits(deposit, order.currencyCode);

  return {
    orderCode: options.orderCode,
    attempt: options.attempt,
    currencyCode: order.currencyCode,
    locale: barionLocale(order.languageCode),
    total,
    payeeEmail: options.payeeEmail,
    redirectUrl: options.redirectUrl,
    callbackUrl: options.callbackUrl,
    items: [
      {
        name: depositItemName(order.code, order.languageCode, options.brandName),
        description: gatewayText(order.languageCode).depositDescription(order.code),
        quantity: 1,
        unit: gatewayText(order.languageCode).unit,
        unitPrice: total,
        total,
      },
    ],
    payer: barionPayer(order),
  };
}

/**
 * The deficit payment's request (a modification raised the total after
 * placement): total = the outstanding deficit, items = the one bare line
 * naming the order — the same what-you-see-is-what-you-pay rendering as the
 * deposit's, since the items behind a deficit are the modification's doing.
 */
export function barionAdditionalPaymentStartRequest(
  order: BarionOrderSnapshot,
  deficit: number,
  options: {
    orderCode: string;
    attempt: number;
    payeeEmail: string;
    redirectUrl: string;
    callbackUrl: string;
    brandName: string;
  }
): BarionStartPaymentRequest {
  const total = toMajorUnits(deficit, order.currencyCode);

  return {
    orderCode: options.orderCode,
    attempt: options.attempt,
    currencyCode: order.currencyCode,
    locale: barionLocale(order.languageCode),
    total,
    payeeEmail: options.payeeEmail,
    redirectUrl: options.redirectUrl,
    callbackUrl: options.callbackUrl,
    items: [
      {
        name: gatewayText(order.languageCode).additionalPaymentName(order.code, options.brandName),
        description: gatewayText(order.languageCode).additionalPaymentDescription(order.code),
        quantity: 1,
        unit: gatewayText(order.languageCode).unit,
        unitPrice: total,
        total,
      },
    ],
    payer: barionPayer(order),
  };
}

/** Fallback when a variant name is missing: Barion requires a non-empty item name. */
function itemName(name: string, languageCode: string): string {
  const trimmed = name.trim();

  if (trimmed !== "") {
    return trimmed;
  }

  return gatewayText(languageCode).productName;
}

/**
 * The gateway shows exactly the Items and Total we send — the items must
 * honestly sum to the transaction total: the order's lines after every
 * promotion (`proratedLinePriceWithTax` — the set discounts are item-level
 * promotions, absent from the undiscounted `linePriceWithTax`) plus a
 * shipping line (Vendure's `totalWithTax = subTotalWithTax + shippingWithTax`).
 */
export function barionStartRequest(
  order: BarionOrderSnapshot,
  options: {
    orderCode: string;
    attempt: number;
    payeeEmail: string;
    redirectUrl: string;
    callbackUrl: string;
  }
): BarionStartPaymentRequest {
  const items: BarionItem[] = order.lines.map((line) => {
    const total = toMajorUnits(line.proratedLinePriceWithTax, order.currencyCode);
    const unitPriceMinor =
      line.quantity > 0
        ? Math.round(line.proratedLinePriceWithTax / line.quantity)
        : line.proratedLinePriceWithTax;

    return {
      name: itemName(line.name, order.languageCode),
      description: lineItemDescription(line.description, order.code, order.languageCode),
      quantity: line.quantity,
      unit: gatewayText(order.languageCode).unit,
      unitPrice: toMajorUnits(unitPriceMinor, order.currencyCode),
      total,
    };
  });

  if (order.shippingWithTax > 0) {
    const shipping = toMajorUnits(order.shippingWithTax, order.currencyCode);

    items.push({
      ...shippingItem(order.languageCode),
      quantity: 1,
      unit: gatewayText(order.languageCode).unit,
      unitPrice: shipping,
      total: shipping,
    });
  }

  return {
    orderCode: options.orderCode,
    attempt: options.attempt,
    currencyCode: order.currencyCode,
    locale: barionLocale(order.languageCode),
    total: toMajorUnits(order.totalWithTax, order.currencyCode),
    payeeEmail: options.payeeEmail,
    redirectUrl: options.redirectUrl,
    callbackUrl: options.callbackUrl,
    items,
    payer: barionPayer(order),
  };
}

function barionPayer(order: BarionOrderSnapshot): BarionPayer | null {
  const customer = order.customer;

  if (!customer) {
    return null;
  }

  const shippingAddress = order.shippingAddress;

  if (!shippingAddress) {
    return {
      emailAddress: customer.emailAddress,
      fullName: customer.fullName,
      ...(customer.phoneNumber ? { phone: barionPhoneNumber(customer.phoneNumber) } : {}),
    };
  }

  return {
    emailAddress: customer.emailAddress,
    fullName: customer.fullName,
    ...(customer.phoneNumber ? { phone: barionPhoneNumber(customer.phoneNumber) } : {}),
    shippingAddress,
  };
}

/** Barion Locale (max 10 chars, `hu-HU`/`en-US`/`sk-SK` among the accepted values). */
export function barionLocale(languageCode: string): string {
  return BARION_LOCALES[gatewayLanguage(languageCode)];
}

/**
 * `PayerPhoneNumber` format 36701231234 — digits only, country code first, no
 * `+`, no leading zero (the local `06…` form becomes its international `36…`).
 */
export function barionPhoneNumber(raw: string): string | undefined {
  const digits = raw.replaceAll(/[^\d+]/g, "").replaceAll("+", "");

  if (!/^\d+$/.test(digits)) {
    return undefined;
  }

  if (digits.startsWith("00")) {
    return digits.slice(2) || undefined;
  }

  if (digits.startsWith("06")) {
    return `36${digits.slice(2)}`;
  }

  return digits || undefined;
}
