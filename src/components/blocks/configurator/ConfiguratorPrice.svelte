<script lang="ts">
  import type { ProductDefinition } from "@babasarok/product-definition";
  import { priceBreakdown } from "@/lib/configurator/priceBreakdown";
  import type { FieldPricePart } from "@/lib/configurator/behavior";
  import { liveUnitPrice } from "@/lib/configurator/livePrice";
  import type { ConfiguratorItem } from "@/lib/configurator/item.svelte";
  import type { i18n as I18n } from "i18next";
  import I18nGate from "@/components/ui/I18nGate.svelte";
  import type { Locale } from "@/lib/i18n";
  import type { CatalogPromotion } from "@/lib/catalog/mappers";
  import { applyCatalogPromotions } from "@/lib/catalog/promotions";
  import { formatMoney, surcharge } from "@/lib/basket/money";

  interface Props {
    locale: Locale;
    product: ConfiguratorItem;
    definition: ProductDefinition;
    /** The storefront currency the definition's prices are denominated in. */
    currencyCode: string;
    promotions?: readonly CatalogPromotion[];
  }

  const { locale, product, definition, currencyCode, promotions = [] }: Props = $props();

  const breakdown = $derived(priceBreakdown(product));

  const unitPrice = $derived(liveUnitPrice(definition, product.title, product) ?? undefined);
  const sale = $derived(
    unitPrice === undefined ? null : applyCatalogPromotions(unitPrice, promotions)
  );

  const price = $derived({
    ...breakdown,
    unitPrice,
    totalPrice: unitPrice === undefined ? undefined : unitPrice * product.count,
  });

  const activeOptions = $derived.by(() => {
    return price.options.filter(
      (opt): opt is FieldPricePart & { price: number } => opt.price !== undefined && opt.price > 0
    );
  });

  const hasBreakdown = $derived.by(() => {
    return activeOptions.length > 0 || price.priced_by_length || product.count > 1;
  });
</script>

<I18nGate {locale}>
  {#snippet children(i18n: I18n)}
    <div class="flex flex-col gap-1.5">
      <div class="w-full h-px bg-brown-200"></div>
      {#if hasBreakdown}
        <div class="flex flex-col gap-1 text-xs text-brown-600">
          <div class="flex justify-between">
            <p>{i18n.t("price.base")}</p>
            <p>
              {price.basePrice.price === undefined
                ? "??"
                : formatMoney(price.basePrice.price, currencyCode, locale)}
              {#if price.priced_by_length}
                /m
              {/if}
            </p>
          </div>

          {#each activeOptions as opt (opt.label)}
            <div class="flex justify-between">
              <p>{opt.label}</p>
              <p>{surcharge(opt.price, currencyCode, locale)}</p>
            </div>
          {/each}

          {#if price.priced_by_length}
            <div class="flex justify-between">
              <p>{i18n.t("price.perMeter")}</p>
              <p>
                {price.per_meter_price === undefined
                  ? "??"
                  : `${formatMoney(price.per_meter_price, currencyCode, locale)}/m`}
              </p>
            </div>
          {/if}

          {#if product.count > 1 && (activeOptions.length > 0 || price.priced_by_length)}
            <div class="flex justify-between font-medium text-brown-700">
              <p>{i18n.t("price.perUnit")}</p>
              <p>
                {price.unitPrice === undefined
                  ? "??"
                  : formatMoney(price.unitPrice, currencyCode, locale)}
              </p>
            </div>
          {/if}
        </div>

        <div class="w-full h-px bg-brown-200"></div>
      {/if}

      <div class="flex justify-between items-baseline pt-0.5">
        <p class="text-sm font-medium">
          {i18n.t("price.total")}
          {#if product.count > 1}
            <span class="text-xs font-normal text-brown-500"
              >({product.count} {i18n.t("common.piece")})</span
            >
          {/if}
        </p>
        <p class="text-base font-semibold text-brown-800">
          {#if price.totalPrice === undefined}
            --
          {:else if sale}
            <span class="mr-1.5 text-sm font-normal text-brown-400 line-through">
              {formatMoney(sale.originalPrice * product.count, currencyCode, locale)}
            </span>
            <span class="text-success-600">
              {formatMoney(sale.discountedPrice * product.count, currencyCode, locale)}
            </span>
          {:else}
            {formatMoney(price.totalPrice, currencyCode, locale)}
          {/if}
        </p>
      </div>
      {#if sale}
        <p class="text-right text-xs text-success-600">
          {sale.labels.join(", ")} (−{sale.percentOff}%)
        </p>
      {/if}
    </div>
  {/snippet}
</I18nGate>
