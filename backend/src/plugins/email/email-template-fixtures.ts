import { paymentArrangement } from "../../shared/arrangement";
import { getBrandIdentity } from "../../shared/brand";
import type { MessageLanguage } from "../../shared/messages";
import type { TransferInstructions } from "../bank-transfer/transfer-instructions";
import { transferEmailView } from "../bank-transfer/transfer-email-view";
import type { PickupPointSnapshot } from "../gls/gls-pickup-point";
import { orderPageEmailUrl, orderPageLinkUrl } from "../customer-orders/order-page-link";
import {
  depositView,
  emailProducts,
  formatMoney,
  orderEmailView,
  type EmailViewAddress,
  type EmailViewLine,
  type EmailViewOrder,
  type NativeLineContent,
} from "./order-email-view";

export type TemplateVars = Record<string, unknown>;

export const SAMPLE_ORDER_CODE = "A7K2M9Q4R8T3X6VP";

const SAMPLE_ACCESS_TOKEN = "sample-order-token";
const SAMPLE_PARCEL_NUMBER = "33512345678";
const SAMPLE_BRAND = getBrandIdentity("babasarok");
const SAMPLE_FROM_ADDRESS = "Babasarok <orders@babasarok.net>";
const ADMIN_BASE = "https://babasarok.net/dashboard";
const SAMPLE_ORDER_ID = "42";
const SAMPLE_VARIANT_ID = "108";
const MONEY = { currencyCode: "HUF" };

interface SampleCopy {
  pillowSet: string;
  blanket: string;
  size: string;
  fabric: string;
  cotton: string;
  name: string;
  color: string;
  colorValue: string;
  setDiscount: string;
  coupon: string;
}

const COPY: Record<MessageLanguage, SampleCopy> = {
  hu: {
    pillowSet: "Bébi ágynemű szett",
    blanket: "Bébi takaró",
    size: "Méret",
    fabric: "Anyag",
    cotton: "Pamut",
    name: "Felirat",
    color: "Szín",
    colorValue: "Bézs",
    setDiscount: "Szett kedvezmény",
    coupon: "Kosár emlékeztető",
  },
  en: {
    pillowSet: "Baby bedding set",
    blanket: "Baby blanket",
    size: "Size",
    fabric: "Material",
    cotton: "Cotton",
    name: "Name",
    color: "Colour",
    colorValue: "Beige",
    setDiscount: "Set discount",
    coupon: "Abandoned basket",
  },
  sk: {
    pillowSet: "Detská postieľková súprava",
    blanket: "Detská deka",
    size: "Veľkosť",
    fabric: "Materiál",
    cotton: "Bavlna",
    name: "Meno",
    color: "Farba",
    colorValue: "Béžová",
    setDiscount: "Zľava na súpravu",
    coupon: "Pripomienka košíka",
  },
};

const HOME_ADDRESS: EmailViewAddress = {
  fullName: "Kovács Anna",
  company: null,
  streetLine1: "Rózsa utca",
  streetLine2: "12.",
  postalCode: "3900",
  city: "Szerencs",
};

const BILLING_ADDRESS: EmailViewAddress = {
  fullName: "Kovács Anna",
  company: "Kézműves Kft.",
  streetLine1: "Ady Endre út",
  streetLine2: "4.",
  postalCode: "3900",
  city: "Szerencs",
};

const UNSET_ADDRESS: EmailViewAddress = {
  fullName: null,
  company: null,
  streetLine1: null,
  streetLine2: null,
  postalCode: null,
  city: null,
};

const PICKUP_LOCKER: PickupPointSnapshot = {
  id: "gls-locker-001",
  type: "parcel-locker",
  name: "Szerencs Csomagautomata",
  street: "Kossuth út",
  houseNumber: "5",
  houseNumberInfo: null,
  city: "Szerencs",
  zipCode: "3900",
  countryCode: "HU",
};

interface ShippingSpec {
  name: string;
  price: number;
  deposit: number;
  requiresPickupPoint: boolean;
}

