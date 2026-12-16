/**
 * Text the server renders itself, one table per language: line detail labels
 * (shared with the site's basket rows) and order emails. Refusals are codes
 * (`shared/refusal.ts`) the site words from its own locale files (ADR 0015
 * decision 5).
 */
import { isLanguage, type Language } from "./languages";

export type MessageLanguage = Language;

const FALLBACK_LANGUAGE: MessageLanguage = "hu";

export function messageLanguage(languageCode: string): MessageLanguage {
  return isLanguage(languageCode) ? languageCode : FALLBACK_LANGUAGE;
}

/**
 * The language an order's own documents and buyer emails use: the checkout's
 * language, recorded server-side at the placement transition. Orders placed
 * before the record use the fallback language.
 */
export function orderLanguage(order: {
  customFields: { languageCode: string | null };
}): MessageLanguage {
  return messageLanguage(order.customFields.languageCode ?? FALLBACK_LANGUAGE);
}

const hu = {
  defaultProductName: (): string => "A termék",
  detailLength: (): string => "Hossz",
  detailCustom: (value: string): string => `Egyedi: ${value}`,
  detailToggleOff: (): string => "Nem",
  detailToggleOn: (): string => "Igen",
  deliveryFree: (): string => "ingyenes",
  productOrdinal: (number: number): string => `${number}. termék`,
  productionTime: (days: number): string =>
    days >= 7 && days % 7 === 0 ? `${days / 7} hét` : `${days} nap`,
  orderConfirmationSubject: (orderCode: string): string => `Köszönjük a rendelésed: ${orderCode}`,
  orderNotificationSubject: (orderCode: string): string => `Új rendelés: ${orderCode}`,
  orderLinkSubject: (orderCode: string): string => `A rendelésed megnyitható: ${orderCode}`,
  additionalPaymentSubject: (orderCode: string): string =>
    `Kiegészítő fizetés szükséges: ${orderCode}`,
  codRemainderSubject: (orderCode: string): string =>
    `Frissült a kézbesítéskor fizetendő összeg: ${orderCode}`,
  transferDetailsSubject: (orderCode: string): string =>
    `Utalási adatok a rendelésedhez: ${orderCode}`,
  glsShippedSubject: (orderCode: string): string => `Rendelésed úton van: ${orderCode}`,
  glsArrivedSubject: (orderCode: string): string => `Csomagod átvehető: ${orderCode}`,
  glsProblemSubject: (orderCode: string): string => `GLS-probléma a(z) ${orderCode} rendelésnél`,
  glsPollFailureSubject: (orderCode?: string): string =>
    orderCode
      ? `GLS státusz-lekérdezési hiba a(z) ${orderCode} rendelésnél`
      : "GLS státusz-lekérdezési hiba",
  szamlazzFlagSubject: (orderCode: string): string =>
    `Számlázz.hu-figyelmeztetés a(z) ${orderCode} rendelésnél`,
  barionAlertSubject: (orderCode: string): string =>
    `Barion-fizetés figyelmeztetés a(z) ${orderCode} rendelésnél`,
  postaOrderSubject: (orderCode: string): string => `Magyar Postás rendelés: ${orderCode}`,
};

type Messages = typeof hu;

const en: Messages = {
  defaultProductName: () => "The product",
  detailLength: () => "Length",
  detailCustom: (value) => `Custom: ${value}`,
  detailToggleOff: () => "No",
  detailToggleOn: () => "Yes",
  deliveryFree: () => "free",
  productOrdinal: (number) => `product ${number}`,
  productionTime: (days) => {
    if (days >= 7 && days % 7 === 0) {
      const weeks = days / 7;

      return weeks === 1 ? "1 week" : `${weeks} weeks`;
    }

    return days === 1 ? "1 day" : `${days} days`;
  },
  orderConfirmationSubject: (orderCode) => `Thank you for your order: ${orderCode}`,
  orderNotificationSubject: (orderCode) => `New order: ${orderCode}`,
  orderLinkSubject: (orderCode) => `Your order is ready to view: ${orderCode}`,
  additionalPaymentSubject: (orderCode) => `Additional payment required: ${orderCode}`,
  codRemainderSubject: (orderCode) => `Your cash-on-delivery amount has been updated: ${orderCode}`,
  transferDetailsSubject: (orderCode) => `Bank transfer details for your order: ${orderCode}`,
  glsShippedSubject: (orderCode) => `Your order is on its way: ${orderCode}`,
  glsArrivedSubject: (orderCode) => `Your parcel is ready for pickup: ${orderCode}`,
  glsProblemSubject: (orderCode) => `GLS problem with order ${orderCode}`,
  glsPollFailureSubject: (orderCode) =>
    orderCode ? `GLS status poll failure for order ${orderCode}` : "GLS status poll failure",
  szamlazzFlagSubject: (orderCode) => `Számlázz.hu attention for order ${orderCode}`,
  barionAlertSubject: (orderCode) => `Barion payment attention for order ${orderCode}`,
  postaOrderSubject: (orderCode) => `Magyar Posta order: ${orderCode}`,
};

const sk: Messages = {
  defaultProductName: () => "Produkt",
  detailLength: () => "Dĺžka",
  detailCustom: (value) => `Vlastné: ${value}`,
  detailToggleOff: () => "Nie",
  detailToggleOn: () => "Áno",
  deliveryFree: () => "zadarmo",
  productOrdinal: (number) => `${number}. produkt`,
  productionTime: (days) => {
    if (days >= 7 && days % 7 === 0) {
      const weeks = days / 7;

      return `${weeks} ${slovakPlural(weeks, "týždeň", "týždne", "týždňov")}`;
    }

    return `${days} ${slovakPlural(days, "deň", "dni", "dní")}`;
  },
  orderConfirmationSubject: (orderCode) => `Ďakujeme za vašu objednávku: ${orderCode}`,
  orderNotificationSubject: (orderCode) => `Nová objednávka: ${orderCode}`,
  orderLinkSubject: (orderCode) => `Vaša objednávka je pripravená na zobrazenie: ${orderCode}`,
  additionalPaymentSubject: (orderCode) => `Je potrebný doplatok: ${orderCode}`,
  codRemainderSubject: (orderCode) => `Suma na dobierku sa zmenila: ${orderCode}`,
  transferDetailsSubject: (orderCode) => `Platobné údaje k vašej objednávke: ${orderCode}`,
  glsShippedSubject: (orderCode) => `Vaša objednávka je na ceste: ${orderCode}`,
  glsArrivedSubject: (orderCode) => `Vaša zásielka je pripravená na vyzdvihnutie: ${orderCode}`,
  glsProblemSubject: (orderCode) => `Problém s GLS pri objednávke ${orderCode}`,
  glsPollFailureSubject: (orderCode) =>
    orderCode
      ? `Chyba načítania stavu GLS pri objednávke ${orderCode}`
      : "Chyba načítania stavu GLS",
  szamlazzFlagSubject: (orderCode) => `Upozornenie Számlázz.hu pri objednávke ${orderCode}`,
  barionAlertSubject: (orderCode) => `Upozornenie na platbu Barion pri objednávke ${orderCode}`,
  postaOrderSubject: (orderCode) => `Objednávka s Magyar Posta: ${orderCode}`,
};

function slovakPlural(count: number, one: string, few: string, many: string): string {
  if (count === 1) {
    return one;
  }

  if (count >= 2 && count <= 4) {
    return few;
  }

  return many;
}

const TABLE: Record<MessageLanguage, Messages> = { hu, en, sk };

export function messages(languageCode: string): Messages {
  return TABLE[messageLanguage(languageCode)];
}
