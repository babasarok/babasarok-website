import { z } from "zod";

const OrderInvoicePaymentsSchema = z.object({
  payments: z
    .array(
      z.object({
        metadata: z
          .object({
            skipInvoice: z.boolean().optional(),
          })
          .nullish(),
      })
    )
    .nullish(),
});

export function hasSkippedInvoice(entity: unknown): boolean {
  const parsed = OrderInvoicePaymentsSchema.safeParse(entity);

  if (!parsed.success) {
    return false;
  }

  return (parsed.data.payments ?? []).some((payment) => payment.metadata?.skipInvoice === true);
}
