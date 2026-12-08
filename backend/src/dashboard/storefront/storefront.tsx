/**
 * Dashboard extension for the StorefrontScopePlugin: with the default
 * channel active (the admin superset, ADR 0025) the variant page's price
 * block shows no price — no shop reads the default channel's prices — and
 * points to where prices are set. The tax category stays editable there.
 *
 * Type-checked by src/dashboard/tsconfig.json (`check:dashboard`); at build
 * time the dashboard's vite pipeline bundles this file.
 */
import type { ReactElement } from "react";
import {
  defineDashboardExtension,
  DetailFormGrid,
  FormFieldWrapper,
  TaxCategorySelector,
} from "@vendure/dashboard";
import type { PageContextValue } from "@vendure/dashboard";

defineDashboardExtension({
  detailForms: [
    {
      pageId: "product-variant-detail",
      extendDetailDocument: `
        query StorefrontChannelActive {
          productVariant {
            storefrontChannelActive
          }
        }
      `,
    },
  ],
  pageBlocks: [
    {
      id: "default-channel-price-and-tax",
      title: "Ár és adó",
      location: {
        pageId: "product-variant-detail",
        column: "main",
        position: { blockId: "price-and-tax", order: "replace" },
      },
      shouldRender: isDefaultChannelVariant,
      component: DefaultChannelPriceBlock,
    },
  ],
});

function isDefaultChannelVariant(context: PageContextValue): boolean {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access -- PageContextValue.entity is typed `any` by the dashboard's own contract (page-provider.tsx); there is no typed alternative for extension blocks
  const active: unknown = context.entity?.storefrontChannelActive;

  return active === false;
}

function DefaultChannelPriceBlock({ context }: { context: PageContextValue }): ReactElement {
  const form = context.form;

  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted-foreground text-sm" data-testid="default-channel-price-note">
        Az alapértelmezett csatorna az áruházak közös nézete: az árait egyik áruház sem olvassa. A
        késztermék árait a termék oldalán, az „Áruházak” kártyán adhatod meg áruházanként; a
        konfigurátoros termékét a definíció szerkesztőjében.
      </p>
      {form !== undefined && (
        <DetailFormGrid>
          <FormFieldWrapper
            control={form.control}
            name="taxCategoryId"
            label="Adókategória"
            render={({ field }) => (
              <TaxCategorySelector value={taxCategoryIdOf(field)} onChange={field.onChange} />
            )}
          />
        </DetailFormGrid>
      )}
    </div>
  );
}

function taxCategoryIdOf(field: { value: unknown }): string | undefined {
  return typeof field.value === "string" ? field.value : undefined;
}
