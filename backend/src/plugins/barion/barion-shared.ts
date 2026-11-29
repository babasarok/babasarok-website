import { z } from "zod";

/** The constants every Barion module shares. */

export const BARION_PAYMENT_METHOD_CODE = "barion";

/**
 * The metadata the callback job hands to the handler (the Mollie pattern:
 * the amount comes from the metadata — what the gateway actually charged —
 * not from the passed-in amount).
 */
export const BarionPaymentMetadataSchema = z.object({
  role: z.enum(["full", "deposit"]),
  barionPaymentId: z.string().min(1),
  amount: z.number().int().positive(),
  currencyCode: z.string().min(3),
  barionStatus: z.string().min(1),
});

export type BarionPaymentMetadata = z.output<typeof BarionPaymentMetadataSchema>;

export const BARION_CLIENT: symbol = Symbol("BARION_CLIENT");
