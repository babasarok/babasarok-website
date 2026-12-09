import type { GlsParcelStatus } from "./gls-client";

const HANDOVER_CODES: ReadonlySet<number> = new Set([1]);

const DELIVERED_CODES: ReadonlySet<number> = new Set([5, 54, 58, 92]);

const PROBLEM_CODES: ReadonlySet<number> = new Set([16, 17, 20, 23, 40]);

const RETURNED_CODES: ReadonlySet<number> = new Set([23, 40]);

const PRE_HANDOVER_CODES: ReadonlySet<number> = new Set([51, 86]);

export type GlsStatusAction =
  | { kind: "delivered" }
  | { kind: "problem"; status: GlsParcelStatus }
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