const SHIPPING = {
  home: {
    name: "GLS házhozszállítás",
    price: 2500,
    deposit: 0,
    requiresPickupPoint: false,
  },
  cod: {
    name: "GLS házhozszállítás utánvéttel (előleg szükséges)",
    price: 3500,
    deposit: 6000,
    requiresPickupPoint: false,
  },
  pickup: {
    name: "GLS CsomagPont / Csomagautomata",
    price: 2500,
    deposit: 0,
    requiresPickupPoint: true,
  },
} satisfies Record<string, ShippingSpec>;

function commonVars(): TemplateVars {
  return { fromAddress: SAMPLE_FROM_ADDRESS, brand: SAMPLE_BRAND };
}

function adminOrderUrl(): string {
  return `${ADMIN_BASE}/orders/${SAMPLE_ORDER_ID}`;
}

function adminVariantUrl(variantId: string): string {
  return `${ADMIN_BASE}/product-variants/${variantId}`;
}

function trackingUrl(parcelNumber: string): string {
  return `https://gls-group.eu/HU/en/parcel-tracking?match=${parcelNumber}`;
}

function samplePaymentLink(language: MessageLanguage): string {
  const prefix = language === "en" ? "" : `/${language}`;

  return `https://babasarok.net${prefix}/orders/${SAMPLE_ORDER_CODE}?token=sample-payment-token`;
}

function pillowContent(language: MessageLanguage): NativeLineContent {
  const copy = COPY[language];

  return {
    title: copy.pillowSet,
    stocked: false,
    productionDays: 21,
    details: [
      { label: copy.size, value: "90 × 120 cm", depth: 0 },
      { label: copy.fabric, value: copy.cotton, depth: 1 },
      { label: copy.name, value: "Bence", depth: 0 },
    ],
  };
}

function blanketContent(language: MessageLanguage): NativeLineContent {
  const copy = COPY[language];

  return {
    title: copy.blanket,
    stocked: true,
    variantId: SAMPLE_VARIANT_ID,
    productionDays: 2,
    details: [{ label: copy.color, value: copy.colorValue, depth: 0 }],
  };
}

function setDiscount(
  language: MessageLanguage,
  amountWithTax: number
): EmailViewLine["discounts"][number] {
  return {
    adjustmentSource: "PROMOTION:1",
    type: "PROMOTION",
    description: COPY[language].setDiscount,
    amountWithTax,
  };
}

function couponDiscount(
  language: MessageLanguage,
  amountWithTax: number
): EmailViewLine["discounts"][number] {
  return {
    adjustmentSource: "PROMOTION:2",
    type: "DISTRIBUTED_ORDER_PROMOTION",
    description: COPY[language].coupon,
    amountWithTax,
  };
}

function sampleLines(
  language: MessageLanguage,
  readyMadeOnly: boolean,
  discounts: boolean
): { lines: EmailViewLine[]; content: NativeLineContent[] } {
  if (readyMadeOnly) {
    return {
      lines: [{ quantity: 1, discounts: [] }],
      content: [blanketContent(language)],
    };
  }

  const firstDiscounts = discounts ? [setDiscount(language, -2000)] : [];
  const secondDiscounts = discounts
    ? [setDiscount(language, -2000), couponDiscount(language, -1000)]
    : [];

  return {
    lines: [
      { quantity: 1, discounts: firstDiscounts },
      { quantity: 1, discounts: secondDiscounts },
    ],
    content: [pillowContent(language), blanketContent(language)],
  };
}

function transferInstructions(
  amount: number,
  reference: string | null,
  international: boolean
): TransferInstructions {
  return {
    beneficiary: "Babasarok Kft.",
    accountNumber: "11700000-00000000-00000000",
    iban: international ? "HU42 1170 0000 0000 0000 0000 0000" : null,
    swift: international ? "OTPVHUHB" : null,
    amount,
    currencyCode: "HUF",
    reference,
    deadline: "2026-12-31",
  };
}

export interface OrderPlacedConfig {
  shipping: "home" | "cod" | "pickup";
  readyMadeOnly?: boolean;
  separateBilling?: boolean;
  discounts?: boolean;
  message?: string;
  totalWithTax: number;
  payment: "barion" | "bank-transfer" | null;
  transferReference?: string | null;
  transferInternational?: boolean;
}

