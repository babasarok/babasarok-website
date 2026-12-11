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
  defineDashboardExtension,
  DropdownMenuItem,
  type PageContextValue,
} from "@vendure/dashboard";
import { graphql } from "@/gql";
import { ErrorNotice } from "../shared";
import { ManualPaymentActionBarItem } from "./manual-payment-dialog";
import { useLocalFormat } from "@/vdb/hooks/use-local-format.js";
import { POSTA_METHOD_CODE } from "../../plugins/posta/posta-codes";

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

const RefundOrderSchema = z.object({
  currencyCode: z.string(),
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
  const hasBarion = settled.some((payment) => payment.method === "barion");
  const hasManualMethod = settled.some((payment) => payment.method !== "barion");
  const pendingRefunds = payments.flatMap((payment) =>
    (payment.refunds ?? []).filter((refund) => refund.state === "Pending")
  );
  const showSetReminder = refundableTotal > 0 && hasSetDiscount(order);

  return (
    <div className="flex flex-col gap-2 text-sm">
      {refundableTotal <= 0 ? (
        <span>Nincs visszatéríthető fizetés.</span>
      ) : (
        <span>Visszatéríthető egyenleg: {formatCurrency(refundableTotal, order.currencyCode)}</span>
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
      id: "refund-policy",
      title: "Visszatérítés",
      location: {
        pageId: "order-detail",
        column: "main",
        position: { blockId: "payment-details", order: "after" },
      },
      component: RefundPolicyBlock,
    },
  ],
});
