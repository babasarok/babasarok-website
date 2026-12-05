/**
 * The Barion site-side contract (ADR 0021 §2, §5): the payment intent the
 * checkout opens, the status the confirmation page polls, and the coded
 * refusals the shop API answers with. The payment menu is the order's
 * eligible payment methods (ADR 0022 decision 10); a deferred variant's
 * Barion payment charges the deposit.
 */

import { z } from "zod";
import { localizedPath, type Locale } from "@/lib/i18n";

export const PAYMENT_METHODS = ["barion", "bank-transfer"] as const;

export type PaymentMethodId = (typeof PAYMENT_METHODS)[number];

/** The shop API's payment-method quote, as far as the menu cares. */
export interface PaymentMethodQuote {
  code: string;
  isEligible: boolean;
}

/**
 * The menu from the order's eligible payment methods: what the channel's
 * assignment offers, in the menu's stable order, limited to the methods the
 * site can handle. Availability is data; the server's guards still enforce
 * it.
 */
export function paymentMethodsFor(quotes: readonly PaymentMethodQuote[]): PaymentMethodId[] {
  const eligible = new Set(quotes.filter((quote) => quote.isEligible).map((quote) => quote.code));

  return PAYMENT_METHODS.filter((method) => eligible.has(method));
}

export const BarionIntentSchema = z.object({
  paymentId: z.string().min(1),
  gatewayUrl: z.url({ protocol: /^https$/ }),
});

export type BarionIntent = z.output<typeof BarionIntentSchema>;

/** The redirect target a started payment hands its caller. */
export type BarionGateway = Pick<BarionIntent, "gatewayUrl">;

export const BarionPaymentStatusSchema = z.object({
  paymentId: z.string().nullable(),
  status: z.enum(["Processing", "Succeeded", "Failed", "Expired", "Switched"]),
  /** The placed order's currency once the caller may see the payment; null otherwise. */
  currencyCode: z.string().nullable(),
  /**
   * Whether the buyer may pay the order by transfer (the order channel's
   * assignment plus the transfer pipeline's capability, ADR 0022 decision
   * 10); null while the caller may not see the payment.
   */
  bankTransfer: z.boolean().nullable(),
});

export type BarionPaymentStatus = z.output<typeof BarionPaymentStatusSchema>;

const ConfirmationParamsSchema = z.object({
  orderCode: z.string().min(1),
  // Barion appends it to the redirect; the wizard's failure redirect omits it.
  paymentId: z.string().min(1).optional(),
  // The emailed payment link's proof of being the buyer, from any device.
  token: z.string().min(1).optional(),
});

export type ConfirmationParams = z.output<typeof ConfirmationParamsSchema>;

/** The confirmation page's address for the order: the failure/retry hub. */
export function paymentConfirmationUrl(orderCode: string, locale: Locale): string {
  return `${localizedPath("/payment/confirmation", locale)}?orderCode=${encodeURIComponent(orderCode)}`;
}

/** The query (`orderCode`, optional `paymentId` and `token`), or undefined without an order code. */
export function parseConfirmationParams(params: URLSearchParams): ConfirmationParams | undefined {
  const parsed = ConfirmationParamsSchema.safeParse({
    orderCode: params.get("orderCode") ?? undefined,
    paymentId: params.get("paymentId") ?? undefined,
    token: params.get("token") ?? undefined,
  });

  return parsed.success ? parsed.data : undefined;
}

/** How often the confirmation page re-reads the order's payment status. */
export const POLL_INTERVAL_MS = 3000;

/** The bounded poll after the gateway redirect (Barion prescribes fallback polling, not floods). */
export const POLL_BUDGET_MS = 5 * 60_000;

/**
 * What the confirmation page shows, from the polled status and the time spent
 * polling only — never from the redirect itself.
 */
export type ConfirmationView = "processing" | "succeeded" | "failed" | "switched" | "stalled";

/**
 * How the buyer reached the page: back from the gateway (Barion appends the
 * paymentId) or from the confirmation email's link (the token, no paymentId).
 */
export type ConfirmationArrival = "gateway" | "link";

export function confirmationArrival(params: ConfirmationParams): ConfirmationArrival {
  if (params.token !== undefined && params.paymentId === undefined) {
    return "link";
  }

  return "gateway";
}

export function confirmationView(
  status: string | undefined,
  elapsedMs: number,
  arrival: ConfirmationArrival = "gateway"
): ConfirmationView {
  if (status === "Succeeded") {
    return "succeeded";
  }

  if (status === "Switched") {
    // The buyer replaced the Barion payment with a bank transfer: the
    // díjbekérő is on its way, and a retry is refused (the track is closed).
    return "switched";
  }

  if (status === "Failed" || status === "Expired") {
    return "failed";
  }

  if (arrival === "link" && status === "Processing") {
    // Abandoned on the gateway: the attempt stays Processing until the window
    // expires, but the buyer coming back from the email acts now — the same
    // retry and switch the checkout's pending mode offers.
    return "failed";
  }

  if (elapsedMs >= POLL_BUDGET_MS) {
    return "stalled";
  }

  return "processing";
}

/**
 * The Barion refusal codes the shop API answers a refused payment intent with,
 * worded in the locale dictionaries. The refusal travels inside error text
 * (the coded-refusal pattern): the scan finds the code wherever it sits.
 */
const BARION_REFUSAL_PATTERN = /"code"\s*:\s*"(BARION_INTENT_FAILED|BARION_ORDER_STATE)"/;

export type BarionRefusalKey = "refusals.BARION_INTENT_FAILED" | "refusals.BARION_ORDER_STATE";

export function barionRefusalKey(text: string): BarionRefusalKey | undefined {
  const match = BARION_REFUSAL_PATTERN.exec(text);

  return match === null ? undefined : (`refusals.${match[1]}` as BarionRefusalKey);
}

/**
 * The wording key for a refused retry: the scanned Barion refusal, or the
 * generic "could not be started" wording for anything else (network errors,
 * uncoded server failures).
 */
export function barionRetryErrorKey(detail: string): BarionRefusalKey {
  return barionRefusalKey(detail) ?? "refusals.BARION_INTENT_FAILED";
}