export function orderPlacedVars(
  language: MessageLanguage,
  config: OrderPlacedConfig
): TemplateVars {
  const shipping = SHIPPING[config.shipping];
  const sampled = sampleLines(language, config.readyMadeOnly ?? false, config.discounts ?? false);
  const shippingAddress = config.shipping === "pickup" ? UNSET_ADDRESS : HOME_ADDRESS;
  const billingAddress = config.separateBilling ? BILLING_ADDRESS : UNSET_ADDRESS;
  const taxNumber = config.separateBilling ? "12345678-2-05" : null;
  const orderView: EmailViewOrder = {
    currencyCode: "HUF",
    totalWithTax: config.totalWithTax,
    lines: sampled.lines,
    shippingLines: [
      {
        shippingMethod: {
          name: shipping.name,
          customFields: {
            requiresPickupPoint: shipping.requiresPickupPoint,
          },
        },
        priceWithTax: shipping.price,
        discountedPriceWithTax: shipping.price,
      },
    ],
    shippingAddress,
    billingAddress,
    customFields: {
      taxNumber,
      pickupPoint: config.shipping === "pickup" ? PICKUP_LOCKER : null,
    },
    promotions: config.discounts ? [{ id: 2, couponCode: "KOSAR10" }] : [],
  };
  const arrangementOrder = {
    totalWithTax: config.totalWithTax,
    shippingLines: [{ shippingMethod: { customFields: { deposit: shipping.deposit } } }],
  };
  const view = orderEmailView(orderView, sampled.content, MONEY, language, adminVariantUrl);
  const arrangement = paymentArrangement(arrangementOrder);
  const payable = arrangement.kind === "deposit" ? arrangement.deposit : config.totalWithTax;
  const transfer =
    config.payment === "bank-transfer"
      ? transferEmailView(
          transferInstructions(
            payable,
            config.transferReference ?? null,
            config.transferInternational ?? false
          ),
          MONEY,
          language
        )
      : undefined;
  const paymentLink = config.payment === "barion" ? samplePaymentLink(language) : undefined;
  const order = {
    code: SAMPLE_ORDER_CODE,
    customer: {
      firstName: "Anna",
      lastName: "Kovács",
      emailAddress: "anna.kovacs@example.hu",
      phoneNumber: "+36 30 123 4567",
    },
    customFields: {
      message: config.message ?? null,
      submissionTransactionId: "tx-2026-0042",
      termsAccepted: true,
    },
  };

  return {
    order,
    ...commonVars(),
    adminOrderUrl: adminOrderUrl(),
    deposit: depositView(arrangementOrder, MONEY, language),
    paidByBarion: config.payment === "barion",
    paidByTransfer: config.payment === "bank-transfer",
    paymentLink,
    orderLink: orderPageEmailUrl("babasarok.net", SAMPLE_ORDER_CODE, SAMPLE_ACCESS_TOKEN, language),
    transfer,
    ...view,
  };
}

interface PickupPointEmailView {
  address: string;
  isLocker: boolean;
}

function pickupPointEmailView(kind: "shop" | "locker"): PickupPointEmailView {
  if (kind === "shop") {
    return { address: "Szerencs Posta, Rákóczi út 80., Szerencs", isLocker: false };
  }

  return { address: "Szerencs Csomagautomata, Kossuth út 5., Szerencs", isLocker: true };
}

export function glsShippedVars(
  language: MessageLanguage,
  pickup: "none" | "shop" | "locker"
): TemplateVars {
  const sampled = sampleLines(language, false, false);

  return {
    orderCode: SAMPLE_ORDER_CODE,
    parcelNumber: SAMPLE_PARCEL_NUMBER,
    trackingUrl: trackingUrl(SAMPLE_PARCEL_NUMBER),
    products: emailProducts({ lines: sampled.lines }, sampled.content),
    pickupPoint: pickup === "none" ? null : pickupPointEmailView(pickup),
    ...commonVars(),
  };
}

export function glsArrivedVars(pickup: "shop" | "locker"): TemplateVars {
  return {
    orderCode: SAMPLE_ORDER_CODE,
    parcelNumber: SAMPLE_PARCEL_NUMBER,
    pickupPoint: pickupPointEmailView(pickup),
    ...commonVars(),
  };
}

