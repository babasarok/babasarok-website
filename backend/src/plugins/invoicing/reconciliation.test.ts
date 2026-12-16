import { describe, expect, it } from "vitest";
import {
  correlateIpn,
  coveredTotal,
  ipnCurrencyNote,
  parseIpnBody,
  reconcileDocument,
  type IssuedDocumentSlice,
} from "./reconciliation";

const form = (values: Record<string, string>): Record<string, unknown> => values;

const DIJBEKERO_ROW: IssuedDocumentSlice = {
  orderCode: "BABASAROK-1",
  kind: "dijbekero",
  documentNumber: "BAB-2026-1",
};

describe("parseIpnBody", () => {
  it("parses the form-encoded fields and the decimal string amounts", () => {
    const notification = parseIpnBody(
      form({
        szlahu_szamlaszam: "BAB-2026-1",
        szlahu_rendelesszam: "BABASAROK-1",
        szlahu_bruttovegosszeg: "15000",
        szlahu_kifizetettbrutto: "6000",
        szlahu_fizetesmod: "átutalás",
        szlahu_kifizdat: "2026-11-28",
      })
    );

    expect(notification).toEqual({
      szlahu_szamlaszam: "BAB-2026-1",
      szlahu_rendelesszam: "BABASAROK-1",
      szlahu_bruttovegosszeg: 15_000,
      szlahu_kifizetettbrutto: 6000,
      szlahu_fizetesmod: "átutalás",
      szlahu_kifizdat: "2026-11-28",
    });
  });

  it("tolerates absent and empty fields", () => {
    const notification = parseIpnBody(
      form({ szlahu_szamlaszam: "BAB-2026-1", szlahu_dijbekero_szama: "", szlahu_kifizdat: "" })
    );

    expect(notification).toEqual({ szlahu_szamlaszam: "BAB-2026-1" });
  });

  it("answers null for a garbage body", () => {
    expect(parseIpnBody(form({ foo: "bar" }))).toBeNull();
    expect(parseIpnBody(null)).toBeNull();
    expect(parseIpnBody(form({ szlahu_szamlaszam: "" }))).toBeNull();
  });

  it("refuses malformed and fractional amount fields instead of silently dropping them", () => {
    expect(
      parseIpnBody(
        form({ szlahu_szamlaszam: "BAB-2026-1", szlahu_kifizetettbrutto: "not-a-number" })
      )
    ).toBeNull();
    expect(
      parseIpnBody(form({ szlahu_szamlaszam: "BAB-2026-1", szlahu_kifizetettbrutto: "60.25" }))
    ).toBeNull();
  });
});

describe("ipnCurrencyNote", () => {
  const covered = 1_500_000;

  it("notes nothing for HUF: the IPN reconciles normally", () => {
    expect(
      ipnCurrencyNote({
        currencyCode: "HUF",
        documentNumber: "BAB-2026-1",
        covered,
        total: covered,
      })
    ).toBeNull();
  });

  it("explains the refusal and points at manual review for an uncovered order", () => {
    const note = ipnCurrencyNote({
      currencyCode: "EUR",
      documentNumber: "BABW-2026-5",
      covered: 0,
      total: 1999,
    });

    expect(note).toContain("BABW-2026-5");
    expect(note).toContain("nem tartalmaz pénznemet");
    expect(note).toContain("ellenőrizd kézzel");
  });

  it("reads the recorded and owed amounts in the order's currency", () => {
    const note = ipnCurrencyNote({
      currencyCode: "EUR",
      documentNumber: "BABW-2026-5",
      covered: 100,
      total: 1999,
    });

    expect(note).toContain("1,00");
    expect(note).toContain("19,99");
  });
});

describe("correlateIpn", () => {
  const orderCodes = new Set(["BABASAROK-1"]);

  it("resolves our document by its number", () => {
    expect(
      correlateIpn(
        {
          szlahu_szamlaszam: "BAB-2026-1",
          szlahu_rendelesszam: "BABASAROK-1",
        },
        [DIJBEKERO_ROW],
        orderCodes
      )
    ).toEqual({ kind: "ours", documentNumber: "BAB-2026-1" });
  });

  it("resolves an auto-issued invoice through the parent díjbekérő", () => {
    expect(
      correlateIpn(
        {
          szlahu_szamlaszam: "BAB-2026-99",
          szlahu_dijbekero_szama: "BAB-2026-1",
          szlahu_rendelesszam: "BABASAROK-1",
        },
        [DIJBEKERO_ROW],
        orderCodes
      )
    ).toEqual({ kind: "ours", documentNumber: "BAB-2026-1" });
  });

  it("flags a document we didn't issue on an order we know", () => {
    expect(
      correlateIpn(
        { szlahu_szamlaszam: "TULAJ-2026-5", szlahu_rendelesszam: "BABASAROK-1" },
        [DIJBEKERO_ROW],
        orderCodes
      )
    ).toEqual({ kind: "unissued-document" });
  });

  it("answers unknown-order for a document no order names", () => {
    expect(
      correlateIpn({ szlahu_szamlaszam: "TULAJ-2026-5" }, [DIJBEKERO_ROW], orderCodes)
    ).toEqual({ kind: "unknown-order" });
  });
});

describe("coveredTotal", () => {
  it("counts only Authorized and Settled payments", () => {
    expect(
      coveredTotal([
        { state: "Settled", amount: 6000 },
        { state: "Authorized", amount: 500 },
        { state: "Declined", amount: 10_000 },
        { state: "Error", amount: 10_000 },
        { state: "Cancelled", amount: 10_000 },
      ])
    ).toBe(6500);
  });
});

