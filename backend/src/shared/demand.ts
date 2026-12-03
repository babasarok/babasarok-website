/**
 * The demand-document seam (ADR 0021 §6): each payment option declares what
 * demands the buyer's money when it cannot demand it itself. The Számlázz.hu
 * invoicing service consumes this — a díjbekérő exists iff the option is not
 * self-demanding; the Barion options pay through the gateway instead.
 */
export type DemandInstrument =
  | { kind: "gateway" }
  | {
      kind: "dijbekero";
      /** The document's payment-method line (free text). */ fizmod: string;
      deadlineDays: number;
    };
