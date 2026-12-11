import type { GlsParcelStatus } from "./gls-client";

const HANDOVER_CODES: ReadonlySet<number> = new Set([1]);

const DELIVERED_CODES: ReadonlySet<number> = new Set([5, 54, 58, 92, 59]);

const PROBLEM_CODES: ReadonlySet<number> = new Set([16, 17, 20, 23, 40, 57, 401, 402, 404]);

/** The parcel waits at a pickup point (MyGLS doc 25.12.11: 55 delivered at the ParcelShop, 56 stored in the ParcelShop, 97 placed in a parcellocker). */
const ARRIVAL_CODES: ReadonlySet<number> = new Set([55, 56, 97]);

const RETURNED_CODES: ReadonlySet<number> = new Set([23, 40]);

const PRE_HANDOVER_CODES: ReadonlySet<number> = new Set([51, 86]);

export type GlsStatusAction =
  | { kind: "delivered" }
  | { kind: "problem"; status: GlsParcelStatus }
  | { kind: "arrival"; status: GlsParcelStatus }
  | { kind: "shipped" }
  | { kind: "none" };

export function unexpectedStatuses(statuses: readonly GlsParcelStatus[]): GlsParcelStatus[] {
  return statuses.filter((s) => !hasCode(PRE_HANDOVER_CODES, s.code));
}

export function isReturnedStatus(code: string): boolean {
  const numeric = parseStatusCode(code);
  return numeric !== null && RETURNED_CODES.has(numeric);
}

export function wasHandedOver(statuses: readonly GlsParcelStatus[]): boolean {
  return statuses.some((s) => hasCode(HANDOVER_CODES, s.code));
}

export function glsStatusDecision(statuses: readonly GlsParcelStatus[]): GlsStatusAction {
  const ordered = orderedByDate(statuses);
  const latest = ordered.at(-1);

  if (!latest) {
    return { kind: "none" };
  }

  if (hasCode(DELIVERED_CODES, latest.code)) {
    return { kind: "delivered" };
  }

  if (hasCode(PROBLEM_CODES, latest.code)) {
    return { kind: "problem", status: latest };
  }

  if (ordered.some((s) => hasCode(DELIVERED_CODES, s.code))) {
    return { kind: "delivered" };
  }

  const arrival = firstArrivalAfterLatestCritical(ordered);

  if (arrival) {
    return { kind: "arrival", status: arrival };
  }

  const latestProblem = ordered.findLast((s) => hasCode(PROBLEM_CODES, s.code));

  if (latestProblem) {
    return { kind: "problem", status: latestProblem };
  }

  if (ordered.some((s) => hasCode(HANDOVER_CODES, s.code))) {
    return { kind: "shipped" };
  }

  return { kind: "none" };
}

function hasCode(codes: ReadonlySet<number>, raw: string): boolean {
  const numeric = parseStatusCode(raw);
  return numeric !== null && codes.has(numeric);
}

/**
 * The first pickup-point arrival after the latest delivery/problem: an
 * earlier arrival the history later turned problematic (storage time
 * exceeded) is superseded by the problem — the parcel no longer waits.
 */
function firstArrivalAfterLatestCritical(
  ordered: readonly GlsParcelStatus[]
): GlsParcelStatus | undefined {
  const latestCritical = ordered.findLastIndex(
    (s) => hasCode(DELIVERED_CODES, s.code) || hasCode(PROBLEM_CODES, s.code)
  );

  return ordered.slice(latestCritical + 1).find((s) => hasCode(ARRIVAL_CODES, s.code));
}

function parseStatusCode(raw: string): number | null {
  const trimmed = raw.trim();

  if (!/^\d+$/.test(trimmed)) {
    return null;
  }

  return Number(trimmed);
}

/** Stable sort by status date; unparseable dates keep their original order. */
function orderedByDate(statuses: readonly GlsParcelStatus[]): GlsParcelStatus[] {
  return statuses
    .map((status, index) => ({ status, index }))
    .toSorted((a, b) => {
      const aDate = a.status.date;
      const bDate = b.status.date;

      if (aDate !== null && bDate !== null && aDate !== bDate) {
        return aDate - bDate;
      }

      return a.index - b.index;
    })
    .map(({ status }) => status);
}
