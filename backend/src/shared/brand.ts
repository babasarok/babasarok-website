/**
 * The site's brands, one per serving domain (ADR 0022, decision 12): both
 * domains serve the same build, and every brand-owned string switches on the
 * hostname — on the site per request, in the backend per order (the order's
 * recorded `originDomain` drives the email bodies, the senders' domain match
 * and the Barion/invoice item names).
 *
 * This is the single source of the brand *data*; the site's `src/lib/brand.ts`
 * adds the asset imports (logos, favicons) on top. The brand is deliberately
 * not in Tina: it changes rarely and its assets are repo files. What stays
 * per-locale in Tina (menus, contact, description, social, title separator/
 * addition) is shared by both brands. The legal trader disclosed on the
 * privacy page does not switch — ADR 0022's legal floor keeps the Hungarian
 * company named on both domains.
 */

export type BrandId = "babasarok" | "bellacot";

export interface BrandIdentity {
  id: BrandId;
  name: string;
  /** The serving domain, `www.`-less (matches the order's `originDomain`). */
  domain: string;
  /** The brand's site origin, no trailing slash. */
  url: string;
  themeColor: string;
  copyright: string;
}

export const brands: Record<BrandId, BrandIdentity> = {
  babasarok: {
    id: "babasarok",
    name: "Babasarok",
    domain: "babasarok.net",
    url: "https://babasarok.net",
    themeColor: "#F1D3B2",
    copyright: "Babasarok 2026",
  },
  bellacot: {
    id: "bellacot",
    name: "BellaCot",
    domain: "bellacot.eu",
    url: "https://bellacot.eu",
    themeColor: "#783B0E",
    copyright: "BellaCot 2026",
  },
};

/** The legal entity behind both brands, disclosed as the trader on the
 * privacy page — the same Hungarian company on every domain (ADR 0022,
 * requirement 5's legal floor). */
export const traderName = "Babasarok";

export const defaultBrandId: BrandId = "babasarok";

/** Hostname → brand, `www.` stripped, matched case-insensitively. Anything
 * unmapped (previews, localhost) serves the default brand. Keys are
 * lowercase; see `brandFromHost`. */
export const HOST_TO_BRAND: Record<string, BrandId> = {
  "babasarok.net": "babasarok",
  "bellacot.eu": "bellacot",
};

export function brandFromHost(host: string | null | undefined): BrandId {
  const hostname = host
    ?.trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  const bare = hostname?.split(":", 1)[0] ?? "";
  return (bare && HOST_TO_BRAND[bare]) || defaultBrandId;
}

export function getBrandIdentity(id: BrandId): BrandIdentity {
  return brands[id];
}

export function getDefaultBrandId(): BrandId {
  return defaultBrandId;
}

/** The brand name an order with this `originDomain` belongs to — the email
 * templates', the invoice lines' and the Barion gateway items' brand source. */
export function brandNameForOrder(originDomain: string | null | undefined): string {
  return getBrandIdentity(brandFromHost(originDomain)).name;
}
