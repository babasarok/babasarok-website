import type { BrandIdentity } from "../../shared/brand";

export interface OrderEmailSettings {
  orderEmailFrom: string;
  ownerEmail: string;
  maintainerEmail: string | null;
  /** The brand of the order's origin domain: the templates' name/URL source. */
  brand: BrandIdentity;
}

export function maintainerCc(
  settings: Pick<OrderEmailSettings, "ownerEmail" | "maintainerEmail">
): { cc?: string } {
  const cc = settings.maintainerEmail;

  if (!cc || cc === settings.ownerEmail) {
    return {};
  }

  return { cc };
}

/** The domain of a From entry ("Babasarok <orders@babasarok.net>" or a bare address). */
export function emailFromDomainOf(entry: string): string | null {
  const address = entry.match(/<([^>]*)>/)?.[1] ?? entry;
  const at = address.lastIndexOf("@");

  if (at === -1) {
    return null;
  }

  return (
    address
      .slice(at + 1)
      .trim()
      .toLowerCase() || null
  );
}

/**
 * The sender for an order: the dashboard entry whose own address's domain
 * matches the order's origin domain — entries for domains outside the
 * deployment's allowed origins never match (an unverified domain cannot
 * send anyway) — with the env sender as the fallback.
 */
export function orderEmailFromFor(
  originDomain: string | null,
  froms: readonly string[],
  allowedDomains: readonly string[],
  fallback: string
): string {
  if (originDomain === null) {
    return fallback;
  }

  const known = allowedDomains.length === 0 ? null : new Set(allowedDomains);

  for (const entry of froms) {
    const domain = emailFromDomainOf(entry);

    if (domain !== originDomain) {
      continue;
    }

    if (known !== null && !known.has(domain)) {
      continue;
    }

    return entry;
  }

  return fallback;
}
