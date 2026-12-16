import { toMajorUnits } from "@babasarok/currency";
import { MetaUserAgentSchema, parseMetaHandlesFromCookie } from "@babasarok/meta-handle";
import type { Order } from "@/lib/basket/schemas";
import { metaPixelId, readConsent } from "@/lib/tracking";

export interface BrowserMetaContext {
  metaFbp: string | null;
  metaFbc: string | null;
  metaUserAgent: string | null;
}

export interface MetaContentItem {
  id: string;
  quantity: number;
  item_price?: number;
}

export interface MetaOrderPayload {
  content_type: "product";
  content_ids: string[];
  contents: MetaContentItem[];
  currency: string;
  value: number;
}

export interface MetaInitiateCheckoutPayload extends MetaOrderPayload {
  num_items: number;
}

export interface MetaViewContentInput {
  contentId: string;
  currency: string;
  valueMinor?: number;
  contentName?: string;
}

export interface MetaAddToCartInput {
  contentId: string;
  quantity: number;
  currency: string;
  valueMinor: number;
}

function readFbclid(search: string): string | null {
  try {
    return new URLSearchParams(search).get("fbclid");
  } catch {
    return null;
  }
}

export function readBrowserMetaContext(
  cookieHeader: string = typeof document === "undefined" ? "" : document.cookie,
  search: string = globalThis.location.search,
  userAgent: string = typeof navigator === "undefined" ? "" : navigator.userAgent,
  hasMarketingConsent: boolean = readConsent()?.marketing === true
): BrowserMetaContext {
  if (!hasMarketingConsent) {
    return { metaFbp: null, metaFbc: null, metaUserAgent: null };
  }

  const handles = parseMetaHandlesFromCookie(cookieHeader, readFbclid(search));
  const parsedUa = MetaUserAgentSchema.safeParse(userAgent);

  return {
    metaFbp: handles.fbp ?? null,
    metaFbc: handles.fbc ?? null,
    metaUserAgent: parsedUa.success ? parsedUa.data : null,
  };
}

export function buildOrderMetaPayload(order: Order): MetaOrderPayload {
  const contents: MetaContentItem[] = order.lines.map((line) => {
    const unitMinor =
      line.quantity > 0
        ? Math.round(line.discountedLinePriceWithTax / line.quantity)
        : line.unitPriceWithTax;

    return {
      id: line.productVariant.id,
      quantity: line.quantity,
      item_price: toMajorUnits(unitMinor, order.currencyCode),
    };
  });

  return {
    content_type: "product",
    content_ids: [...new Set(contents.map((item) => item.id))],
    contents,
    currency: order.currencyCode,
    value: toMajorUnits(order.totalWithTax, order.currencyCode),
  };
}

export function buildInitiateCheckoutPayload(order: Order): MetaInitiateCheckoutPayload {
  return {
    ...buildOrderMetaPayload(order),
    num_items: order.totalQuantity,
  };
}

function getFbq(): ((event: string, ...params: unknown[]) => void) | undefined {
  if (readConsent()?.marketing !== true) {
    return undefined;
  }

  return globalThis.window.fbq;
}

export function trackMetaViewContent(input: MetaViewContentInput): void {
  const fbq = getFbq();

  if (!fbq) {
    return;
  }

  const payload: Record<string, unknown> = {
    content_type: "product",
    content_ids: [input.contentId],
    contents: [{ id: input.contentId, quantity: 1 }],
    currency: input.currency,
  };

  if (input.valueMinor !== undefined) {
    payload.value = toMajorUnits(input.valueMinor, input.currency);
  }

  if (input.contentName) {
    payload.content_name = input.contentName;
  }

  try {
    fbq("track", "ViewContent", payload);
  } catch (error) {
    console.error("Failed to record Meta ViewContent", error);
  }
}

export function trackMetaAddToCart(input: MetaAddToCartInput): void {
  const fbq = getFbq();

  if (!fbq) {
    return;
  }

  const payload = {
    content_type: "product",
    content_ids: [input.contentId],
    contents: [{ id: input.contentId, quantity: input.quantity }],
    currency: input.currency,
    value: toMajorUnits(input.valueMinor, input.currency),
  };

  try {
    fbq("track", "AddToCart", payload);
  } catch (error) {
    console.error("Failed to record Meta AddToCart", error);
  }
}

export function trackMetaInitiateCheckout(order: Order): void {
  const fbq = getFbq();

  if (!fbq || order.lines.length === 0) {
    return;
  }

  try {
    fbq("track", "InitiateCheckout", buildInitiateCheckoutPayload(order));
  } catch (error) {
    console.error("Failed to record Meta InitiateCheckout", error);
  }
}

export function trackMetaAddPaymentInfo(order: Order): void {
  const fbq = getFbq();

  if (!fbq || order.lines.length === 0) {
    return;
  }

  try {
    fbq("track", "AddPaymentInfo", buildOrderMetaPayload(order));
  } catch (error) {
    console.error("Failed to record Meta AddPaymentInfo", error);
  }
}

export function trackMetaPurchase(order: Order, email?: string): void {
  const fbq = getFbq();

  if (!fbq) {
    return;
  }

  const normalizedEmail = email?.trim().toLowerCase();
  const normalizedExternalId = order.code.trim().toLowerCase();

  try {
    if (normalizedEmail) {
      const pixelId = metaPixelId(globalThis.location.hostname);

      fbq("init", pixelId, {
        em: normalizedEmail,
        external_id: normalizedExternalId,
      });
    }

    fbq("track", "Purchase", buildOrderMetaPayload(order), { eventID: order.code });
  } catch (error) {
    console.error("Failed to record Meta Purchase", error);
  }
}
