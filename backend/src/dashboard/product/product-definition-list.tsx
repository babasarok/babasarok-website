/**
 * The definitions list (Katalógus → Termékdefiníciók): every configurator
 * product with its HU base price and its EUR pricing state — the partly priced
 * ones warn (ADR 0023 decision 3), the fully priced ones confirm, and the
 * unpriced ones stay silent (they are simply not sold in the EUR storefront).
 *
 * The ADR's "definition list" has no stock surface: the products list's table
 * machinery cannot carry an extension column (no header control, and hidden
 * columns are not fetched), so the list lives on its own page over the
 * productDefinitions query, in the materials/translation-drift pages' shape.
 *
 * Type-checked by src/dashboard/tsconfig.json (`check:dashboard`); at build
 * time the dashboard's vite pipeline bundles this file. The typed graphql
 * documents come from the backend's generated schema (src/gql).
 */
import { useCallback, useEffect, useState, type ReactElement } from "react";
import {
  api,
  Badge,
  DataTable,
  defineDashboardExtension,
  DetailPageButton,
  Page,
  PageBlock,
  PageLayout,
  PageTitle,
} from "@vendure/dashboard";
import {
  definitionForStorefront,
  hasMissingStorefrontPrices,
  StoredProductDefinitionSchema,
  type StoredProductDefinition,
} from "../../shared/product-definition/index";
import { STOREFRONTS } from "../../shared/storefront";
import { formatMoney } from "../../shared/currency";
import { graphql } from "@/gql";
import { ErrorNotice } from "../shared";

const PAGE_SIZE = 50;

const definitionListQuery = graphql(`
  query ProductDefinitionList($options: ProductDefinitionListOptions!) {
    productDefinitions(options: $options) {
      totalItems
      items {
        productId
        label
        basePrice
        nativeProductId
        definition
      }
    }
  }
`);

interface DefinitionListRow {
  id: string;
  productId: string;
  label: string;
  basePrice: number;
  nativeProductId: number | null;
  stored: StoredProductDefinition | null;
}

/** The row's EUR pricing state, from the stored definition the query carries;
 * an unparseable definition (corrupt data — the editor errors on open) shows
 * as unpriced rather than breaking the list. */
function toListRow(item: {
  productId: string;
  label: string;
  basePrice: number;
  nativeProductId: number | null;
  definition: unknown;
}): DefinitionListRow {
  const parsed = StoredProductDefinitionSchema.safeParse(item.definition);

  return {
    id: item.productId,
    productId: item.productId,
    label: item.label,
    basePrice: item.basePrice,
    nativeProductId: item.nativeProductId,
    stored: parsed.success ? parsed.data : null,
  };
}

function EurPriceCell({ stored }: { stored: StoredProductDefinition | null }): ReactElement {
  if (stored !== null && definitionForStorefront(stored, "eur") !== null) {
    return <Badge variant="success">EUR árak készen</Badge>;
  }

  if (stored !== null && hasMissingStorefrontPrices(stored, "eur")) {
    return (
      <Badge variant="warning" data-testid="eur-prices-missing">
        Hiányoznak az EUR árak
      </Badge>
    );
  }

  return <span className="text-muted-foreground">—</span>;
}

// Extensions load for side effects only (the dashboard's virtual module
// dynamic-imports this file); the registration call must run on import.
defineDashboardExtension({
  routes: [
    {
      path: "/product-definitions",
      component: () => <DefinitionListPage />,
      navMenuItem: { sectionId: "catalog", title: "Termékdefiníciók" },
    },
  ],
});

function DefinitionListPage(): ReactElement {
  const [skip, setSkip] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [rows, setRows] = useState<DefinitionListRow[] | null>(null);
  const [totalItems, setTotalItems] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback((currentSkip: number, currentSize: number): void => {
    api
      .query(definitionListQuery, { options: { skip: currentSkip, take: currentSize } })
      .then((result) => {
        setRows(result.productDefinitions.items.map(toListRow));
        setTotalItems(result.productDefinitions.totalItems);
        setError(null);
      })
      .catch((err: unknown) => {
        setError(String(err));
      });
  }, []);

  useEffect(() => {
    load(skip, pageSize);
  }, [skip, pageSize, load]);

  // Not inlined: the JSX guards narrow `rows`, and a narrowed `rows === null`
  // comparison is a type error.
  const loading = rows === null;

  return (
    <Page pageId="product-definition-list">
      <PageTitle>Termékdefiníciók</PageTitle>
      <PageLayout>
        <PageBlock column="main" blockId="product-definition-list" title="Termékdefiníciók">
          {error !== null && <ErrorNotice message={error} />}
          {rows !== null && rows.length === 0 && <p>Még nincs egy termékdefiníció sem.</p>}
          {rows !== null && rows.length > 0 && (
            <DataTable
              columns={[
                {
                  id: "label",
                  accessorKey: "label",
                  header: "Név",
                  enableSorting: false,
                  cell: ({ row }) =>
                    row.original.nativeProductId === null ? (
                      <span className="font-medium">{row.original.label}</span>
                    ) : (
                      <DetailPageButton
                        href={`/products/${row.original.nativeProductId}`}
                        label={<span className="font-medium">{row.original.label}</span>}
                      />
                    ),
                },
                {
                  id: "productId",
                  accessorKey: "productId",
                  header: "Azonosító",
                  enableSorting: false,
                  cell: ({ row }) => (
                    <span className="font-mono text-xs">{row.original.productId}</span>
                  ),
                },
                {
                  id: "basePrice",
                  accessorKey: "basePrice",
                  header: "Alapár",
                  enableSorting: false,
                  cell: ({ row }) =>
                    formatMoney(
                      row.original.basePrice,
                      STOREFRONTS.hu.currencyCode,
                      "hu-HU"
                    ).replaceAll("\u00A0", " "),
                },
                {
                  id: "eurPrices",
                  header: "EUR árak",
                  enableSorting: false,
                  cell: ({ row }) => <EurPriceCell stored={row.original.stored} />,
                },
              ]}
              data={rows}
              totalItems={totalItems}
              isLoading={loading}
              page={Math.floor(skip / pageSize) + 1}
              itemsPerPage={pageSize}
              setTableOptions={(options) => ({ ...options, enableSorting: false })}
              onPageChange={(_, newPage, newPageSize) => {
                setPageSize(newPageSize);
                setSkip((newPage - 1) * newPageSize);
              }}
            />
          )}
        </PageBlock>
      </PageLayout>
    </Page>
  );
}
