/**
 * Dashboard extension bundled into the Vendure dashboard by the `dashboard`
 * vite build (wired via the checkout plugin). It customizes the built-in
 * order-detail page for every order — legacy quote orders and native checkout
 * orders alike render from their stored line snapshots:
 *
 * - the order items table renders the configText custom field — the product's
 *   selected options, one option per line — as pre-formatted multi-line text
 *   instead of a single long line;
 * - the product-variant column shows the product's name linked to the product
 *   (a configurable product has one variant; its choices are the configText,
 *   ADR 0016) — the built-in table selects the variant only, so the product
 *   comes through the detail-document extension below. A line of an order
 *   placed before ADR 0016 also names its historical variant.
 */
import type { ReactElement } from "react";
import { defineDashboardExtension, type PageContextValue } from "@vendure/dashboard";
import { z } from "zod";
import { graphql } from "@/gql";
import { DetailPageButton } from "@/vdb/components/shared/detail-page-button.js";
import { buildOrderMetadataView } from "./order-metadata";

const orderDetailExtension = graphql(`
  query GetOrderExtension($id: ID!) {
    order(id: $id) {
      id
      customFields {
        message
        paymentChoice
        languageCode
        originDomain
        vatMode
      }
      lines {
        productVariant {
          id
          name
          product {
            id
            name
          }
        }
      }
    }
  }
`);

/**
 * The order line's variant as the cell sees it: `name` comes from the
 * dashboard's own line fragment, `product` from the detail-document
 * extension — absent when the same table renders an order fetched without
 * it (the modification preview, the order refreshed by a mutation result).
 */
const ProductVariantCellSchema = z.object({
  name: z.string(),
  product: z.object({ id: z.string(), name: z.string() }).nullish(),
});

function OrderMetadataBlock({ context }: { context: PageContextValue }): ReactElement | null {
  const view = buildOrderMetadataView(context.entity);

  if (view === null) {
    return null;
  }

  return (
    <div className="flex flex-col gap-4 text-sm">
      {view.message !== null && (
        <div className="flex flex-col gap-1">
          <span className="text-muted-foreground text-xs">Vevői megjegyzés</span>
          <p className="bg-muted/40 rounded-md border px-3 py-2 break-words whitespace-pre-wrap">
            {view.message}
          </p>
        </div>
      )}
      {view.items.length > 0 && (
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
          {view.items.map((item) => (
            <div key={item.label} className="flex flex-col gap-0.5">
              <dt className="text-muted-foreground text-xs">{item.label}</dt>
              <dd className="font-medium break-words">{item.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

defineDashboardExtension({
  pageBlocks: [
    {
      id: "order-metadata",
      title: "Rendelés adatai",
      location: {
        pageId: "order-detail",
        column: "main",
        position: { blockId: "custom-fields", order: "before" },
      },
      component: OrderMetadataBlock,
      shouldRender: (context) => buildOrderMetadataView(context.entity) !== null,
    },
  ],
  dataTables: [
    {
      pageId: "order-detail",
      blockId: "order-table",
      displayComponents: [
        {
          column: "configText",
          component: ({ value }) => (
            <span className="break-words whitespace-pre-wrap">
              {typeof value === "string" ? value : ""}
            </span>
          ),
        },
        {
          column: "productVariant",
          component: ({ value }: { value?: unknown }) => {
            const parsed = ProductVariantCellSchema.safeParse(value);

            if (!parsed.success) {
              return null;
            }

            const { name, product } = parsed.data;

            if (!product) {
              return <span className="break-words whitespace-pre-wrap">{name}</span>;
            }

            return (
              <div className="flex flex-col items-start gap-0.5 py-1">
                {/* The button molecule is whitespace-nowrap; a long name would
                    force the cell to one line and squeeze configText into
                    wrapping its every line — re-allow wrapping on the label. */}
                <DetailPageButton
                  id={product.id}
                  label={<span className="break-words whitespace-pre-wrap">{product.name}</span>}
                  href={`/products/${product.id}`}
                />
                {name !== product.name && (
                  <span className="text-muted-foreground text-xs">{name}</span>
                )}
              </div>
            );
          },
        },
      ],
      viewOptionDefaults: {
        columnVisibility: { configText: true },
      },
    },
  ],
  detailForms: [
    {
      pageId: "order-detail",
      extendDetailDocument: orderDetailExtension,
    },
  ],
});
