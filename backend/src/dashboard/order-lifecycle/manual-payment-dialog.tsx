import { useState, type ReactElement, type SyntheticEvent } from "react";
import { z } from "zod";
import {
  api,
  Button,
  createRelationSelectorConfig,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  RelationSelector,
  useLingui,
  type PageContextValue,
} from "@vendure/dashboard";
import { graphql } from "@/gql";
import { Checkbox } from "@/vdb/components/ui/checkbox.js";
import { useLocalFormat } from "@/vdb/hooks/use-local-format.js";
import { ErrorNotice } from "../shared";

const paymentMethodsDocument = graphql(`
  query ManualPaymentMethods($options: PaymentMethodListOptions!) {
    paymentMethods(options: $options) {
      items {
        id
        name
        code
      }
      totalItems
    }
  }
`);

const addManualPaymentMutation = graphql(`
  mutation AddManualPaymentWithOptions($input: ManualPaymentInput!) {
    addManualPaymentToOrder(input: $input) {
      __typename
      ... on Order {
        id
        state
      }
      ... on ErrorResult {
        message
      }
    }
  }
`);

const ManualPaymentOrderSchema = z.object({
  id: z.string(),
  type: z.string().nullish(),
  state: z.string(),
  currencyCode: z.string(),
  totalWithTax: z.number(),
  modifications: z
    .array(
      z.object({
        isSettled: z.boolean(),
      })
    )
    .nullish(),
  payments: z
    .array(
      z.object({
        amount: z.number(),
        state: z.string(),
        refunds: z
          .array(
            z.object({
              state: z.string(),
              total: z.number(),
            })
          )
          .nullish(),
      })
    )
    .nullish(),
});

type ManualPaymentOrder = z.infer<typeof ManualPaymentOrderSchema>;

const FAILED_PAYMENT_STATES = new Set(["Cancelled", "Declined", "Error"]);

function outstandingAmountOf(order: ManualPaymentOrder): number {
  let covered = 0;

  for (const payment of order.payments ?? []) {
    if (FAILED_PAYMENT_STATES.has(payment.state)) {
      continue;
    }

    const refunded = (payment.refunds ?? [])
      .filter((refund) => refund.state !== "Failed")
      .reduce((sum, refund) => sum + refund.total, 0);

    covered += payment.amount - refunded;
  }

  return order.totalWithTax - covered;
}

function canAddManualPayment(order: ManualPaymentOrder, outstanding: number): boolean {
  if (order.type === "Aggregate") {
    return false;
  }

  if (order.state !== "ArrangingPayment" && order.state !== "ArrangingAdditionalPayment") {
    return false;
  }

  const hasUnsettledMod = (order.modifications ?? []).some((mod) => !mod.isSettled);

  return hasUnsettledMod || outstanding > 0;
}

export function ManualPaymentActionBarItem({
  context,
}: {
  context: PageContextValue;
}): ReactElement | null {
  const { i18n } = useLingui();
  const { formatCurrency } = useLocalFormat();
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState("");
  const [transactionId, setTransactionId] = useState("");
  const [skipInvoice, setSkipInvoice] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const parsed = ManualPaymentOrderSchema.safeParse(context.entity);

  if (!parsed.success) {
    return null;
  }

  const order = parsed.data;
  const outstanding = outstandingAmountOf(order);

  if (!canAddManualPayment(order, outstanding)) {
    return null;
  }

  const paymentMethodSelectorConfig = createRelationSelectorConfig({
    listQuery: paymentMethodsDocument,
    idKey: "code",
    labelKey: "name",
    placeholder: i18n._("Search payment methods..."),
    multiple: false,
    label: (item: { name: string; code: string }) => `${item.name} (${item.code})`,
  });

  function resetAndClose(): void {
    setMethod("");
    setTransactionId("");
    setSkipInvoice(false);
    setProblem(null);
    setOpen(false);
  }

  async function submit(event: SyntheticEvent): Promise<void> {
    event.preventDefault();
    event.stopPropagation();

    if (!method || submitting) {
      return;
    }

    setSubmitting(true);
    setProblem(null);

    try {
      const result = await api.mutate(addManualPaymentMutation)({
        input: {
          orderId: order.id,
          method,
          transactionId: transactionId.trim() || undefined,
          metadata: skipInvoice ? { skipInvoice: true } : {},
        },
      });

      const outcome = result.addManualPaymentToOrder;

      if (outcome.__typename !== "Order") {
        setProblem(outcome.message);
        setSubmitting(false);
        return;
      }

      resetAndClose();
      globalThis.location.reload();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
      setSubmitting(false);
    }
  }

  const formattedAmount = formatCurrency(outstanding, order.currencyCode);
  const skipInvoiceLabel = i18n.locale.startsWith("hu")
    ? "Ne állítson ki számlát (már számlázva)"
    : "Skip invoice issuance (already invoiced)";

  return (
    <>
      <Button
        type="button"
        className="mr-2"
        onClick={(event) => {
          event.stopPropagation();
          setOpen(true);
        }}
      >
        {i18n._("Add payment")}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !submitting) {
            resetAndClose();
          }
        }}
      >
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle>{i18n._("Add payment to order")}</DialogTitle>
            <DialogDescription>
              {i18n._("Add a manual payment of {0}", { 0: formattedAmount })}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(event) => void submit(event)} className="space-y-4">
            <div className="space-y-2">
              <label className="text-sm leading-none font-medium">{i18n._("Payment method")}</label>
              <RelationSelector
                config={paymentMethodSelectorConfig}
                value={method}
                onChange={(value) => {
                  if (typeof value === "string") {
                    setMethod(value);
                  }
                }}
                disabled={submitting}
              />
            </div>
            <div className="space-y-2">
              <label htmlFor="manual-payment-tx" className="text-sm leading-none font-medium">
                {i18n._("Transaction ID")}
              </label>
              <Input
                id="manual-payment-tx"
                value={transactionId}
                disabled={submitting}
                placeholder={i18n._("Enter transaction ID")}
                onChange={(event) => {
                  setTransactionId(event.target.value);
                }}
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={skipInvoice}
                disabled={submitting}
                onCheckedChange={(checked) => {
                  setSkipInvoice(checked);
                }}
              />
              {skipInvoiceLabel}
            </label>
            {problem && <ErrorNotice message={problem} />}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={submitting} onClick={resetAndClose}>
                {i18n._("Cancel")}
              </Button>
              <Button type="submit" disabled={!method || submitting}>
                {submitting
                  ? i18n._("Adding...")
                  : i18n._("Add payment ({0})", { 0: formattedAmount })}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
