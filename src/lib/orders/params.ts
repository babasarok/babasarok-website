/**
 * The order page's address and query parameters: the code lives in the path,
 * the query carries the emailed link's access token (`t`), the Barion
 * payment-link token (`token`, kept working for already-sent emails) and the
 * gateway redirect's payment id (`paymentId`).
 */

import { z } from "zod";
import { localizedPath, type Locale } from "@/lib/i18n";

const OrderPageParamsSchema = z.object({
  /** The emailed order link's proof of being the buyer, exchanged for the session cookie. */
  accessToken: z.string().min(1).optional(),
  /** The emailed payment link's Barion token; the payment surfaces address it. */
  paymentToken: z.string().min(1).optional(),
  /** The Barion gateway appends it to the redirect; the banner polls its status. */
  paymentId: z.string().min(1).optional(),
});

export type OrderPageParams = z.output<typeof OrderPageParamsSchema>;

/** The query (`t`, optional `token` and `paymentId`); unknown params are ignored. */
export function parseOrderPageParams(search: URLSearchParams): OrderPageParams {
  const parsed = OrderPageParamsSchema.safeParse({
    accessToken: search.get("t") ?? undefined,
    paymentToken: search.get("token") ?? undefined,
    paymentId: search.get("paymentId") ?? undefined,
  });

  return parsed.success ? parsed.data : {};
}

const RecoveryCodeSchema = z.string().trim().min(1);

export function parseRecoveryCode(search: URLSearchParams): string {
  const parsed = RecoveryCodeSchema.safeParse(search.get("code"));

  return parsed.success ? parsed.data : "";
}

/** The order page's address for the order, without a query. */
export function customerOrderUrl(orderCode: string, locale: Locale): string {
  return localizedPath(`/orders/${encodeURIComponent(orderCode)}`, locale);
}

export function orderRecoveryUrl(locale: Locale, orderCode?: string): string {
  const base = localizedPath("/orders", locale);

  if (orderCode === undefined || orderCode.trim() === "") {
    return base;
  }

  return `${base}?code=${encodeURIComponent(orderCode.trim())}`;
}

/** The current address without the exchanged access token; every other param survives. */
export function withoutAccessToken(pathname: string, search: URLSearchParams): string {
  const rest = new URLSearchParams(search);

  rest.delete("t");

  const query = rest.toString();

  return query === "" ? pathname : `${pathname}?${query}`;
}
