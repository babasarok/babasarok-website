import { useEffect, useState, type ReactElement } from "react";
import { z } from "zod";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  api,
  Badge,
  defineDashboardExtension,
  type PageContextValue,
} from "@vendure/dashboard";
import { graphql } from "@/gql";
import { useLocalFormat } from "@/vdb/hooks/use-local-format.js";
import { hasSkippedInvoice } from "./invoicing-status";
import { ErrorNotice } from "../shared";

const orderIssuedDocumentsQuery = graphql(`
  query OrderIssuedDocuments($orderCode: String!) {
    orderIssuedDocuments(orderCode: $orderCode) {
      id
      kind
      documentNumber
      fizmod
      amount
      issuedAt
      withdrawnAt
      refundId
    }
  }
`);

const OrderInvoicingSchema = z.object({
  code: z.string(),
  currencyCode: z.string(),
});

interface IssuedDocumentItem {
  id: string;
  kind: string;
  documentNumber: string;
  fizmod: string;
  amount: number;
  issuedAt: string;
  withdrawnAt: string | null;
  refundId: number | null;
}

const KIND_LABELS: Record<string, string> = {
  dijbekero: "Díjbekérő",
  elolegszamla: "Előlegszámla",
  szamla: "Számla",
  vegszamla: "Végszámla",
  storno: "Stornó",
  helyesbito: "Helyesbítő",
};

function kindLabel(kind: string): string {
  return KIND_LABELS[kind] ?? kind;
}

function hasFinalInvoice(documents: ReadonlyArray<IssuedDocumentItem>): boolean {
  return documents.some((doc) => doc.kind === "szamla" || doc.kind === "vegszamla");
}

function SkippedInvoiceAlert(): ReactElement {
  return (
    <Alert className="border-warning-border bg-warning/10">
      <AlertTitle>Automatikus számlázás kikapcsolva</AlertTitle>
      <AlertDescription>
        A rendelés egyik fizetése számlakiagyulással (skipInvoice) lett rögzítve, ezért a
        Számlázz.hu dokumentumok (végszámla, stornó, helyesbítő) automatikus kiállítása kimaradt —
        ezeket kézzel kell kezelni a Számlázz.hu felületén.
      </AlertDescription>
    </Alert>
  );
}

function OrderInvoicingBlock({ context }: { context: PageContextValue }): ReactElement {
  const { formatCurrency } = useLocalFormat();
  const parsed = OrderInvoicingSchema.safeParse(context.entity);
  const orderCode = parsed.success ? parsed.data.code : null;
  const currencyCode = parsed.success ? parsed.data.currencyCode : null;

  const [documents, setDocuments] = useState<IssuedDocumentItem[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (orderCode === null) {
      setDocuments(null);
      setLoadError(null);
      return;
    }

    let current = true;

    void api
      .query(orderIssuedDocumentsQuery, { orderCode })
      .then((result) => {
        if (!current) {
          return;
        }

        setDocuments(result.orderIssuedDocuments);
        setLoadError(null);
      })
      .catch((error: unknown) => {
        if (!current) {
          return;
        }

        setLoadError(
          `A számlák betöltése nem sikerült: ${error instanceof Error ? error.message : String(error)}`
        );
      });

    return () => {
      current = false;
    };
  }, [orderCode]);

  if (orderCode === null || currencyCode === null) {
    return <ErrorNotice message="A rendelés számlái nem olvashatók." />;
  }

  if (loadError !== null) {
    return <ErrorNotice message={loadError} />;
  }

  if (documents === null) {
    return <span className="text-muted-foreground text-sm">Betöltés…</span>;
  }

  const skippedInvoice = hasSkippedInvoice(context.entity);

  if (documents.length === 0) {
    if (skippedInvoice) {
      return <SkippedInvoiceAlert />;
    }

    return <span className="text-muted-foreground text-sm">Még nincs kiállított dokumentum.</span>;
  }

  return (
    <div className="flex flex-col gap-3 text-sm">
      {skippedInvoice && <SkippedInvoiceAlert />}
      <div className="divide-y">
        {documents.map((doc) => (
          <div
            key={doc.id}
            className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{kindLabel(doc.kind)}</span>
              <span className="font-mono text-xs">{doc.documentNumber}</span>
              {doc.withdrawnAt !== null && (
                <Badge variant="outline" className="text-muted-foreground">
                  Törölve
                </Badge>
              )}
            </div>
            <div className="text-muted-foreground flex flex-wrap items-center gap-3 text-xs">
              <span className="text-foreground font-medium">
                {formatCurrency(doc.amount, currencyCode)}
              </span>
              <span>{doc.fizmod}</span>
              <span>{new Date(doc.issuedAt).toLocaleDateString("hu-HU")}</span>
            </div>
          </div>
        ))}
      </div>
      {hasFinalInvoice(documents) && (
        <p className="text-muted-foreground text-xs">
          A vevő- és számlázási adatok módosítása nem frissíti a már kiállított Számlázz.hu
          dokumentumokat — ezeket a Számlázz.hu felületén kell kézzel sztornózni és újra kiállítani.
        </p>
      )}
    </div>
  );
}

defineDashboardExtension({
  pageBlocks: [
    {
      id: "order-invoicing",
      title: "Számlák",
      location: {
        pageId: "order-detail",
        column: "main",
        position: { blockId: "payment-details", order: "after" },
      },
      component: OrderInvoicingBlock,
    },
  ],
});
