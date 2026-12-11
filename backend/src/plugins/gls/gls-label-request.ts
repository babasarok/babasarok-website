import type { GlsAddress, GlsParcelRequest } from "./gls-client";
import type { PickupPointSnapshot } from "./gls-pickup-point";
import { formatMoney } from "../../shared/currency";

export const GLS_PREPAID_METHOD_CODE = "gls-elore-utalas";

export const GLS_CASH_ON_DELIVERY_METHOD_CODE = "gls-utanvet";

export const GLS_PICKUP_POINT_METHOD_CODE = "gls-csomagpont";

/** The EUR channel's Slovak home delivery (ADR 0022 M8): prepaid only, no COD. */
const GLS_SK_PREPAID_METHOD_CODE = "gls-sk-home";

export const GLS_HANDLER_CODE = "gls";

/** Every GLS method labels under the one Hungarian account — Slovakia included. */
const GLS_METHODS: ReadonlySet<string> = new Set([
  GLS_PREPAID_METHOD_CODE,
  GLS_CASH_ON_DELIVERY_METHOD_CODE,
  GLS_PICKUP_POINT_METHOD_CODE,
  GLS_SK_PREPAID_METHOD_CODE,
]);

const COVERING_PAYMENT_STATES = new Set(["Authorized", "Settled"]);

interface LabelAddress {
  fullName?: string | null;
  streetLine1?: string | null;
  streetLine2?: string | null;
  city?: string | null;
  postalCode?: string | null;
  countryCode?: string | null;
  phoneNumber?: string | null;
}

export interface LabelPayment {
  state: string;
  amount: number;
  refunds?: readonly { state: string; total: number }[];
}

export interface LabelOrder {
  code: string;
  currencyCode: string;
  totalWithTax: number;
  state: string;
  shippingMethodCode: string | undefined;
  /** The variant's arrangement deposit (0 = full prepay) — ADR 0021 §1. */
  deposit: number;
  shippingAddress: LabelAddress;
  /** The buyer's chosen pickup point (csomagpont orders); null when none is recorded. */
  pickupPoint: PickupPointSnapshot | null;
  /** The buyer's name composed from the customer (surname first), or undefined without one. */
  customerName: string | undefined;
  customerEmail: string | undefined;
  customerPhone: string | undefined;
  payments: readonly LabelPayment[];
  lines: readonly { id: string; quantity: number }[];
  fulfillments: readonly { handlerCode: string; state: string }[];
}

export interface RequestedLine {
  orderLineId: string;
  quantity: number;
}

export type LabelRequestResult =
  { ok: true; request: GlsParcelRequest } | { ok: false; reason: string };

/**
 * One GLS parcel per order: the label covers every line of the order, and a
 * second label is refused while a non-cancelled one exists (GLS itself
 * creates a new parcel on every request).
 */
export function glsLabelRequest(
  order: LabelOrder,
  requestedLines: readonly RequestedLine[],
  sender: GlsAddress
): LabelRequestResult {
  const method = order.shippingMethodCode;

  if (!method || !GLS_METHODS.has(method)) {
    return {
      ok: false,
      reason: `A(z) ${order.code} rendelés nem GLS-szállítású (${method ?? "nincs szállítási mód"}), ezért nem készülhet hozzá GLS-címke.`,
    };
  }

  if (
    order.fulfillments.some((f) => f.handlerCode === GLS_HANDLER_CODE && f.state !== "Cancelled")
  ) {
    return {
      ok: false,
      reason: `A(z) ${order.code} rendeléshez már készült GLS-címke. Új címke előtt sztornózd a meglévő teljesítést.`,
    };
  }

  if (!coversEveryLine(order.lines, requestedLines)) {
    return {
      ok: false,
      reason: `A GLS-címke a(z) ${order.code} rendelés összes tételét egy csomagban adja fel: a teljesítésbe minden tétel teljes mennyiségét vedd fel.`,
    };
  }

  if (method === GLS_PICKUP_POINT_METHOD_CODE) {
    return pickupPointLabelRequest(order, sender);
  }

  const delivery = deliveryAddress(order);

  if (!delivery.ok) {
    return {
      ok: false,
      reason: `A(z) ${order.code} rendelés szállítási címéből hiányzik: ${delivery.missing.join(", ")}.`,
    };
  }

  const request: GlsParcelRequest = {
    clientReference: order.code,
    content: order.code,
    pickupAddress: sender,
    deliveryAddress: delivery.address,
  };

  if (method !== GLS_CASH_ON_DELIVERY_METHOD_CODE) {
    return { ok: true, request };
  }

  // The deferred variant's promise is deposit-now, rest-at-handover: before
  // the deposit is recorded (the order rests in `ArrangingPayment`) the label
  // would collect the deposit too — refuse instead (ADR 0021 §4).
  if (order.deposit > 0 && order.state === "ArrangingPayment") {
    return {
      ok: false,
      reason: `A(z) ${order.code} utánvéti rendelés ${formatMoney(order.deposit, order.currencyCode, "hu-HU")} előlege még nincs rögzítve — a címke csak a rögzített előleg után készülhet, különben a futár az előleget is beszedné.`,
    };
  }

  const outstanding = outstandingTotal(order);

  if (outstanding <= 0) {
    return { ok: true, request };
  }

  return {
    ok: true,
    request: {
      ...request,
      cashOnDelivery: { amount: outstanding, reference: order.code, currency: order.currencyCode },
    },
  };
}

/**
 * The csomagpont parcel: GLS delivers to the recorded pickup point and the
 * buyer is only the contact — prepaid only, the label never collects cash.
 */
