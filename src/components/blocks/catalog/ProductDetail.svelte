<script lang="ts">
  import { onMount } from "svelte";
  import type { i18n as I18n } from "i18next";
  import ConfiguratorOrder from "@/components/blocks/configurator/ConfiguratorOrder.svelte";
  import ReadyMadeOrder from "@/components/blocks/ready-made/ReadyMadeOrder.svelte";
  import I18nGate from "@/components/ui/I18nGate.svelte";
  import Markdown from "@/components/ui/Markdown.svelte";
  import ProductGallery from "@/components/ui/ProductGallery.svelte";
  import { toProductPageData } from "@/lib/catalog/productPage";
  import { productSaleBadge, promotionsForVariant } from "@/lib/catalog/promotions";
  import { remoteValue } from "@/lib/catalog/remote.svelte";
  import { bothReady, catalogStore } from "@/lib/catalog/store";
  import type { Locale } from "@/lib/i18n";
  import { productionTimeLabel } from "@/lib/productionTime";
  import { translateMessage } from "@/lib/i18next-client";
  import { storefrontState } from "@/lib/storefront/client";
  import type { StorefrontState } from "@/lib/storefront/policy";
  import { ASSET_BASE } from "@/lib/vendure/client";
  import CatalogState from "./CatalogState.svelte";
  import DetailNav from "./DetailNav.svelte";

  interface Props {
    locale: Locale;
    slug: string;
    shareUrl: string;
  }

  let { locale, slug, shareUrl }: Props = $props();

  const catalog = remoteValue(() => catalogStore.catalog(locale));
  const product = remoteValue(() => catalogStore.product(locale, slug));
  const remote = $derived(bothReady(catalog.current, product.current));

  /** The catalog resources load only after a storefront selection, so the currency is known before any price renders. */
  let storefront = $state<StorefrontState>(storefrontState.get());
  const currencyCode = $derived(
    storefront.status === "ready" ? storefront.selection.currency : undefined
  );

  onMount(() => storefrontState.subscribe((value) => (storefront = value)));

  function retry(): void {
    catalog.retry();
    product.retry();
  }

  $effect(() => {
    if (product.current.status !== "ready" || product.current.value === null) {
      return;
    }

    document.title = product.current.value.name;
  });
</script>

<CatalogState {locale} {remote} {retry}>
  {#snippet skeleton()}
    <div class="mb-12 grid animate-pulse grid-cols-1 gap-8 lg:grid-cols-2 lg:gap-16">
      <div class="bg-brown-100 h-75 rounded-[20px] sm:h-125"></div>
      <div class="flex flex-col gap-4">
        <div class="bg-brown-100 h-10 w-2/3 rounded-md"></div>
        <div class="bg-brown-100 h-5 w-full rounded-md"></div>
        <div class="bg-brown-100 h-5 w-5/6 rounded-md"></div>
        <div class="bg-brown-100 mt-6 h-64 rounded-[20px]"></div>
      </div>
    </div>
  {/snippet}

  {#snippet children([loadedCatalog, loadedProduct])}
    <I18nGate {locale}>
      {#snippet children(i18n: I18n)}
        {#if loadedProduct === null}
          <p class="py-12 text-center">{i18n.t("catalog.productNotFound")}</p>
        {:else}
          {@const page = toProductPageData(loadedProduct, loadedCatalog, locale, ASSET_BASE)}
          {@const sale = productSaleBadge(loadedProduct, loadedCatalog.promotions)}
          {@const configuratorPromotions =
            loadedProduct.variantIds[0] === undefined
              ? []
              : promotionsForVariant(
                  loadedProduct.variantIds[0],
                  loadedProduct.facetValueIds,
                  loadedCatalog.promotions
                )}
          <div class="relative z-1 mb-12">
            <div class="grid grid-cols-1 items-start justify-start gap-8 lg:grid-cols-2 lg:gap-16">
              <div class="lg:sticky">
                <ProductGallery
                  images={page.gallery}
                  previousLabel={i18n.t("common.previousImage")}
                  nextLabel={i18n.t("common.nextImage")}
                />
              </div>
              <div class="flex flex-col text-left">
                <h1 class="text-h2 text-headings">{loadedProduct.name}</h1>
                {#if loadedProduct.shortDescription}
                  <p class="mt-3">{loadedProduct.shortDescription}</p>
                {/if}
                <div class="mt-3 flex flex-wrap gap-2">
                  {#snippet badge(text: string)}
                    <span
                      class="text-body inline-block self-start rounded-full bg-sand-100 px-3 py-1 text-xs text-sand-800"
                    >
                      {text}
                    </span>
                  {/snippet}
                  {#if sale}
                    <span
                      class="inline-block self-start rounded-full bg-success-600 px-3 py-1 text-xs font-semibold text-white"
                    >
                      {sale.text} · {sale.label}
                    </span>
                  {/if}
                  {#if page.kind === "ready-made"}
                    {@render badge(i18n.t("readyMade.badge"))}
                  {/if}
                  {@render badge(
                    translateMessage(i18n, "productionTime.badge", {
                      time: productionTimeLabel(loadedProduct.productionTimeDays, (key, vars) =>
                        translateMessage(i18n, key, vars)
                      ),
                    })
                  )}
                </div>
                <div class="mt-6">
                  {#if page.kind === "configurator" && currencyCode !== undefined}
                    <ConfiguratorOrder
                      {locale}
                      slug={loadedProduct.slug}
                      product={page.configuratorProduct}
                      definition={page.definition}
                      products={page.configuratorCatalog}
                      productGroups={page.productGroups}
                      slugByProductId={page.slugByProductId}
                      threadColors={page.threadColors}
                      {currencyCode}
                      promotions={configuratorPromotions}
                    />
                  {:else if page.kind === "ready-made"}
                    <ReadyMadeOrder
                      {locale}
                      slug={loadedProduct.slug}
                      ordering={page.ordering}
                      promotions={loadedCatalog.promotions}
                      facetValueIds={loadedProduct.facetValueIds}
                    />
                  {/if}
                </div>
              </div>
            </div>

            {#if loadedProduct.description}
              <Markdown source={loadedProduct.description} class="mt-12" />
            {/if}
          </div>

          <div class="relative z-1 lg:mx-auto lg:w-10/12">
            <DetailNav
              previous={page.previous}
              next={page.next}
              previousLabel={i18n.t("common.previous")}
              nextLabel={i18n.t("common.next")}
              {shareUrl}
            />
          </div>
        {/if}
      {/snippet}
    </I18nGate>
  {/snippet}
</CatalogState>
