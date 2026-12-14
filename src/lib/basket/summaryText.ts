import {
  billingUsesOwnFields,
  type AddressValues,
  type BillingValues,
  type ContactValues,
} from "./checkoutValues";
import type { PaymentMethodId } from "./barion";
import { formatMoney } from "./money";
import type { Locale } from "@/lib/i18n";
import {
  requiresAddress,
  requiresPickupPoint,
  type PickupPoint,
  type ShippingQuote,
} from "./schemas";

export type T = (key: string, vars?: Record<string, unknown>) => string;

/** One labelled detail of a checkout step, as the review lists it. */
export interface DetailRow {
  label: string;
  value: string;
}

/** What the order charges for its delivery, next to the method's own price. */
export interface ShippingFee {
  listPrice: number;
  charged: number;
}

function present(value: string): boolean {
  return value.trim() !== "";
}

function joined(parts: readonly string[], separator: string): string {
  return parts.filter(present).join(separator);
}

function rows(entries: readonly DetailRow[]): DetailRow[] {
  return entries.filter((row) => present(row.value));
}

/** The delivery countries the shop serves, as the address rows name them. */
function countryLabel(country: string, t: T): string {
  if (country === "HU") {
    return t("checkout.countryHU");
  }

  if (country === "SK") {
    return t("checkout.countrySK");
  }

  return country;
}

function addressLine(address: AddressValues, t: T): string {
  const street = joined([address.street, address.houseNumber], " ");
  const locality = joined([address.postalCode, address.city], " ");

  if (street === "" && locality === "") {
    return "";
  }

  return joined([street, locality, countryLabel(address.country, t)], ", ");
}

export function contactRows(contact: ContactValues, t: T): DetailRow[] {
  return rows([
    { label: t("checkout.detail.name"), value: joined([contact.lastName, contact.firstName], " ") },
    { label: t("checkout.detail.email"), value: contact.email },
    { label: t("checkout.detail.phone"), value: contact.phone },
  ]);
}

/** The chosen pickup point as one review line: name, address, locality. */
export function pickupPointLine(point: PickupPoint): string {
  return joined(
    [
      point.name,
      joined([point.street, point.houseNumber ?? ""], " "),
      joined([point.zipCode, point.city], " "),
    ],
    ", "
  );
}

export function shippingRows(
  method: ShippingQuote | undefined,
  address: AddressValues,
  fee: ShippingFee,
  currencyCode: string,
  locale: Locale,
  t: T,
  point?: PickupPoint | null
): DetailRow[] {
  if (method === undefined) {
    return [];
  }

  const price =
    fee.listPrice > 0 && fee.charged === 0
      ? t("checkout.free")
      : formatMoney(fee.charged, currencyCode, locale);
  const delivery = [
    { label: t("checkout.detail.method"), value: method.name },
    { label: t("checkout.detail.fee"), value: price },
  ];

  if (requiresPickupPoint(method) && point !== undefined && point !== null) {
    delivery.push({ label: t("checkout.detail.pickupPoint"), value: pickupPointLine(point) });
  }

  if (!requiresAddress(method)) {
    return rows(delivery);
  }

  return rows([
    ...delivery,
    { label: t("checkout.detail.address"), value: addressLine(address, t) },
  ]);
}

export function billingRows(
  billing: BillingValues,
  method: ShippingQuote | undefined,
  t: T
): DetailRow[] {
  if (!billingUsesOwnFields(billing, method)) {
    return [{ label: t("checkout.detail.address"), value: t("checkout.sameAsShipping") }];
  }

  const own = rows([
    { label: t("checkout.detail.name"), value: billing.fullName },
    { label: t("checkout.detail.address"), value: addressLine(billing.address, t) },
  ]);

  if (own.length === 0) {
    return [{ label: t("checkout.detail.address"), value: t("checkout.noBilling") }];
  }

  return own;
}

/** The one-line form of a step's details, for the collapsed step summaries. */
export function summaryLine(details: readonly DetailRow[]): string {
  return details.map((row) => row.value).join(" · ");
}

export function paymentRows(
  payment: PaymentMethodId | undefined,
  arrangement: { deposit: string; remainder: string } | null,
  t: T
): DetailRow[] {
  const rowsList = [
    { label: t("checkout.payment.label"), value: t(`checkout.payment.${payment ?? "unchosen"}`) },
  ];

  if (arrangement !== null) {
    rowsList.push({
      label: t("checkout.payment.arrangement"),
      value: t("checkout.payment.depositDisclose", {
        deposit: arrangement.deposit,
        remainder: arrangement.remainder,
      }),
    });
  }

  return rows(rowsList);
}