describe("reconcileDocument", () => {
  const full = {
    state: "ArrangingPayment",
    arrangement: { kind: "full" },
    covered: 0,
    deficit: 15_000,
    total: 15_000,
    documentPaid: 0,
    tipus: "D",
    deadlinePassed: false,
  } as const;

  it("records the cumulative delta on a full-prepay díjbekérő", () => {
    expect(reconcileDocument({ ...full, cumulative: 15_000 })).toEqual({
      kind: "record-full",
      amount: 15_000,
      excess: 0,
    });
  });

  it("records a partial arrival and converges on the later IPN", () => {
    expect(reconcileDocument({ ...full, cumulative: 6000 })).toEqual({
      kind: "record-full",
      amount: 6000,
      excess: 0,
    });

    expect(
      reconcileDocument({
        ...full,
        covered: 6000,
        cumulative: 15_000,
      })
    ).toEqual({ kind: "record-full", amount: 9000, excess: 0 });
  });

  it("never records twice: a covered cumulative is a no-op", () => {
    expect(
      reconcileDocument({ ...full, covered: 15_000, cumulative: 15_000, state: "PaymentSettled" })
    ).toEqual({ kind: "none" });
  });

  it("clamps an overpaid document to the deficit and names the excess", () => {
    expect(reconcileDocument({ ...full, cumulative: 15_500 })).toEqual({
      kind: "record-full",
      amount: 15_000,
      excess: 500,
    });
  });

  it("routes the deposit branch through the shared deposit recording", () => {
    const deposit = {
      ...full,
      arrangement: { kind: "deposit", deposit: 6000 },
      total: 15_000,
      tipus: "D",
    } as const;

    expect(reconcileDocument({ ...deposit, cumulative: 6000 })).toEqual({
      kind: "record-deposit",
      excess: 0,
    });

    expect(reconcileDocument({ ...deposit, cumulative: 15_000 })).toEqual({
      kind: "record-deposit",
      excess: 9000,
    });

    expect(reconcileDocument({ ...deposit, cumulative: 2000 })).toEqual({
      kind: "flag",
      flag: "partial-deposit",
    });

    expect(reconcileDocument({ ...deposit, covered: 6000, cumulative: 6000 })).toEqual({
      kind: "recover-deposit-transition",
    });
  });

  it("takes no action on a végszámla: it is issued paid once the GLS delivery recorded the remainder", () => {
    expect(
      reconcileDocument({
        ...full,
        state: "PaymentSettled",
        covered: 15_000,
        cumulative: 15_000,
        tipus: "VS",
      })
    ).toEqual({ kind: "none" });
  });

  it("flags a deadline-passed unpaid document (the sweep's view)", () => {
    expect(reconcileDocument({ ...full, cumulative: 0, deadlinePassed: true })).toEqual({
      kind: "flag",
      flag: "unpaid-deadline",
    });

    expect(reconcileDocument({ ...full, cumulative: 0, deadlinePassed: false })).toEqual({
      kind: "none",
    });
  });

  it("ignores documents on orders where money can no longer be recorded", () => {
    expect(reconcileDocument({ ...full, state: "Cancelled", cumulative: 5000 })).toEqual({
      kind: "none",
    });
  });
});

describe("reconcileDocument in ArrangingAdditionalPayment", () => {
  const deficit = {
    state: "ArrangingAdditionalPayment",
    arrangement: { kind: "full" },
    covered: 25_000,
    deficit: 5000,
    total: 30_000,
    documentPaid: 0,
    tipus: "D",
    deadlinePassed: false,
  } as const;

  it("records a delta díjbekérő's arrival against the document's own payments, clamped to the deficit", () => {
    expect(reconcileDocument({ ...deficit, cumulative: 5000 })).toEqual({
      kind: "record-full",
      amount: 5000,
      excess: 0,
    });
  });

  it("adds a partial arrival's rest on the next IPN or sweep", () => {
    expect(reconcileDocument({ ...deficit, cumulative: 2000 })).toEqual({
      kind: "record-full",
      amount: 2000,
      excess: 0,
    });

    expect(reconcileDocument({ ...deficit, documentPaid: 2000, cumulative: 5000 })).toEqual({
      kind: "record-full",
      amount: 3000,
      excess: 0,
    });
  });

  it("clamps an overpaid delta díjbekérő to the deficit and names the excess", () => {
    expect(reconcileDocument({ ...deficit, cumulative: 6000 })).toEqual({
      kind: "record-full",
      amount: 5000,
      excess: 1000,
    });
  });

  it("never records from the already-paid original díjbekérő", () => {
    expect(
      reconcileDocument({
        ...deficit,
        arrangement: { kind: "deposit", deposit: 6000 },
        covered: 6000,
        deficit: 7300,
        total: 13_300,
        documentPaid: 6000,
        cumulative: 6000,
      })
    ).toEqual({ kind: "none" });
  });

  it("records money beyond the recorded deposit on the original díjbekérő, clamped", () => {
    expect(
      reconcileDocument({
        ...deficit,
        arrangement: { kind: "deposit", deposit: 6000 },
        covered: 6000,
        deficit: 7300,
        total: 13_300,
        documentPaid: 6000,
        cumulative: 10_000,
      })
    ).toEqual({ kind: "record-full", amount: 4000, excess: 0 });
  });

  it("takes no action on settlement documents: their money is already on the order", () => {
    expect(reconcileDocument({ ...deficit, tipus: "SZ", cumulative: 25_000 })).toEqual({
      kind: "none",
    });

    expect(reconcileDocument({ ...deficit, tipus: "ES", cumulative: 6000 })).toEqual({
      kind: "none",
    });
  });

  it("flags a deadline-passed unpaid delta díjbekérő", () => {
    expect(reconcileDocument({ ...deficit, cumulative: 0, deadlinePassed: true })).toEqual({
      kind: "flag",
      flag: "unpaid-deadline",
    });
  });
});
