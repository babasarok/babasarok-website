/**
 * The Számlázz.hu payment reconciliation's pure decisions (docs/adr/0021
 * §5): what the IPN POST carries, which order and document it resolves to,
 * and what a fresh document state means for the order — the one decision
 * function behind the push channel (the IPN receiver) and the correctness
 * mechanism (the reconciliation sweep). Amounts are the re-queried
 * document's own; the POST body's are never acted on.
 */
import { z } from "zod";
import type { PaymentArrangement } from "../../shared/arrangement";
import { formatMoney } from "../../shared/currency";

/** The form fields of the IPN POST (docs/szamlazz-api.md §6.1); absence tolerated. */
const IpnBodySchema = z.object({
  szlahu_szamlaszam: z.string().min(1).max(100),
  szlahu_dijbekero_szama: z.string().max(100).optional(),
  szlahu_rendelesszam: z.string().max(64).optional(),
  szlahu_bruttovegosszeg: z.number().int().min(0).optional(),
  szlahu_kifizetettbrutto: z.number().int().min(0).optional(),
  szlahu_fizetesmod: z.string().max(50).optional(),
  szlahu_kifizdat: z.string().max(10).optional(),
});

export type IpnNotification = z.output<typeof IpnBodySchema>;

/**
 * Express's urlencoded body arrives as a string bag; amounts are accepted
 * only as whole HUF units because the IPN carries no currency field. An empty
 * or unknown-shaped body parses to nothing — the receiver logs and answers
 * 200 (any non-200 drops the IPN permanently).
 */
export function parseIpnBody(raw: unknown): IpnNotification | null {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }

  const candidate: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== "string") {
      continue;
    }

    if (key === "szlahu_bruttovegosszeg" || key === "szlahu_kifizetettbrutto") {
      const amount = integerOf(value);

      if (amount === undefined) {
        return null;
      }

      candidate[key] = amount;
      continue;
    }

    const text = value.trim();

    if (text !== "") {
      candidate[key] = text;
    }
  }

  const parsed = IpnBodySchema.safeParse(candidate);

  return parsed.success ? parsed.data : null;
}

export interface IpnCurrencyNoteInput {
  currencyCode: string;
  documentNumber: string;
  /** The order's settled/authorized payments total. */
  covered: number;
  total: number;
}

/**
 * The private note a non-HUF order's IPN leaves (no email): the push carries
 * no currency and bank transfer settles HUF orders only, so it is never
 * reconciled — the caller reaches this only with an uncovered order, and the
 * note says to check the order by hand.
 */
export function ipnCurrencyNote(input: IpnCurrencyNoteInput): string | null {
  if (input.currencyCode === "HUF") {
    return null;
  }

  const recorded = `${formatMoney(input.covered, input.currencyCode, "hu-HU")} / ${formatMoney(
    input.total,
    input.currencyCode,
    "hu-HU"
  )}`;

  return `Számlázz.hu fizetés-értesítés (IPN) érkezett a(z) ${input.documentNumber} dokumentumról, és nem lett egyeztetve: az IPN nem tartalmaz pénznemet, az átutalás pedig csak forint rendelésre jogosult, így egy ${input.currencyCode} rendelésen ez az értesítés nem hordozhat új fizetési információt. Hatás: ellenőrizd kézzel — a rendelésen nincs a teljes összegre rögzített fizetés (${recorded}); az IPN-ből fizetést nem rögzítettünk.`;
}

