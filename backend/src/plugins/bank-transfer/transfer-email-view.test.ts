import { describe, expect, it } from "vitest";
import { transferEmailView } from "./transfer-email-view";

const INSTRUCTIONS = {
  beneficiary: "Koncsolné Halmi Noémi Mária",
  accountNumber: "10300002-10714839-49010016",
  iban: "HU91 1030 0002 1071 4839 4901 0016",
  swift: "MKKBHUHB",
  amount: 52_700,
  currencyCode: "HUF",
  reference: "D-BABW-46",
  deadline: "2026-12-10",
};

const HUF = { currencyCode: "HUF" };

describe("transferEmailView", () => {
  it("words the Hungarian table with the domestic account only", () => {
    const view = transferEmailView(INSTRUCTIONS, HUF, "hu");

    expect(view.iban).toBeUndefined();
    expect(view.swift).toBeUndefined();
    expect(view.amount.replaceAll(/\s/g, " ")).toBe("52 700 Ft");
    expect(view.deadline).toBe("2026. december 10.");
    expect(view.reference).toBe("D-BABW-46");
  });

  it("passes a missing díjbekérő number through as null", () => {
    expect(transferEmailView({ ...INSTRUCTIONS, reference: null }, HUF, "hu").reference).toBeNull();
  });

  it("adds the IBAN and SWIFT for the English buyer, who may pay from abroad", () => {
    const view = transferEmailView(INSTRUCTIONS, HUF, "en");

    expect(view.iban).toBe("HU91 1030 0002 1071 4839 4901 0016");
    expect(view.swift).toBe("MKKBHUHB");
    expect(view.deadline).toBe("10 December 2026");
  });

  it("adds the IBAN and SWIFT for the Slovak buyer, who pays from abroad", () => {
    const view = transferEmailView(INSTRUCTIONS, HUF, "sk");

    expect(view.iban).toBe("HU91 1030 0002 1071 4839 4901 0016");
    expect(view.swift).toBe("MKKBHUHB");
    expect(view.deadline).toBe("10. decembra 2026");
  });

  it("formats EUR cents with two digits", () => {
    const view = transferEmailView(
      { ...INSTRUCTIONS, amount: 1999 },
      { currencyCode: "EUR" },
      "en"
    );

    expect(view.amount).toBe("€19.99");
  });
});
