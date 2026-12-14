import type { MessageLanguage } from "../../shared/messages";

interface InvoiceText {
  /** The quantity unit (mennyisegiEgyseg) on every document line. */
  unit: string;
  shippingLineName: string;
  depositLineName: (orderCode: string, brandName: string) => string;
  /** The delta díjbekérő's one line: the deficit the buyer still owes. */
  deficitLineName: (orderCode: string, brandName: string) => string;
  refundLineName: (orderCode: string, brandName: string) => string;
  /** The positive helyesbítő's one line: the paid increase. */
  increaseLineName: (orderCode: string, brandName: string) => string;
}

/** The text we send onto a document, in the document's language (szamlaNyelve). */
export const INVOICE_TEXT = {
  hu: {
    unit: "db",
    shippingLineName: "Szállítás",
    depositLineName: (orderCode, brandName) => `Előleg — ${brandName} rendelés #${orderCode}`,
    deficitLineName: (orderCode, brandName) => `Pótfizetés — ${brandName} rendelés #${orderCode}`,
    refundLineName: (orderCode, brandName) => `Visszatérítés — ${brandName} rendelés #${orderCode}`,
    increaseLineName: (orderCode, brandName) =>
      `Kiegészítő felszámítás — ${brandName} rendelés #${orderCode}`,
  },
  en: {
    unit: "pcs",
    shippingLineName: "Shipping",
    depositLineName: (orderCode, brandName) => `Deposit — ${brandName} order #${orderCode}`,
    deficitLineName: (orderCode, brandName) =>
      `Additional payment — ${brandName} order #${orderCode}`,
    refundLineName: (orderCode, brandName) => `Refund — ${brandName} order #${orderCode}`,
    increaseLineName: (orderCode, brandName) =>
      `Additional charge — ${brandName} order #${orderCode}`,
  },
  sk: {
    unit: "ks",
    shippingLineName: "Doprava",
    depositLineName: (orderCode, brandName) => `Záloha — ${brandName} objednávka #${orderCode}`,
    deficitLineName: (orderCode, brandName) => `Doplatok — ${brandName} objednávka #${orderCode}`,
    refundLineName: (orderCode, brandName) =>
      `Vrátenie platby — ${brandName} objednávka #${orderCode}`,
    increaseLineName: (orderCode, brandName) => `Doplatok — ${brandName} objednávka #${orderCode}`,
  },
} as const satisfies Record<MessageLanguage, InvoiceText>;