function integerOf(value: string): number | undefined {
  const parsed = Number(value);

  return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

/** The IssuedDocument slice the correlation reads. */
export interface IssuedDocumentSlice {
  orderCode: string;
  kind: string;
  documentNumber: string;
}

export type IpnCorrelation =
  | { kind: "unknown-order" }
  | { kind: "unissued-document" }
  | { kind: "ours"; documentNumber: string };

/**
 * Where the IPN resolves: our own document (by its number, or by the parent
 * díjbekérő of an auto-issued invoice), an order we know but a document we
 * didn't issue (the owner's manual ones — flagged, never acted on), or an
 * order we cannot name at all.
 */
export function correlateIpn(
  notification: IpnNotification,
  rows: IssuedDocumentSlice[],
  orderCodes: ReadonlySet<string>
): IpnCorrelation {
  const documentNumber = notification.szlahu_szamlaszam;
  const dijbekeroNumber = notification.szlahu_dijbekero_szama;

  if (rows.some((row) => row.documentNumber === documentNumber)) {
    return { kind: "ours", documentNumber };
  }

  if (dijbekeroNumber !== undefined && rows.some((row) => row.documentNumber === dijbekeroNumber)) {
    return { kind: "ours", documentNumber: dijbekeroNumber };
  }

  const orderNumber = notification.szlahu_rendelesszam;

  if (orderNumber !== undefined && orderCodes.has(orderNumber)) {
    return { kind: "unissued-document" };
  }

  return { kind: "unknown-order" };
}

/** Vendure's coverage rule: Error/Declined/Cancelled payments do not count. */
export function coveredTotal(payments: readonly { state: string; amount: number }[]): number {
  return payments
    .filter((payment) => COVERING_STATES.has(payment.state))
    .reduce((sum, payment) => sum + payment.amount, 0);
}

const COVERING_STATES = new Set(["Authorized", "Settled"]);

/**
 * The money already recorded on the order from one document: the covering
 * payments that carry its number (`szamlazzDocument` metadata, or the
 * transactionId the deposit recording stamps). The deficit states' recording
 * rides on it — a fresh document state means only the money not yet
 * recorded from that document.
 */
export function paymentsRecordedFrom(
  payments: ReadonlyArray<{
    state: string;
    amount: number;
    transactionId?: string | null;
    metadata?: Record<string, unknown> | null;
  }>,
  documentNumber: string
): number {
  return payments
    .filter((payment) => COVERING_STATES.has(payment.state))
    .filter(
      (payment) =>
        payment.metadata?.["szamlazzDocument"] === documentNumber ||
        payment.transactionId === documentNumber
    )
    .reduce((sum, payment) => sum + payment.amount, 0);
}

/** The `<tipus>` code of a végszámla — issued paid once the remainder is recorded. */
const VEGSZAMLA_TIPUS = "VS";

/** The `<tipus>` code of a díjbekérő — the only open demand in the deficit states. */
const DIJBEKERO_TIPUS = "D";

export type ReconciliationFlag = "partial-deposit" | "unpaid-deadline";

export type Reconciliation =
  | { kind: "none" }
  | { kind: "record-full"; amount: number; excess: number }
  | { kind: "record-deposit"; excess: number }
  | { kind: "recover-deposit-transition" }
  | { kind: "flag"; flag: ReconciliationFlag };

export interface ReconcileInput {
  /** The order's state (Order.state). */
  state: string;
  arrangement: PaymentArrangement;
  /** The order's settled/authorized payments total. */
  covered: number;
  /** The order's still-owed money (Vendure's own coverage rule, refunds netted). */
  deficit: number;
  total: number;
  /** The fresh document's cumulative paid amount (`<kifizetesek>` sum). */
  cumulative: number;
  /** The order's payments already recorded from this document. */
  documentPaid: number;
  /** The fresh document's type code (`<alap><tipus>`). */
  tipus: string;
  /** The fresh document's deadline has passed (`<fizh>` < today). */
  deadlinePassed: boolean;
}

/**
 * What a fresh document state means for the order. The coverage check is the
 * idempotency guard: cumulative amounts overwrite, never add — duplicates
 * collapse. A végszámla carries no news: it is issued paid after the GLS
 * delivery recorded the COD remainder (ADR 0021 §5, amended 2026-11-30).
 */
export function reconcileDocument(input: ReconcileInput): Reconciliation {
  if (input.tipus === VEGSZAMLA_TIPUS) {
    return { kind: "none" };
  }

  if (input.cumulative <= 0) {
    if (isPayableState(input.state) && input.deadlinePassed) {
      return { kind: "flag", flag: "unpaid-deadline" };
    }

    return { kind: "none" };
  }

  if (input.state === "ArrangingAdditionalPayment") {
    return additionalPaymentReconciliation(input);
  }

  if (input.state !== "ArrangingPayment") {
    return { kind: "none" };
  }

  const { arrangement } = input;

  if (arrangement.kind === "deposit") {
    return depositReconciliation(input, arrangement);
  }

  return fullReconciliation(input);
}

const PAYABLE_STATES = new Set(["ArrangingPayment", "ArrangingAdditionalPayment"]);

function isPayableState(state: string): boolean {
  return PAYABLE_STATES.has(state);
}

/**
 * The deficit states' documents (the order-lifecycle spec's routing): only a
 * díjbekérő is an open demand there — settlement documents' money is already
 * on the order — and the recording is per document: a fresh state carries the
 * money not yet recorded from that document, clamped to the order's deficit.
 */
function additionalPaymentReconciliation(input: ReconcileInput): Reconciliation {
  if (input.tipus !== DIJBEKERO_TIPUS) {
    return { kind: "none" };
  }

  const delta = input.cumulative - input.documentPaid;

  if (delta <= 0 || input.deficit <= 0) {
    return { kind: "none" };
  }

  const amount = Math.min(delta, input.deficit);

  return { kind: "record-full", amount, excess: delta - amount };
}

function depositReconciliation(
  input: ReconcileInput,
  arrangement: { kind: "deposit"; deposit: number }
): Reconciliation {
  if (input.covered >= arrangement.deposit) {
    if (input.covered >= input.cumulative) {
      // The deposit is recorded; only a crashed transition between the two
      // leaves the order in ArrangingPayment — recovery moves it on.
      return { kind: "recover-deposit-transition" };
    }

    return { kind: "none" };
  }

  if (input.cumulative >= arrangement.deposit) {
    return {
      kind: "record-deposit",
      excess: Math.max(0, input.cumulative - arrangement.deposit),
    };
  }

  return { kind: "flag", flag: "partial-deposit" };
}

function fullReconciliation(input: ReconcileInput): Reconciliation {
  if (input.covered >= input.cumulative) {
    return { kind: "none" };
  }

  const deficit = input.total - input.covered;
  const delta = input.cumulative - input.covered;

  if (delta > deficit) {
    return { kind: "record-full", amount: deficit, excess: delta - deficit };
  }

  return { kind: "record-full", amount: delta, excess: 0 };
}
