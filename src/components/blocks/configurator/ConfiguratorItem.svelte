<script lang="ts">
  import Icon from "@iconify/svelte";
  import IconButton from "@/components/ui/IconButton.svelte";
  import type { HTMLAttributes } from "svelte/elements";
  import ConfiguratorFields from "./ConfiguratorFields.svelte";
  import type { CatalogPromotion } from "@/lib/catalog/mappers";
  import type { ConfiguratorThreadColor } from "@/lib/configurator/types";
  import type { ProductDefinition } from "@babasarok/product-definition";
  import type { ConfiguratorItem } from "@/lib/configurator/item.svelte";
  import ConfiguratorPrice from "./ConfiguratorPrice.svelte";
  import type { i18n as I18n } from "i18next";
  import I18nGate from "@/components/ui/I18nGate.svelte";
  import type { Locale } from "@/lib/i18n";

  interface Props extends HTMLAttributes<HTMLDivElement> {
    locale: Locale;
    onClose?: (() => void) | undefined;
    product: ConfiguratorItem;
    definition: ProductDefinition;
    threadColors: ConfiguratorThreadColor[];
    /** The storefront currency the definition's prices are denominated in. */
    currencyCode: string;
    promotions?: readonly CatalogPromotion[];
    onChange?: (product: ConfiguratorItem) => void;
    /** Drop the card chrome and title header so it reads as part of the page
     * (used on the product page, where the page already shows the title). */
    bare?: boolean;
  }

  let {
    locale,
    onClose,
    product,
    definition,
    threadColors,
    currencyCode,
    promotions = [],
    onChange,
    bare = false,
    class: className,
    ...rest
  }: Props = $props();
</script>

<I18nGate {locale}>
  {#snippet children(_i18n: I18n)}
    <div
      {...rest}
      class={[
        "flex flex-col w-full",
        bare ? "gap-4" : "gap-2 rounded-xl border shadow-md border-brown-200 p-2",
        className,
      ]}
    >
      {#if !bare}
        <div class="flex items-center">
          <div class="flex items-center gap-2 flex-1 overflow-hidden">
            {#if product.icon}
              <div
                class="shrink-0 w-8 h-8 bg-brown-400 rounded-full flex items-center justify-center fill-white text-white"
              >
                <div
                  class="bg-white w-6 h-6"
                  style={`-webkit-mask-image: url(${product.icon.src}); mask-image: url(${product.icon.src}); -webkit-mask-size: contain; mask-size: contain; -webkit-mask-position: center; mask-position: center; -webkit-mask-repeat: no-repeat; mask-repeat: no-repeat;`}
                ></div>
              </div>
            {:else}
              <Icon icon="mdi:circle" class="text-brown-400 text-4xl shrink-0" />
            {/if}
            <p class="whitespace-nowrap overflow-hidden text-ellipsis">{product.title}</p>
          </div>
          {#if onClose}
            <IconButton class="shrink-0" type="button" onclick={onClose}>
              <Icon icon="mdi:close" />
            </IconButton>
          {/if}
        </div>
        <div class="w-full h-0.5 bg-brown-200"></div>
      {/if}
      <ConfiguratorFields {product} {threadColors} {onChange} {locale} {currencyCode} />
      <ConfiguratorPrice {product} {definition} {locale} {currencyCode} {promotions} />
    </div>
  {/snippet}
</I18nGate>
