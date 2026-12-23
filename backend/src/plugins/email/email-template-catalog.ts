import { messages, type MessageLanguage } from "../../shared/messages";
import {
  SAMPLE_ORDER_CODE,
  additionalPaymentVars,
  barionAlertVars,
  codRemainderVars,
  glsArrivedVars,
  glsPollFailureVars,
  glsProblemVars,
  glsShippedVars,
  orderLinkVars,
  orderPlacedVars,
  postaOrderVars,
  szamlazzFlagVars,
  transferDetailsVars,
  type OrderPlacedConfig,
  type TemplateVars,
} from "./email-template-fixtures";

export interface EmailTemplateScenarioDefinition {
  id: string;
  label: string;
  subject: (language: MessageLanguage) => string;
  templateVars: (language: MessageLanguage) => TemplateVars;
}

export interface EmailTemplateDefinition {
  name: string;
  title: string;
  scenarios: readonly EmailTemplateScenarioDefinition[];
}

const DISCOUNTED_TOTAL = 31_300;
const FULL_TOTAL = 37_300;
const COD_TOTAL = 38_300;
const READY_MADE_PICKUP_TOTAL = 12_400;

const FULL_BANK_TRANSFER: OrderPlacedConfig = {
  shipping: "home",
  separateBilling: true,
  discounts: true,
  message: "Kérlek, ajándékcsomagolással add fel!",
  totalWithTax: DISCOUNTED_TOTAL,
  payment: "bank-transfer",
  transferReference: "DÍJ-2026-0042",
  transferInternational: true,
};

const UNISSUED_BANK_TRANSFER: OrderPlacedConfig = {
  shipping: "home",
  totalWithTax: FULL_TOTAL,
  payment: "bank-transfer",
  transferReference: null,
  transferInternational: false,
};

const BARION: OrderPlacedConfig = {
  shipping: "home",
  totalWithTax: FULL_TOTAL,
  payment: "barion",
};

const PICKUP_READY_MADE: OrderPlacedConfig = {
  shipping: "pickup",
  readyMadeOnly: true,
  totalWithTax: READY_MADE_PICKUP_TOTAL,
  payment: "barion",
};

const COD_BARION: OrderPlacedConfig = {
  shipping: "cod",
  totalWithTax: COD_TOTAL,
  payment: "barion",
};

const COD_BANK_TRANSFER: OrderPlacedConfig = {
  shipping: "cod",
  totalWithTax: COD_TOTAL,
  payment: "bank-transfer",
  transferReference: "DÍJ-2026-0043",
  transferInternational: true,
};

const COD_PAYMENT_PAGE: OrderPlacedConfig = {
  shipping: "cod",
  totalWithTax: COD_TOTAL,
  payment: null,
};

const PAYMENT_PAGE: OrderPlacedConfig = {
  shipping: "home",
  totalWithTax: FULL_TOTAL,
  payment: null,
};

const SAME_AS_DELIVERY: OrderPlacedConfig = {
  shipping: "home",
  totalWithTax: FULL_TOTAL,
  payment: null,
};

