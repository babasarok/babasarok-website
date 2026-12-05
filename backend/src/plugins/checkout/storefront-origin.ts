import { AsyncLocalStorage } from "node:async_hooks";

/**
 * The site domain the request came through (the browser's `Origin` header on
 * its cross-origin shop-API calls), held for the placement transition — the
 * order emails' sender follows it, not the order's channel.
 */
const storefrontOrigin = new AsyncLocalStorage<{ domain: string | null }>();

export function originDomainOf(origin?: string): string | null {
  if (origin === undefined || origin === "") {
    return null;
  }

  try {
    // The site is no-www: a stray www origin is the same site.
    return new URL(origin).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

interface RequestWithOrigin {
  headers: { origin?: unknown };
}

export function captureStorefrontOrigin(): (
  req: RequestWithOrigin,
  res: unknown,
  next: () => void
) => void {
  return (req, _res, next) => {
    const origin = req.headers.origin;

    storefrontOrigin.run(
      { domain: originDomainOf(typeof origin === "string" ? origin : undefined) },
      next
    );
  };
}

export function currentOriginDomain(): string | null {
  return storefrontOrigin.getStore()?.domain ?? null;
}
