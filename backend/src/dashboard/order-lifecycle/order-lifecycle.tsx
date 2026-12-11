/**
 * Dashboard extension for the OrderLifecyclePlugin: the order page's
 * "Munkafolyamat" block. Two owner actions the deposit branch needs
 * (ADR 0021 §4): recording the delivery variant's deposit (the dashboard's
 * manual-payment action can never record it — it records only the deficit)
 * and stamping when the owner started making the product. Also the
 * "Visszatérítés" refund-rule readout and the ⋯ menu's "Rendelés törlése"
 * (cancel every line and the shipping, no money moves).
 *
 * Type-checked by src/dashboard/tsconfig.json (`check:dashboard`); the typed
 * graphql documents come from the backend's generated schema (src/gql).
 */
import { useState, type ReactElement } from "react";
import { z } from "zod";
import {
  Alert,
  AlertDescription,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertTitle,
  api,
  Button,
  defineDashboardExtension,
  DropdownMenuItem,
  type PageContextValue,
} from "@vendure/dashboard";
import { graphql } from "@/gql";
import { ErrorNotice } from "../shared";
import { ManualPaymentActionBarItem } from "./manual-payment-dialog";
import { Checkbox } from "@/vdb/components/ui/checkbox.js";
import { useLocalFormat } from "@/vdb/hooks/use-local-format.js";
import {
  refundPolicyStatus,
  type RefundPolicyStatus,
} from "../../plugins/order-lifecycle/refund-policy";
import { POSTA_METHOD_CODE } from "../../plugins/posta/posta-codes";

const recordDepositMutation = graphql(`
  mutation RecordDepositPayment($orderId: ID!, $transactionId: String, $skipInvoice: Boolean) {
    recordDepositPayment(
      orderId: $orderId
      transactionId: $transactionId
      skipInvoice: $skipInvoice
    ) {
      id
      state
    }
  }
`);

const markFulfillmentStartedMutation = graphql(`
  mutation MarkFulfillmentStarted($orderId: ID!) {
    markFulfillmentStarted(orderId: $orderId) {
      id
      state
      customFields {
        fulfillmentStartedAt
      }
    }
  }
`);

