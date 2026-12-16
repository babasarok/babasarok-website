/**
 * The payment/confirmation page's redirect onto the customer order page
 * (docs/specs/customer-order-page.md): already-sent emails link there with
 * `orderCode` and the Barion payment-link `token`, so the code becomes the
 * path segment and the query's `token` and `paymentId` are preserved — the
 * token keeps its old power (banner + payment actions, never the view).
 */

import { z } from "zod";
import { localeFromPathname, localizedPath, type Locale } from "@/lib/i18n";
import { customerOrderUrl } from "./params";

const ConfirmationQuerySchema = z.object({
  orderCode: z.string().min(1),
  paymentToken: z.string().min(1).optional(),
  paymentId: z.string().min(1).optional(),
});

/**
 * The redirect target for the page being left, or undefined when the URL
 * carries no order code (the caller sends the visitor to the recovery page).
 */
export function paymentConfirmationRedirect(
  pathname: string,
  search: URLSearchParams
): string | undefined {
  const parsed = ConfirmationQuerySchema.safeParse({
    orderCode: search.get("orderCode") ?? undefined,
    paymentToken: search.get("token") ?? undefined,
    paymentId: search.get("paymentId") ?? undefined,
  });

  if (!parsed.success) {
    return undefined;
  }

  const { orderCode, paymentToken, paymentId } = parsed.data;
  const query = new URLSearchParams();

  if (paymentToken !== undefined) {
    query.set("token", paymentToken);
  }

  if (paymentId !== undefined) {
    query.set("paymentId", paymentId);
  }

  const target = customerOrderUrl(orderCode, localeFromPathname(pathname));
  const encoded = query.toString();

  return encoded === "" ? target : `${target}?${encoded}`;
}

/** The recovery page's address, for URLs that carry no order code. */
export function orderRecoveryUrl(locale: Locale): string {
  return localizedPath("/orders", locale);
}
