import { describe, expect, it } from "vitest";
import { buildOrderMetadataView } from "./order-metadata";

describe("buildOrderMetadataView", () => {
  it("formats known order metadata values and trims the buyer message", () => {
    const view = buildOrderMetadataView({
      customFields: {
        message: "  Kérem rózsaszín szalaggal!  ",
        paymentChoice: "barion",
        languageCode: "hu",
        originDomain: "babasarok.net",
        vatMode: "aam",
      },
    });

    expect(view).toEqual({
      message: "Kérem rózsaszín szalaggal!",
      items: [
        { label: "Fizetési mód", value: "Barion" },
        { label: "Rendelés nyelve", value: "Magyar (hu)" },
        { label: "Rendelés domainje", value: "babasarok.net" },
        { label: "ÁFA mód (leadáskor)", value: "Alanyi adómentes (AAM)" },
      ],
    });
  });

  it("omits empty fields and falls back to raw values for unknown codes", () => {
    const view = buildOrderMetadataView({
      customFields: {
        message: "   ",
        paymentChoice: "bank-transfer",
        languageCode: "de",
        originDomain: null,
        vatMode: "standard",
      },
    });

    expect(view).toEqual({
      message: null,
      items: [
        { label: "Fizetési mód", value: "Banki átutalás" },
        { label: "Rendelés nyelve", value: "de" },
        { label: "ÁFA mód (leadáskor)", value: "ÁFA-s (27%)" },
      ],
    });
  });

  it("returns null when no metadata or message is present", () => {
    expect(buildOrderMetadataView({ customFields: {} })).toBeNull();
    expect(buildOrderMetadataView(null)).toBeNull();
  });
});
