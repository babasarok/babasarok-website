import { describe, expect, it } from "vitest";
import { TransferInstructionsSchema, transferRows } from "./transfer";

const INSTRUCTIONS = TransferInstructionsSchema.parse({
  beneficiary: "Koncsolné Halmi Noémi Mária",
  accountNumber: "10300002-10714839-49010016",
  iban: "HU91 1030 0002 1071 4839 4901 0016",
  swift: "MKKBHUHB",
  amount: 52_700,
  currencyCode: "HUF",
  reference: "D-BABW-46",
  deadline: "2026-12-10",
});

function values(rows: ReturnType<typeof transferRows>): Record<string, string> {
  return Object.fromEntries(rows.map((row) => [row.key, row.value.replaceAll(/\s/g, " ")]));
}

describe("transferRows", () => {
  it("shows the Hungarian buyer the domestic account, the amount, the reference and the deadline", () => {
    expect(values(transferRows(INSTRUCTIONS, "hu"))).toEqual({
      beneficiary: "Koncsolné Halmi Noémi Mária",
      accountNumber: "10300002-10714839-49010016",
      amount: "52 700 Ft",
      reference: "D-BABW-46",
      deadline: "2026. december 10.",
    });
  });

  it("leaves out the reference row before the díjbekérő exists", () => {
    const rows = transferRows({ ...INSTRUCTIONS, reference: null }, "hu");

    expect(rows.map((row) => row.key)).not.toContain("reference");
    expect(TransferInstructionsSchema.safeParse({ ...INSTRUCTIONS, reference: null }).success).toBe(
      true
    );
  });

  it("adds the IBAN and SWIFT on the English page", () => {
    const rows = values(transferRows(INSTRUCTIONS, "en"));

    expect(rows.iban).toBe("HU91 1030 0002 1071 4839 4901 0016");
    expect(rows.swift).toBe("MKKBHUHB");
    expect(rows.deadline).toBe("10 December 2026");
  });

  it("adds the IBAN and SWIFT on the Slovak page", () => {
    const rows = values(transferRows(INSTRUCTIONS, "sk"));

    expect(rows.iban).toBe("HU91 1030 0002 1071 4839 4901 0016");
    expect(rows.swift).toBe("MKKBHUHB");
    expect(rows.deadline).toBe("10. decembra 2026");
  });

  it("leaves out the abroad rows the owner did not enter", () => {
    const rows = transferRows({ ...INSTRUCTIONS, iban: null, swift: null }, "en");

    expect(rows.map((row) => row.key)).not.toContain("iban");
    expect(rows.map((row) => row.key)).not.toContain("swift");
  });

  it("refuses a malformed deadline from the API", () => {
    expect(
      TransferInstructionsSchema.safeParse({ ...INSTRUCTIONS, deadline: "soon" }).success
    ).toBe(false);
  });
});
