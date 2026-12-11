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
import { useChannel } from "@/vdb/hooks/use-channel.js";
import { useLocalFormat } from "@/vdb/hooks/use-local-format.js";
import {
  hasLiveGlsFulfillment,
  hasPostaShippingMethod,
  hasSettledCodRemainder,
  isReturnedOrder,
  isUnpaidOrder,
  wrongChannelMessage,
} from "./order-notices";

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
  const hasCodRemainder = refundableTotal > 0 && hasSettledCodRemainder(context.entity);

  return (
    <div className="flex flex-col gap-2 text-sm">
      {refundableTotal <= 0 ? (
        <span>Nincs visszatéríthető fizetés.</span>
      ) : (
        <span>Visszatéríthető egyenleg: {formatCurrency(refundableTotal, order.currencyCode)}</span>
      )}
      {refundableTotal > 0 && hasBarion && (
        <p className="text-muted-foreground text-xs">
          <strong>Barion visszatérítés:</strong> indítsd el a jobb felső{" "}
          <strong>⋮ → „Megrendelés visszatérítése és törlése”</strong> menüpontból (tétel törlése
          nélkül is megadható egyedi összeg). A Barion automatikusan visszautalja az összeget, a
          Számlázz.hu pedig azonnal kiállítja a stornó vagy helyesbítő számlát.
        </p>
      )}
      {refundableTotal > 0 && hasManualMethod && (
        <div className="text-muted-foreground flex flex-col gap-1 text-xs">
          <strong className="text-foreground font-medium">
            Átutalásos / utánvétes visszatérítés:
          </strong>
          <ol className="list-decimal space-y-0.5 pl-4">
            <li>
              Indítsd el a jobb felső <strong>⋮ → „Megrendelés visszatérítése és törlése”</strong>{" "}
              menüpontból (tétel törlése nélkül is megadható egyedi összeg) — ekkor a visszatérítés{" "}
              <em>Függőben</em> állapotban rögzül, pénz és számla még nem indul.
            </li>
            <li>Utald vissza az összeget kézzel a bankból.</li>
            <li>
              A fenti <strong>Fizetés részletei</strong> kártyán nyisd le a{" "}
              <strong>„Visszatérítések”</strong> részt, és kattints a{" "}
              <strong>„Visszatérítés rendezése”</strong> gombra — ekkor zárul le a visszatérítés, és
              állítja ki a Számlázz.hu a stornó vagy helyesbítő számlát.
            </li>
          </ol>
        </div>
      )}
      {hasCodRemainder && (
        <p className="text-muted-foreground text-xs">
          <strong>Utánvét maradék (cod-remainder):</strong> a visszatérítés ennek a fizetésnek a
          rendezésével <strong>nem</strong> állít ki automatikusan Számlázz.hu stornót vagy
          helyesbítő számlát — azt kézzel kell kiállítani a Számlázz.hu felületén.
        </p>
      )}
      {showSetReminder && (
        <p className="text-muted-foreground text-xs">
          Szett részleges visszatérítését a <strong>⋮ → „Megrendelés módosítása”</strong> felületen
          végezd el (ne a „Megrendelés visszatérítése és törlése” menüponttal), hogy a megmaradó
          tételek ára szett-kedvezmény nélkül számolódjon újra.
        </p>
      )}
      {pendingRefunds.length > 0 && (
        <Alert className="border-warning-border bg-warning/10">
          <AlertTitle>Függőben lévő visszatérítés</AlertTitle>
          <AlertDescription>
            Függőben lévő visszatérítés:{" "}
            <strong>
              {pendingRefunds
                .map((refund) => formatCurrency(refund.total, order.currencyCode))
                .join(", ")}
            </strong>
            . Utald vissza az összeget a bankból, majd a fenti <strong>Fizetés részletei</strong>{" "}
            kártyán nyisd le a <strong>„Visszatérítések”</strong> részt és kattints a{" "}
            <strong>„Visszatérítés rendezése”</strong> gombra — ekkor állítja ki a Számlázz.hu a
            stornó vagy helyesbítő számlát.
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}

function postaShippingCopy(entity: unknown): string {
  if (isUnpaidOrder(entity)) {
    return "A Magyar Posta szállítási mód közvetlenül nem teljesíthető. Fizetés és teljesítés előtt váltsd át a szállítást GLS-re a „Megrendelés módosítása” felületen.";
  }

  return "A Magyar Posta szállítási mód közvetlenül nem teljesíthető. Váltsd át a szállítást GLS-re a „Megrendelés módosítása” felületen (vagy töröld a rendelést és térítsd vissza az összeget).";
}

function PostaShippingNoticeBlock({ context }: { context: PageContextValue }): ReactElement {
  return (
    <Alert className="border-warning-border bg-warning/10">
      <AlertTitle>Magyar Posta szállítási mód</AlertTitle>
      <AlertDescription>{postaShippingCopy(context.entity)}</AlertDescription>
    </Alert>
  );
}

function ReturnedOrderNoticeBlock(): ReactElement {
  return (
    <Alert className="border-warning-border bg-warning/10">
      <AlertTitle>Visszaküldött csomag — következő lépések</AlertTitle>
      <AlertDescription>
        <ol className="list-decimal space-y-0.5 pl-4">
          <li>
            <strong>Rendelés törlése</strong> (⋮ → „Rendelés törlése”): a készlet felszabadul, az
            előleg a visszatérítési szabályzat szerint megtartható (az előlegszámla érvényben
            marad).
          </li>
          <li>
            <strong>Újraküldés</strong>: hozz létre új GLS-teljesítést a „Rendelés teljesítése”
            gombbal (ha még él a régi teljesítés, előbb sztornózd azt).
          </li>
        </ol>
      </AlertDescription>
    </Alert>
  );
}

function hasWrongChannel(context: PageContextValue): boolean {
  const { activeChannel } = useChannel();

  return wrongChannelMessage(context.entity, activeChannel?.id) !== undefined;
}

function WrongChannelNoticeBlock({ context }: { context: PageContextValue }): ReactElement | null {
  const { activeChannel } = useChannel();
  const message = wrongChannelMessage(context.entity, activeChannel?.id);

  if (message === undefined) {
    return null;
  }

  return (
    <Alert className="border-warning-border bg-warning/10">
      <AlertTitle>Csatorna eltérés</AlertTitle>
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

function OrderModifyNoticesBlock({ context }: { context: PageContextValue }): ReactElement {
  const { activeChannel } = useChannel();
  const channelMessage = wrongChannelMessage(context.entity, activeChannel?.id);

  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="text-muted-foreground text-xs">
        A rendelés végösszege jelenleg nem növelhető — csak csökkentés vagy változatlan összegű
        módosítás menthető. Összegnöveléshez töröld a rendelést teljes visszatérítéssel, és a vevő
        adja le újra.
      </p>
      {hasLiveGlsFulfillment(context.entity) && (
        <Alert className="border-warning-border bg-warning/10">
          <AlertTitle>Élő GLS-teljesítés</AlertTitle>
          <AlertDescription>
            A rendeléshez élő GLS-címke tartozik — a módosítás mentése előtt sztornózd a
            GLS-teljesítést a rendelés oldalán.
          </AlertDescription>
        </Alert>
      )}
      {channelMessage !== undefined && (
        <Alert className="border-warning-border bg-warning/10">
          <AlertTitle>Csatorna eltérés</AlertTitle>
          <AlertDescription>{channelMessage}</AlertDescription>
        </Alert>
      )}
    </div>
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
              automatikusan vissza: azt utána a „Megrendelés visszatérítése és törlése” menüpontban
              lehet visszatéríteni.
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
      shouldRender: (context) => hasPostaShippingMethod(context.entity),
    },
    {
      id: "returned-order-notice",
      location: {
        pageId: "order-detail",
        column: "main",
        position: { blockId: "order-table", order: "before" },
      },
      component: ReturnedOrderNoticeBlock,
      shouldRender: (context) => isReturnedOrder(context.entity),
    },
    {
      id: "wrong-channel-notice",
      location: {
        pageId: "order-detail",
        column: "main",
        position: { blockId: "order-table", order: "before" },
      },
      component: WrongChannelNoticeBlock,
      shouldRender: hasWrongChannel,
    },
    {
      id: "order-modify-notices",
      location: {
        pageId: "order-modify",
        column: "main",
        position: { blockId: "order-lines", order: "before" },
      },
      component: OrderModifyNoticesBlock,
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
