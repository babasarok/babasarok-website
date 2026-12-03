/**
 * The pure Barion decisions: the payment-state convergence plans, the
 * stored-minor-units → Barion-major-units conversion, and the Payment/Start
 * request builder (items, payer hints). No I/O — the service and the tests
 * share these.
 */
import type { ID } from "@vendure/core";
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

/** The slice of the order the settle plan reads: its money and its state machine position. */
export interface BarionReconcileOrder {
  id: ID;
  state: string;
  totalWithTax: number;
  payments: { state: string; amount: number; transactionId: string | null }[];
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
 * (the buyer paid twice); an order still in `ArrangingPayment` takes the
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

  if (coveredByPayments(order) || order.state === "DepositPaid") {
    return { kind: "notNeeded", orderState: order.state };
  }

  if (order.state !== "ArrangingPayment") {
    return { kind: "unrecordableState", orderState: order.state };
  }

  return { kind: "record", order, deposit: role === "deposit" };
}

/**
 * Barion amounts are major-unit decimals (HUF: zero decimal digits); Vendure
 * stores integers whose interpretation is defined by the money strategy's
 * precision (whole forints at precision 0). Precision-aware, never
 * HUF-hardcoded: at precision 2 (a future EUR channel) the stored cents
 * divide by 100.
 */
export function toBarionAmount(minorUnits: number, precision: number): number {
  return Number((minorUnits / 10 ** precision).toFixed(precision));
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

/** The shipping line's gateway name and description, in the order's language. */
function shippingItem(languageCode: string): { name: string; description: string } {
  if (barionLocale(languageCode) === "hu-HU") {
    return { name: "Szállítás", description: "Kiszállítás a megrendeléshez" };
  }

  return { name: "Shipping", description: "Delivery of your order" };
}

/** Measurement unit on the gateway's item lines (Hungarian: db, otherwise the English pcs). */
function itemUnit(languageCode: string): string {
  return barionLocale(languageCode) === "hu-HU" ? "db" : "pcs";
}

/**
 * The line's gateway description: its configuration summary, or — for a
 * ready-made product with none — the order reference (Barion requires one).
 */
function lineItemDescription(
  configText: string | null,
  orderCode: string,
  languageCode: string
): string {
  if (configText) {
    return configText.slice(0, MAX_ITEM_DESCRIPTION_LENGTH);
  }

  if (barionLocale(languageCode) === "hu-HU") {
    return `A(z) #${orderCode} rendelés tétele`;
  }

  return `Item of order #${orderCode}`;
}

/** The bare deposit line's gateway description (the field is required). */
function depositItemDescription(orderCode: string, languageCode: string): string {
  if (barionLocale(languageCode) === "hu-HU") {
    return `A(z) #${orderCode} rendelés előlege — a fennmaradó összeget a kézbesítéskor kell megfizetni.`;
  }

  return `The deposit for order #${orderCode} — the remainder is collected at delivery.`;
}

/**
 * The COD deposit's gateway line: a single bare deposit item — the gateway's
 * cardinal rule is what-you-see-is-what-you-pay, so no itemized order
 * context may suggest the items are today's charge (ADR 0021 §2).
 */
export function depositItemName(orderCode: string, languageCode: string): string {
  if (barionLocale(languageCode) === "hu-HU") {
    return `Előleg — Babasarok rendelés #${orderCode}`;
  }

  return `Deposit — Babasarok order #${orderCode}`;
}

/**
 * The deposit payment's request: total = the deposit, items = the one bare
 * deposit line; the payer hints ride along (3DS pass rate), the order's
 * lines and shipping do not.
 */
export function barionDepositStartRequest(
  order: BarionOrderSnapshot,
  deposit: number,
  precision: number,
  options: {
    orderCode: string;
    attempt: number;
    payeeEmail: string;
    redirectUrl: string;
    callbackUrl: string;
  }
): BarionStartPaymentRequest {
  const total = toBarionAmount(deposit, precision);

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
        name: depositItemName(order.code, order.languageCode),
        description: depositItemDescription(order.code, order.languageCode),
        quantity: 1,
        unit: itemUnit(order.languageCode),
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

  return barionLocale(languageCode) === "hu-HU" ? "Termék" : "Product";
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
  precision: number,
  options: {
    orderCode: string;
    attempt: number;
    payeeEmail: string;
    redirectUrl: string;
    callbackUrl: string;
  }
): BarionStartPaymentRequest {
  const items: BarionItem[] = order.lines.map((line) => {
    const total = toBarionAmount(line.proratedLinePriceWithTax, precision);

    return {
      name: itemName(line.name, order.languageCode),
      description: lineItemDescription(line.description, order.code, order.languageCode),
      quantity: line.quantity,
      unit: itemUnit(order.languageCode),
      unitPrice: line.quantity > 0 ? roundTo(total / line.quantity, precision) : total,
      total,
    };
  });

  if (order.shippingWithTax > 0) {
    const shipping = toBarionAmount(order.shippingWithTax, precision);

    items.push({
      ...shippingItem(order.languageCode),
      quantity: 1,
      unit: itemUnit(order.languageCode),
      unitPrice: shipping,
      total: shipping,
    });
  }

  return {
    orderCode: options.orderCode,
    attempt: options.attempt,
    currencyCode: order.currencyCode,
    locale: barionLocale(order.languageCode),
    total: toBarionAmount(order.totalWithTax, precision),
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

/** Barion Locale (max 10 chars, `hu-HU`/`en-US` among the accepted values). */
export function barionLocale(languageCode: string): string {
  if (languageCode.toLowerCase().startsWith("hu")) {
    return "hu-HU";
  }

  return "en-US";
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

function roundTo(value: number, precision: number): number {
  const factor = 10 ** precision;

  return Math.round(value * factor) / factor;
}