export function glsProblemVars(): TemplateVars {
  return {
    orderCode: SAMPLE_ORDER_CODE,
    parcelNumber: SAMPLE_PARCEL_NUMBER,
    statusCode: "99",
    statusDescription: "A csomag sérült állapotban érkezett.",
    adminOrderUrl: adminOrderUrl(),
    ...commonVars(),
  };
}

export function glsPollFailureVars(withOrder: boolean): TemplateVars {
  if (!withOrder) {
    return {
      orderCode: "",
      parcelNumber: "",
      detail: "A GLS státusz-lekérdezés sorozatban többször sikertelen volt: 502 Bad Gateway.",
      adminUrl: `${ADMIN_BASE}/orders`,
      ...commonVars(),
    };
  }

  return {
    orderCode: SAMPLE_ORDER_CODE,
    parcelNumber: SAMPLE_PARCEL_NUMBER,
    detail: "A GLS státusz-lekérdezés 3 egymást követő kísérletben hibázott: timeout.",
    adminUrl: adminOrderUrl(),
    ...commonVars(),
  };
}

export function szamlazzFlagVars(): TemplateVars {
  return {
    orderCode: SAMPLE_ORDER_CODE,
    detail:
      "A Számlázz.hu számla kiállítása nem sikerült.\n" +
      "Ellenőrizd az adószámot és a számla adatait, majd próbáld újra.",
    adminOrderUrl: adminOrderUrl(),
    ...commonVars(),
  };
}

export function barionAlertVars(): TemplateVars {
  return {
    orderCode: SAMPLE_ORDER_CODE,
    detail:
      "A Barion-fizetés visszaigazolása eltért a rendelés adataitól.\n" +
      "Ellenőrizd a tranzakciót a Barionban, és szükség esetén jegyezd fel a rendeléshez.",
    adminOrderUrl: adminOrderUrl(),
    ...commonVars(),
  };
}

export function transferDetailsVars(
  language: MessageLanguage,
  options: { reference: string | null; international: boolean }
): TemplateVars {
  return {
    orderCode: SAMPLE_ORDER_CODE,
    transfer: transferEmailView(
      transferInstructions(31_300, options.reference, options.international),
      MONEY,
      language
    ),
    ...commonVars(),
  };
}

export function orderLinkVars(language: MessageLanguage): TemplateVars {
  return {
    orderCode: SAMPLE_ORDER_CODE,
    orderLink: orderPageLinkUrl("babasarok.net", SAMPLE_ORDER_CODE, SAMPLE_ACCESS_TOKEN, language),
    ...commonVars(),
  };
}

export function additionalPaymentVars(
  language: MessageLanguage,
  options: { barion: boolean; bankTransfer: boolean; deficit: number }
): TemplateVars {
  return {
    orderCode: SAMPLE_ORDER_CODE,
    deficit: formatMoney(options.deficit, MONEY, language),
    bankTransfer: options.bankTransfer,
    barion: options.barion,
    orderLink: orderPageEmailUrl("babasarok.net", SAMPLE_ORDER_CODE, SAMPLE_ACCESS_TOKEN, language),
    ...commonVars(),
  };
}

export function codRemainderVars(language: MessageLanguage): TemplateVars {
  return {
    orderCode: SAMPLE_ORDER_CODE,
    remainder: formatMoney(6000, MONEY, language),
    orderLink: orderPageEmailUrl("babasarok.net", SAMPLE_ORDER_CODE, SAMPLE_ACCESS_TOKEN, language),
    ...commonVars(),
  };
}

export function postaOrderVars(): TemplateVars {
  return {
    orderCode: SAMPLE_ORDER_CODE,
    buyerName: "Kovács Anna",
    buyerEmail: "anna.kovacs@example.hu",
    methodName: "Magyar Posta házhozszállítás",
    shippingPrice: formatMoney(10_000, MONEY, "hu"),
    orderTotal: formatMoney(37_300, MONEY, "hu"),
    adminOrderUrl: adminOrderUrl(),
    ...commonVars(),
  };
}
