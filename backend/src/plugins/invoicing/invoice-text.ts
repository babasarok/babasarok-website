import type { MessageLanguage } from "../../shared/messages";

interface InvoiceText {
  /** The quantity unit (mennyisegiEgyseg) on every document line. */
  unit: string;
  shippingLineName: string;
  depositLineName: (orderCode: string, brandName: string) => string;
  refundLineName: (orderCode: string, brandName: string) => string;
}

/** The text we send onto a document, in the document's language (szamlaNyelve). */
export const INVOICE_TEXT = {
  hu: {
    unit: "db",
    shippingLineName: "Szállítás",
    depositLineName: (orderCode, brandName) => `Előleg — ${brandName} rendelés #${orderCode}`,
    refundLineName: (orderCode, brandName) => `Visszatérítés — ${brandName} rendelés #${orderCode}`,
  },
  en: {
    unit: "pcs",
    shippingLineName: "Shipping",
    depositLineName: (orderCode, brandName) => `Deposit — ${brandName} order #${orderCode}`,
    refundLineName: (orderCode, brandName) => `Refund — ${brandName} order #${orderCode}`,
  },
  sk: {
    unit: "ks",
    shippingLineName: "Doprava",
    depositLineName: (orderCode, brandName) => `Záloha — ${brandName} objednávka #${orderCode}`,
    refundLineName: (orderCode, brandName) =>
      `Vrátenie platby — ${brandName} objednávka #${orderCode}`,
  },
} as const satisfies Record<MessageLanguage, InvoiceText>;