function pickupPointLabelRequest(order: LabelOrder, sender: GlsAddress): LabelRequestResult {
  const point = order.pickupPoint;

  if (!point) {
    return {
      ok: false,
      reason: `A(z) ${order.code} rendeléshez nincs rögzítve csomagpont, ezért nem készülhet hozzá GLS-címke.`,
    };
  }

  const id = text(point.id);
  const name = text(point.name);
  const street = text(point.street);
  const city = text(point.city);
  const zipCode = text(point.zipCode);
  const countryCode = text(point.countryCode);

  if (
    id === undefined ||
    name === undefined ||
    street === undefined ||
    city === undefined ||
    zipCode === undefined ||
    countryCode === undefined
  ) {
    const labelled: [string, string | undefined][] = [
      ["azonosító", id],
      ["név", name],
      ["utca", street],
      ["település", city],
      ["irányítószám", zipCode],
      ["ország", countryCode],
    ];

    return {
      ok: false,
      reason: `A(z) ${order.code} rendelés csomagpontjának adataiból hiányzik: ${labelled
        .filter(([, value]) => value === undefined)
        .map(([label]) => label)
        .join(", ")}.`,
    };
  }

  const contact = pointContact(order);

  if (!contact.ok) {
    return {
      ok: false,
      reason: `A(z) ${order.code} rendelés csomagponti kézbesítéséhez a vevő adataiból hiányzik: ${contact.missing.join(", ")}.`,
    };
  }

  return {
    ok: true,
    request: {
      clientReference: order.code,
      content: order.code,
      pickupAddress: sender,
      deliveryAddress: {
        name,
        street,
        houseNumber: point.houseNumber ?? undefined,
        houseNumberInfo: point.houseNumberInfo ?? undefined,
        city,
        zipCode,
        countryCode: countryCode.toUpperCase(),
        contactName: contact.name,
        contactPhone: contact.phone,
        contactEmail: text(order.customerEmail),
      },
      dropOffPointId: id,
    },
  };
}

/**
 * The buyer travels to the point, so the parcel's contact is the buyer: the
 * shipping address's recipient and phone when the order carries an address,
 * the customer's own details otherwise (point orders record none). PSD makes
 * the contact name and phone mandatory.
 */
function pointContact(
  order: LabelOrder
): { ok: true; name: string; phone: string } | { ok: false; missing: string[] } {
  const name = text(order.shippingAddress.fullName) ?? text(order.customerName);
  const phone = text(order.shippingAddress.phoneNumber) ?? text(order.customerPhone);

  if (name === undefined || phone === undefined) {
    const labelled: [string, string | undefined][] = [
      ["név", name],
      ["telefonszám", phone],
    ];

    return {
      ok: false,
      missing: labelled.filter(([, value]) => value === undefined).map(([label]) => label),
    };
  }

  return { ok: true, name, phone };
}

export function splitHouseNumber(value: string): {
  houseNumber?: string;
  houseNumberInfo?: string;
} {
  const trimmed = value.trim();
  const match = /^(\d+)\s*(.*)$/.exec(trimmed);

  if (trimmed === "") {
    return {};
  }

  if (!match || Number(match[1]) === 0) {
    return { houseNumberInfo: trimmed };
  }

  const rest = match[2].replace(/^[.\s]+/, "").trim();

  if (rest === "") {
    return { houseNumber: match[1] };
  }

  return { houseNumber: match[1], houseNumberInfo: rest };
}

function coversEveryLine(
  lines: LabelOrder["lines"],
  requestedLines: readonly RequestedLine[]
): boolean {
  const requested = new Map<string, number>();

  for (const line of requestedLines) {
    requested.set(line.orderLineId, (requested.get(line.orderLineId) ?? 0) + line.quantity);
  }

  return lines.every((line) => line.quantity === 0 || requested.get(line.id) === line.quantity);
}

function settledRefundTotal(payment: LabelPayment): number {
  return (payment.refunds ?? [])
    .filter((refund) => refund.state === "Settled")
    .reduce((sum, refund) => sum + Math.abs(refund.total), 0);
}

function coveredAmount(payments: LabelOrder["payments"]): number {
  return payments
    .filter((p) => COVERING_PAYMENT_STATES.has(p.state))
    .reduce((sum, p) => sum + Math.max(0, p.amount - settledRefundTotal(p)), 0);
}

/** The part of the order's gross total not covered by authorized/settled payments. */
export function outstandingTotal(order: Pick<LabelOrder, "totalWithTax" | "payments">): number {
  return order.totalWithTax - coveredAmount(order.payments);
}

type DeliveryAddressResult = { ok: true; address: GlsAddress } | { ok: false; missing: string[] };

function deliveryAddress(order: LabelOrder): DeliveryAddressResult {
  const a = order.shippingAddress;
  const name = text(a.fullName);
  const street = text(a.streetLine1);
  const city = text(a.city);
  const zipCode = text(a.postalCode);
  const countryCode = text(a.countryCode);

  if (
    name === undefined ||
    street === undefined ||
    city === undefined ||
    zipCode === undefined ||
    countryCode === undefined
  ) {
    const labelled: [string, string | undefined][] = [
      ["név", name],
      ["utca", street],
      ["település", city],
      ["irányítószám", zipCode],
      ["ország", countryCode],
    ];

    return {
      ok: false,
      missing: labelled.filter(([, value]) => value === undefined).map(([label]) => label),
    };
  }

  return {
    ok: true,
    address: {
      name,
      street,
      ...splitHouseNumber(a.streetLine2 ?? ""),
      city,
      zipCode,
      countryCode: countryCode.toUpperCase(),
      contactName: name,
      contactPhone: text(a.phoneNumber) ?? text(order.customerPhone),
      contactEmail: text(order.customerEmail),
    },
  };
}

function text(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();

  if (!trimmed) {
    return undefined;
  }

  return trimmed;
}
