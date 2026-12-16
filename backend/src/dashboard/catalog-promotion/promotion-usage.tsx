import { useEffect, useState, type ReactElement } from "react";
import { z } from "zod";
import {
  api,
  Badge,
  defineDashboardExtension,
  DetailPageButton,
  type PageContextValue,
} from "@vendure/dashboard";
import { graphql } from "@/gql";
import { useLocalFormat } from "@/vdb/hooks/use-local-format.js";
import { ErrorNotice } from "../shared";
import { PromotionGuideBlock } from "./promotion-guide";
import { formatUsageSummary, orderStateLabel } from "./promotion-usage-view";

const promotionUsageQuery = graphql(`
  query PromotionUsage($promotionId: ID!) {
    promotionUsage(promotionId: $promotionId) {
      usedCount
      usageLimit
      remainingCount
      orders {
        id
        code
        state
        orderPlacedAt
        createdAt
        customerName
        currencyCode
        totalWithTax
        countsTowardLimit
      }
    }
  }
`);

const promotionListExtension = graphql(`
  query PromotionListUsageExtension {
    promotions {
      items {
        usageCount
      }
    }
  }
`);

const PromotionEntitySchema = z.object({
  id: z.string().min(1),
});

const PromotionListRowSchema = z.object({
  usageCount: z.number(),
  usageLimit: z.number().nullable().optional(),
});

interface PromotionUsageOrder {
  id: string;
  code: string;
  state: string;
  orderPlacedAt: string | null;
  createdAt: string;
  customerName: string | null;
  currencyCode: string;
  totalWithTax: number;
  countsTowardLimit: boolean;
}

interface PromotionUsageData {
  usedCount: number;
  usageLimit: number | null;
  remainingCount: number | null;
  orders: PromotionUsageOrder[];
}

function PromotionUsageCell({ row }: { row: { original: unknown } }): ReactElement | null {
  const parsed = PromotionListRowSchema.safeParse(row.original);

  if (!parsed.success) {
    return null;
  }

  const summary = formatUsageSummary(parsed.data.usageCount, parsed.data.usageLimit);

  if (summary.exhausted) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <span>{summary.countLabel}</span>
        <Badge variant="destructive">Kimerült</Badge>
      </span>
    );
  }

  return <span>{summary.countLabel}</span>;
}

function remainingBadgeVariant(
  exhausted: boolean,
  usageLimit: number | null
): "destructive" | "outline" | "success" {
  if (exhausted) {
    return "destructive";
  }

  if (usageLimit == null) {
    return "outline";
  }

  return "success";
}

function PromotionUsageBlock({ context }: { context: PageContextValue }): ReactElement {
  const { formatCurrency, formatDate } = useLocalFormat();
  const parsed = PromotionEntitySchema.safeParse(context.entity);
  const promotionId = parsed.success ? parsed.data.id : null;

  const [usage, setUsage] = useState<PromotionUsageData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (promotionId === null) {
      setUsage(null);
      setLoadError(null);
      return;
    }

    let current = true;

    void api
      .query(promotionUsageQuery, { promotionId })
      .then((result) => {
        if (!current) {
          return;
        }

        setUsage(result.promotionUsage ?? null);
        setLoadError(null);
      })
      .catch((error: unknown) => {
        if (!current) {
          return;
        }

        setLoadError(
          `A felhasználási adatok betöltése nem sikerült: ${error instanceof Error ? error.message : String(error)}`
        );
      });

    return () => {
      current = false;
    };
  }, [promotionId]);

  if (loadError) {
    return <ErrorNotice message={loadError} />;
  }

  if (usage === null) {
    return <p className="text-muted-foreground text-sm">Betöltés…</p>;
  }

  const summary = formatUsageSummary(usage.usedCount, usage.usageLimit);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">Felhasználva: {summary.countLabel}</span>
        <Badge variant={remainingBadgeVariant(summary.exhausted, usage.usageLimit)}>
          {summary.remainingLabel}
        </Badge>
      </div>

      {usage.orders.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Ezt a promóciót még egyetlen leadott rendelésben sem használták fel.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-muted-foreground border-b text-left text-xs">
                <th className="py-2 pr-3 font-medium">Rendelés</th>
                <th className="py-2 pr-3 font-medium">Dátum</th>
                <th className="py-2 pr-3 font-medium">Vásárló</th>
                <th className="py-2 pr-3 font-medium">Állapot</th>
                <th className="py-2 text-right font-medium">Összeg</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {usage.orders.map((order) => (
                <tr key={order.id} className={order.countsTowardLimit ? "" : "opacity-60"}>
                  <td className="py-2 pr-3">
                    <DetailPageButton
                      id={order.id}
                      label={order.code}
                      href={`/orders/${order.id}`}
                    />
                  </td>
                  <td className="py-2 pr-3 whitespace-nowrap">
                    {formatDate(order.orderPlacedAt ?? order.createdAt)}
                  </td>
                  <td className="py-2 pr-3">{order.customerName ?? "—"}</td>
                  <td className="py-2 pr-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={order.countsTowardLimit ? "outline" : "default"}>
                        {orderStateLabel(order.state)}
                      </Badge>
                      {!order.countsTowardLimit && (
                        <span className="text-muted-foreground text-xs">
                          (nem számít a limitbe)
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-2 text-right whitespace-nowrap">
                    {formatCurrency(order.totalWithTax, order.currencyCode)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

defineDashboardExtension({
  pageBlocks: [
    {
      id: "promotion-usage",
      title: "Felhasználás",
      location: {
        pageId: "promotion-detail",
        column: "main",
        position: { blockId: "actions", order: "after" },
      },
      requiresPermission: ["ReadPromotion", "ReadOrder"],
      shouldRender: (context) => PromotionEntitySchema.safeParse(context.entity).success,
      component: PromotionUsageBlock,
    },
    {
      id: "promotion-guide",
      location: {
        pageId: "promotion-detail",
        column: "main",
        position: { blockId: "actions", order: "after" },
      },
      requiresPermission: ["ReadPromotion"],
      component: PromotionGuideBlock,
    },
  ],
  dataTables: [
    {
      pageId: "promotion-list",
      extendListDocument: promotionListExtension,
      displayComponents: [
        {
          column: "usageCount",
          component: PromotionUsageCell,
        },
      ],
      viewOptionDefaults: {
        columnVisibility: { usageCount: true },
      },
    },
  ],
});