export const EMAIL_TEMPLATE_CATALOG: readonly EmailTemplateDefinition[] = [
  {
    name: "order-confirmation",
    title: "Rendelés visszaigazolás",
    scenarios: [
      {
        id: "bank-transfer",
        label: "Banki átutalás (díjbekérő)",
        subject: (language) => messages(language).orderConfirmationSubject(SAMPLE_ORDER_CODE),
        templateVars: (language) => orderPlacedVars(language, FULL_BANK_TRANSFER),
      },
      {
        id: "bank-transfer-unissued",
        label: "Banki átutalás (díjbekérő még nincs kiállítva)",
        subject: (language) => messages(language).orderConfirmationSubject(SAMPLE_ORDER_CODE),
        templateVars: (language) => orderPlacedVars(language, UNISSUED_BANK_TRANSFER),
      },
      {
        id: "barion",
        label: "Barion kártyás fizetés",
        subject: (language) => messages(language).orderConfirmationSubject(SAMPLE_ORDER_CODE),
        templateVars: (language) => orderPlacedVars(language, BARION),
      },
      {
        id: "barion-pickup-ready-made",
        label: "Barion — raktárkész termék, csomagpont",
        subject: (language) => messages(language).orderConfirmationSubject(SAMPLE_ORDER_CODE),
        templateVars: (language) => orderPlacedVars(language, PICKUP_READY_MADE),
      },
      {
        id: "cod-barion",
        label: "Utánvét előleggel — Barion",
        subject: (language) => messages(language).orderConfirmationSubject(SAMPLE_ORDER_CODE),
        templateVars: (language) => orderPlacedVars(language, COD_BARION),
      },
      {
        id: "cod-bank-transfer",
        label: "Utánvét előleggel — banki átutalás",
        subject: (language) => messages(language).orderConfirmationSubject(SAMPLE_ORDER_CODE),
        templateVars: (language) => orderPlacedVars(language, COD_BANK_TRANSFER),
      },
      {
        id: "cod-payment-page",
        label: "Utánvét előleggel — fizetési oldal",
        subject: (language) => messages(language).orderConfirmationSubject(SAMPLE_ORDER_CODE),
        templateVars: (language) => orderPlacedVars(language, COD_PAYMENT_PAGE),
      },
      {
        id: "payment-page",
        label: "Fizetési oldal (nincs kiválasztott mód)",
        subject: (language) => messages(language).orderConfirmationSubject(SAMPLE_ORDER_CODE),
        templateVars: (language) => orderPlacedVars(language, PAYMENT_PAGE),
      },
    ],
  },
  {
    name: "order-notification",
    title: "Új rendelés (tulajdonosnak)",
    scenarios: [
      {
        id: "full",
        label: "Teljes rendelés",
        subject: () => messages("hu").orderNotificationSubject(SAMPLE_ORDER_CODE),
        templateVars: () => orderPlacedVars("hu", FULL_BANK_TRANSFER),
      },
      {
        id: "pickup-ready-made",
        label: "Raktárkész termék, csomagpont",
        subject: () => messages("hu").orderNotificationSubject(SAMPLE_ORDER_CODE),
        templateVars: () => orderPlacedVars("hu", PICKUP_READY_MADE),
      },
      {
        id: "same-as-delivery",
        label: "Házhozszállítás (azonos számlázási cím)",
        subject: () => messages("hu").orderNotificationSubject(SAMPLE_ORDER_CODE),
        templateVars: () => orderPlacedVars("hu", SAME_AS_DELIVERY),
      },
    ],
  },
  {
    name: "gls-shipped",
    title: "GLS csomag feladva",
    scenarios: [
      {
        id: "home",
        label: "Házhozszállítás",
        subject: (language) => messages(language).glsShippedSubject(SAMPLE_ORDER_CODE),
        templateVars: (language) => glsShippedVars(language, "none"),
      },
      {
        id: "pickup-point",
        label: "Csomagpont",
        subject: (language) => messages(language).glsShippedSubject(SAMPLE_ORDER_CODE),
        templateVars: (language) => glsShippedVars(language, "shop"),
      },
    ],
  },
  {
    name: "gls-arrived",
    title: "GLS csomag átvehető",
    scenarios: [
      {
        id: "pickup-point",
        label: "Csomagpont",
        subject: (language) => messages(language).glsArrivedSubject(SAMPLE_ORDER_CODE),
        templateVars: () => glsArrivedVars("shop"),
      },
      {
        id: "parcel-locker",
        label: "Csomagautomata",
        subject: (language) => messages(language).glsArrivedSubject(SAMPLE_ORDER_CODE),
        templateVars: () => glsArrivedVars("locker"),
      },
    ],
  },
  {
    name: "gls-parcel-problem",
    title: "GLS csomagprobléma",
    scenarios: [
      {
        id: "problem",
        label: "Problémás csomag",
        subject: () => messages("hu").glsProblemSubject(SAMPLE_ORDER_CODE),
        templateVars: () => glsProblemVars(),
      },
    ],
  },
  {
    name: "gls-poll-failure",
    title: "GLS státusz-lekérdezési hiba",
    scenarios: [
      {
        id: "with-order",
        label: "Rendeléshez kötött hiba",
        subject: () => messages("hu").glsPollFailureSubject(SAMPLE_ORDER_CODE),
        templateVars: () => glsPollFailureVars(true),
      },
      {
        id: "without-order",
        label: "Kötegelt hiba (rendelés nélkül)",
        subject: () => messages("hu").glsPollFailureSubject(),
        templateVars: () => glsPollFailureVars(false),
      },
    ],
  },
  {
    name: "szamlazz-flag",
    title: "Számlázz.hu figyelmeztetés",
    scenarios: [
      {
        id: "flag",
        label: "Számlázási figyelmeztetés",
        subject: (language) => messages(language).szamlazzFlagSubject(SAMPLE_ORDER_CODE),
        templateVars: () => szamlazzFlagVars(),
      },
    ],
  },
  {
    name: "barion-alert",
    title: "Barion figyelmeztetés",
    scenarios: [
      {
        id: "alert",
        label: "Barion-fizetési figyelmeztetés",
        subject: (language) => messages(language).barionAlertSubject(SAMPLE_ORDER_CODE),
        templateVars: () => barionAlertVars(),
      },
    ],
  },
  {
    name: "transfer-details",
    title: "Utalási adatok",
    scenarios: [
      {
        id: "with-reference",
        label: "Díjbekérő hivatkozással, IBAN/SWIFT adatokkal",
        subject: (language) => messages(language).transferDetailsSubject(SAMPLE_ORDER_CODE),
        templateVars: (language) =>
          transferDetailsVars(language, {
            reference: "DÍJ-2026-0042",
            international: true,
          }),
      },
      {
        id: "without-reference",
        label: "Hivatkozás nélkül, IBAN/SWIFT nélkül",
        subject: (language) => messages(language).transferDetailsSubject(SAMPLE_ORDER_CODE),
        templateVars: (language) =>
          transferDetailsVars(language, { reference: null, international: false }),
      },
    ],
  },
  {
    name: "order-link",
    title: "Rendelés link",
    scenarios: [
      {
        id: "link",
        label: "Rendelés megnyitó link",
        subject: (language) => messages(language).orderLinkSubject(SAMPLE_ORDER_CODE),
        templateVars: (language) => orderLinkVars(language),
      },
    ],
  },
  {
    name: "additional-payment-required",
    title: "Kiegészítő fizetés szükséges",
    scenarios: [
      {
        id: "barion-and-transfer",
        label: "Barion és banki átutalás",
        subject: (language) => messages(language).additionalPaymentSubject(SAMPLE_ORDER_CODE),
        templateVars: (language) =>
          additionalPaymentVars(language, {
            barion: true,
            bankTransfer: true,
            deficit: 12_500,
          }),
      },
      {
        id: "transfer-only",
        label: "Csak banki átutalás",
        subject: (language) => messages(language).additionalPaymentSubject(SAMPLE_ORDER_CODE),
        templateVars: (language) =>
          additionalPaymentVars(language, {
            barion: false,
            bankTransfer: true,
            deficit: 6000,
          }),
      },
      {
        id: "barion-only",
        label: "Csak Barion",
        subject: (language) => messages(language).additionalPaymentSubject(SAMPLE_ORDER_CODE),
        templateVars: (language) =>
          additionalPaymentVars(language, {
            barion: true,
            bankTransfer: false,
            deficit: 6000,
          }),
      },
    ],
  },
  {
    name: "cod-remainder-updated",
    title: "Utánvét összeg frissült",
    scenarios: [
      {
        id: "remainder",
        label: "Frissített utánvét összeg",
        subject: (language) => messages(language).codRemainderSubject(SAMPLE_ORDER_CODE),
        templateVars: (language) => codRemainderVars(language),
      },
    ],
  },
  {
    name: "posta-order-notification",
    title: "Magyar Postás rendelés (tulajdonosnak)",
    scenarios: [
      {
        id: "order",
        label: "Magyar Postás rendelés",
        subject: () => messages("hu").postaOrderSubject(SAMPLE_ORDER_CODE),
        templateVars: () => postaOrderVars(),
      },
    ],
  },
];