const cancelOrderMutation = graphql(`
  mutation CancelWholeOrder($orderId: ID!) {
    cancelOrder(input: { orderId: $orderId, cancelShipping: true }) {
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

const OrderLifecycleSchema = z.object({
  id: z.string(),
  code: z.string(),
  currencyCode: z.string(),
  state: z.string(),
  shippingLines: z
    .array(
      z.object({
        shippingMethod: z
          .object({
            customFields: z.object({ deposit: z.number() }).nullish(),
          })
          .nullish(),
      })
    )
    .nullish(),
  customFields: z
    .object({
      fulfillmentStartedAt: z.string().nullish(),
    })
    .nullish(),
});

type OrderInfo = {
  id: string;
  deposit: number;
  currencyCode: string;
  state: string;
  fulfillmentStartedAt: string | null | undefined;
};

function orderInfo(context: PageContextValue): OrderInfo | null {
  const parsed = OrderLifecycleSchema.safeParse(context.entity);

  if (!parsed.success) {
    return null;
  }

  const { id, currencyCode, state, shippingLines, customFields } = parsed.data;

  return {
    id,
    currencyCode,
    state,
    deposit: shippingLines?.[0]?.shippingMethod?.customFields?.deposit ?? 0,
    fulfillmentStartedAt: customFields?.fulfillmentStartedAt ?? null,
  };
}

function fulfillmentStatusText(startedAt: string | null | undefined, cancelled: boolean): string {
  if (startedAt !== null && startedAt !== undefined) {
    return `Gyártás elindítva: ${new Date(startedAt).toLocaleString("hu-HU")}`;
  }

  if (cancelled) {
    return "A rendelés törölve van, ezért a gyártás nem indítható el.";
  }

  return "A gyártás még nincs elindítva.";
}

function OrderLifecycleBlock({ context }: { context: PageContextValue }): ReactElement {
  const { formatCurrency } = useLocalFormat();
  const info = orderInfo(context);
  const [busy, setBusy] = useState<"deposit" | "fulfillment" | null>(null);
  const [skipInvoice, setSkipInvoice] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  if (info === null) {
    return <ErrorNotice message="A rendelés munkafolyamata nem olvasható." />;
  }

  // Narrowed bindings for the closures below (narrowing doesn't reach them).
  const { id: orderId, deposit, currencyCode, state, fulfillmentStartedAt } = info;

  async function recordDeposit(): Promise<void> {
    setBusy("deposit");
    setProblem(null);

    try {
      await api.query(recordDepositMutation, { orderId, skipInvoice });
      globalThis.location.reload();
    } catch (error) {
      setProblem(
        `Az előleg rögzítése nem sikerült: ${error instanceof Error ? error.message : String(error)}`
      );
      setBusy(null);
    }
  }

  async function markStarted(): Promise<void> {
    setBusy("fulfillment");
    setProblem(null);

    try {
      await api.query(markFulfillmentStartedMutation, { orderId });
      globalThis.location.reload();
    } catch (error) {
      setProblem(
        `A gyártás elindítása nem sikerült: ${error instanceof Error ? error.message : String(error)}`
      );
      setBusy(null);
    }
  }

  const depositRecordable = deposit > 0 && state === "ArrangingPayment";
  const startedAt = fulfillmentStartedAt;
  const cancelled = state === "Cancelled";

  return (
    <div className="flex flex-col gap-3">
      {depositRecordable && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm">
              Előleg: <strong>{formatCurrency(deposit, currencyCode)}</strong>
            </span>
            <Button
              type="button"
              variant="secondary"
              disabled={busy !== null}
              onClick={() => void recordDeposit()}
            >
              Előleg rögzítése
            </Button>
          </div>
          <label className="text-muted-foreground flex items-center gap-2 text-xs">
            <Checkbox
              checked={skipInvoice}
              disabled={busy !== null}
              onCheckedChange={(checked) => {
                setSkipInvoice(checked);
              }}
            />
            Ne állítson ki számlát (már számlázva)
          </label>
          {skipInvoice && (
            <p className="border-warning-border bg-warning/10 text-warning rounded-md border px-3 py-2 text-xs">
              Figyelem: a számlázás kihagyása a teljes rendelésre vonatkozik, nem csak erre a
              fizetésre — a későbbi végszámlát, stornót vagy helyesbítőt is kézzel kell majd kezelni
              a Számlázz.hu-ban.
            </p>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm">{fulfillmentStatusText(startedAt, cancelled)}</span>
        {(startedAt === null || startedAt === undefined) && (
          <Button
            type="button"
            variant="secondary"
            disabled={busy !== null || cancelled}
            onClick={() => void markStarted()}
          >
            Gyártás elindítva
          </Button>
        )}
      </div>
      {problem && <ErrorNotice message={problem} />}
    </div>
  );
}

const RefundOrderSchema = z.object({
  currencyCode: z.string(),
  state: z.string().optional(),
  customFields: z
    .object({
      fulfillmentStartedAt: z.string().nullish(),
    })
    .nullish(),
  promotions: z
    .array(
      z.object({
        id: z.string(),
        couponCode: z.string().nullish(),
      })
    )
    .nullish(),
  lines: z
    .array(
      z.object({
        discounts: z
          .array(
            z.object({
              adjustmentSource: z.string(),
              amountWithTax: z.number(),
              type: z.string(),
            })
          )
          .nullish(),
      })
    )
    .nullish(),
  payments: z
    .array(
      z.object({
        amount: z.number(),
        method: z.string(),
        state: z.string(),
        metadata: z.record(z.string(), z.unknown()).nullish(),
        refunds: z
          .array(
            z.object({
              id: z.string(),
              state: z.string(),
              total: z.number(),
            })
          )
          .nullish(),
      })
    )
    .nullish(),
});

type RefundOrder = z.output<typeof RefundOrderSchema>;

const STATUS_TEXT: Record<RefundPolicyStatus, string> = {
  none: "Nincs visszatéríthető fizetés.",
  full: "Teljes visszatérítés elérhető (a gyártás még nincs elindítva).",
  "partial-only":
    "Részleges vagy teljes visszatérítés a tulaj döntése szerint, tetszőleges összegben.",
  "deposit-protected":
    "A gyártás elindult, ezért a COD-előleg nem visszatéríthető (az előlegszámla érvényes marad).",
};

function hasSetDiscount(order: RefundOrder): boolean {
  const nonCouponSources = new Set(
    (order.promotions ?? [])
      .filter((promotion) => !promotion.couponCode)
      .map((promotion) => `PROMOTION:${promotion.id}`)
  );

  if (nonCouponSources.size === 0) {
    return false;
  }

  const linesBySource = new Map<string, number>();

  for (const line of order.lines ?? []) {
    for (const discount of line.discounts ?? []) {
      if (
        discount.type === "PROMOTION" &&
        discount.amountWithTax < 0 &&
        nonCouponSources.has(discount.adjustmentSource)
      ) {
        linesBySource.set(
          discount.adjustmentSource,
          (linesBySource.get(discount.adjustmentSource) ?? 0) + 1
        );
      }
    }
  }

  return Array.from(linesBySource.values()).some((count) => count >= 2);
}

function RefundPolicyBlock({ context }: { context: PageContextValue }): ReactElement {
  const { formatCurrency } = useLocalFormat();
  const parsed = RefundOrderSchema.safeParse(context.entity);

  if (!parsed.success) {
    return <ErrorNotice message="A rendelés visszatérítési állapota nem olvasható." />;
  }

  const order = parsed.data;
  const payments = order.payments ?? [];
  const settled = payments.filter((payment) => payment.state === "Settled");
  const refundableTotal = settled.reduce(
    (sum, payment) =>
      sum +
      (payment.amount -
        (payment.refunds ?? [])
          .filter((refund) => refund.state !== "Failed")
          .reduce((spent, refund) => spent + refund.total, 0)),
    0
  );
  const status = refundPolicyStatus({
    fulfillmentStarted: order.customFields?.fulfillmentStartedAt != null,
    settledDeposits: settled.filter((payment) => payment.metadata?.["role"] === "deposit").length,
    settledNonDeposits: settled.filter((payment) => payment.metadata?.["role"] !== "deposit")
      .length,
    refundableTotal,
    orderSettled: order.state === "PaymentSettled" || order.state === "Delivered",
  });
  const hasBarion = settled.some((payment) => payment.method === "barion");
  const hasManualMethod = settled.some((payment) => payment.method !== "barion");
  const pendingRefunds = payments.flatMap((payment) =>
    (payment.refunds ?? []).filter((refund) => refund.state === "Pending")
  );
  const showSetReminder = refundableTotal > 0 && hasSetDiscount(order);

  return (
    <div className="flex flex-col gap-2 text-sm">
      <span>{STATUS_TEXT[status]}</span>
      {refundableTotal > 0 && (
        <span className="text-muted-foreground">
          Visszatéríthető egyenleg: {formatCurrency(refundableTotal, order.currencyCode)}
        </span>
      )}
      {refundableTotal > 0 && hasBarion && (
        <p className="text-muted-foreground text-xs">
          Barion fizetésnél a visszatérítés automatikusan elutalja az összeget, és azonnal kiállítja
          a stornó/helyesbítő számlát.
        </p>
      )}
      {refundableTotal > 0 && hasManualMethod && (
        <p className="text-muted-foreground text-xs">
          Átutalásos / utánvétes fizetés visszatérítésekor az összeget kézzel kell visszautalni a
          bankból, majd a fizetés kártyán a „Visszatérítés lezárása” (Settle refund) gombbal
          lezárni, hogy a Számlázz.hu kiállítsa a stornó/helyesbítő számlát.
        </p>
      )}
      {showSetReminder && (
        <p className="text-muted-foreground text-xs">
          Szett részleges visszatérítését a „Rendelés módosítása” felületen érdemes elvégezni (nem a
          „Visszatérítés és törlés” funkcióval), hogy a megbontott szett ára szett-kedvezmény nélkül
          számolódjon újra.
        </p>
      )}
      {pendingRefunds.length > 0 && (
        <Alert className="border-warning-border bg-warning/10">
          <AlertTitle>Függőben lévő visszatérítés</AlertTitle>
          <AlertDescription>
            Függőben lévő visszatérítés:{" "}
            {pendingRefunds
              .map((refund) => formatCurrency(refund.total, order.currencyCode))
              .join(", ")}
            . Kérjük, utald vissza az összeget a bankból, majd zárd le a visszatérítést a fizetés
            kártyán („Visszatérítés lezárása” / Settle refund), hogy a Számlázz.hu kiállítsa a
            stornó/helyesbítő számlát.
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}

const PostaShippingSchema = z.object({
  state: z.string(),
  shippingLines: z
    .array(
      z.object({
        shippingMethod: z
          .object({
            code: z.string(),
          })
          .nullish(),
      })
    )
    .nullish(),
});

function isPendingPostaOrder(context: PageContextValue): boolean {
  const parsed = PostaShippingSchema.safeParse(context.entity);

  if (!parsed.success || parsed.data.state !== "ArrangingPayment") {
    return false;
  }

  return parsed.data.shippingLines?.[0]?.shippingMethod?.code === POSTA_METHOD_CODE;
}

function PostaShippingNoticeBlock(): ReactElement {
  return (
    <Alert className="border-warning-border bg-warning/10">
      <AlertTitle>Magyar Posta szállítási mód</AlertTitle>
      <AlertDescription>
        A Magyar Posta szállítási mód közvetlenül nem teljesíthető. Fizetés és teljesítés előtt
        váltsd át a szállítást GLS-re a „Rendelés módosítása” felületen.
      </AlertDescription>
    </Alert>
  );
}

const CancellableOrderSchema = z.object({ id: z.string(), nextStates: z.array(z.string()) });

/**
 * The ⋯ menu's whole-order cancellation: every line and the shipping, no
 * money moves — the owner refunds afterwards in the refund dialog.
 */
function CancelOrderMenuItem({ context }: { context: PageContextValue }): ReactElement | null {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const parsed = CancellableOrderSchema.safeParse(context.entity);

  if (!parsed.success || !parsed.data.nextStates.includes("Cancelled")) {
    return null;
  }

  const orderId = parsed.data.id;

  async function cancel(): Promise<void> {
    setBusy(true);
    setProblem(null);

    try {
      const { cancelOrder } = await api.mutate(cancelOrderMutation, { orderId });

      if (cancelOrder.__typename !== "Order") {
        setProblem(`A rendelés törlése nem sikerült: ${cancelOrder.message}`);
        setBusy(false);
        return;
      }

      globalThis.location.reload();
    } catch (error) {
      setProblem(
        `A rendelés törlése nem sikerült: ${error instanceof Error ? error.message : String(error)}`
      );
      setBusy(false);
    }
  }

  return (
    <>
      <DropdownMenuItem
        variant="destructive"
        closeOnClick={false}
        onClick={() => {
          setOpen(true);
        }}
      >
        Rendelés törlése
      </DropdownMenuItem>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Rendelés törlése</AlertDialogTitle>
            <AlertDialogDescription>
              A rendelés minden tétele és a szállítás is törlődik, a rendelés lezárul. A készleten
              tartott termékek visszakerülnek a készletbe. A befizetett összeg nem kerül
              automatikusan vissza: azt utána a „Visszatérítés és törlés” menüpontban lehet
              visszatéríteni.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {problem && <ErrorNotice message={problem} />}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Mégse</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={busy} onClick={() => void cancel()}>
              Rendelés törlése
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

// Extensions load for side effects only.
defineDashboardExtension({
  actionBarItems: [
    {
      pageId: "order-detail",
      id: "manual-payment-with-skip-invoice",
      position: { itemId: "add-payment-button", order: "replace" },
      component: ManualPaymentActionBarItem,
      requiresPermission: ["UpdateOrder"],
    },
    {
      pageId: "order-detail",
      type: "dropdown",
      component: CancelOrderMenuItem,
      requiresPermission: ["UpdateOrder"],
    },
  ],
  pageBlocks: [
    {
      id: "posta-shipping-notice",
      title: "Szállítási mód figyelmeztetés",
      location: {
        pageId: "order-detail",
        column: "main",
        position: { blockId: "order-table", order: "before" },
      },
      component: PostaShippingNoticeBlock,
      shouldRender: isPendingPostaOrder,
    },
    {
      id: "order-lifecycle",
      title: "Munkafolyamat",
      location: {
        pageId: "order-detail",
        column: "main",
        position: { blockId: "custom-fields", order: "after" },
      },
      component: OrderLifecycleBlock,
    },
    {
      id: "refund-policy",
      title: "Visszatérítés",
      location: {
        pageId: "order-detail",
        column: "main",
        position: { blockId: "custom-fields", order: "after" },
      },
      component: RefundPolicyBlock,
    },
  ],
});
