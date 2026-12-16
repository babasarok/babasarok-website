<script lang="ts">
  import { onMount } from "svelte";
  import type { i18n as I18n } from "i18next";
  import ConfiguratorOrder from "@/components/blocks/configurator/ConfiguratorOrder.svelte";
  import ReadyMadeOrder from "@/components/blocks/ready-made/ReadyMadeOrder.svelte";
  import I18nGate from "@/components/ui/I18nGate.svelte";
  import Markdown from "@/components/ui/Markdown.svelte";
  import ProductGallery from "@/components/ui/ProductGallery.svelte";
  import { formatMoney } from "@/lib/basket/money";
  import { toProductPageData } from "@/lib/catalog/productPage";
  import {
    productConditionalOffers,
    productNamesForVariants,
    productSaleBadge,
    promotionsForVariant,
    storewidePromotions,
    type ProductOffer,
    type PromotionReward,
  } from "@/lib/catalog/promotions";
  import { remoteValue } from "@/lib/catalog/remote.svelte";
  import { bothReady, catalogStore } from "@/lib/catalog/store";
  import type { Locale } from "@/lib/i18n";
  import { trackMetaViewContent } from "@/lib/metaEvents";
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
  let selectedVariantId = $state<string>();
  const currencyCode = $derived(
    storefront.status === "ready" ? storefront.selection.currency : undefined
  );

  onMount(() => storefrontState.subscribe((value) => (storefront = value)));

  $effect(() => {
    if (slug !== "") {
      selectedVariantId = undefined;
    }
  });

  function formatReward(i18n: I18n, reward: PromotionReward, currency: string | undefined): string {
    if (reward.kind === "percentage") {
      return i18n.t("promotions.rewardPercentage", { percent: reward.value });
    }

    if (reward.kind === "fixed") {
      return i18n.t("promotions.rewardFixed", {
        amount:
          currency === undefined
            ? String(reward.value)
            : formatMoney(reward.value, currency, locale),
      });
    }

    if (reward.kind === "freeShipping") {
      return i18n.t("promotions.rewardFreeShipping");
    }

    return "";
  }

  function formatOffer(
    i18n: I18n,
    offer: ProductOffer,
    currency: string | undefined,
    catalogProducts: ReadonlyArray<{ name: string; variantIds: readonly string[] }>
  ): string {
    if (offer.kind === "buyXGetY") {
      const productsX = productNamesForVariants(offer.variantIdsX, catalogProducts).join(", ");
      const productsY = productNamesForVariants(offer.variantIdsY, catalogProducts).join(", ");

      if (productsX !== "" && productsY !== "") {
        return i18n.t("promotions.buyXGetYNamed", {
          amountX: offer.amountX,
          productsX,
          amountY: offer.amountY,
          productsY,
        });
      }

      return i18n.t("promotions.buyXGetY", {
        amountX: offer.amountX,
        amountY: offer.amountY,
      });
    }

    if (offer.kind === "multiBuy") {
      return i18n.t("promotions.multiBuy", {
        count: offer.minimum,
        reward: formatReward(i18n, offer.reward, currency),
      });
    }

    if (offer.kind === "minimumOrder") {
      return i18n.t("promotions.minimumOrder", {
        amount:
          currency === undefined
            ? String(offer.amount)
            : formatMoney(offer.amount, currency, locale),
        reward: formatReward(i18n, offer.reward, currency),
      });
    }

    const reward = formatReward(i18n, offer.reward, currency);

    if (offer.role === "orderTrigger") {
      return i18n.t("promotions.orderTrigger", { reward });
    }

    const partnerNames = productNamesForVariants(offer.partnerVariantIds, catalogProducts).join(
      ", "
    );

    if (partnerNames === "") {
      return reward;
    }

    if (offer.role === "trigger") {
      return i18n.t("promotions.crossSellTrigger", { products: partnerNames, reward });
    }

    return i18n.t("promotions.crossSellReward", { products: partnerNames, reward });
  }

  function retry(): void {
    catalog.retry();
    product.retry();
  }

  let viewedProductSlug: string | undefined;

  $effect(() => {
    if (product.current.status !== "ready" || product.current.value === null) {
      return;
    }

    const loaded = product.current.value;

    document.title = loaded.name;

    if (currencyCode === undefined || loaded.slug === viewedProductSlug) {
      return;
    }

    const contentId = selectedVariantId ?? loaded.variantIds[0];

    if (!contentId) {
      return;
    }

    viewedProductSlug = loaded.slug;
    trackMetaViewContent({
      contentId,
      currency: currencyCode,
      contentName: loaded.name,
    });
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
          {@const activeVariantId = page.kind === "ready-made" ? selectedVariantId : undefined}
          {@const sale = productSaleBadge(
            loadedProduct,
            loadedCatalog.promotions,
            currencyCode,
            locale,
            activeVariantId
          )}
          {@const notices = storewidePromotions(loadedCatalog.promotions).filter(
            (notice) => notice.kind !== "orderPercentage"
          )}
          {@const offers = productConditionalOffers(
            loadedProduct,
            loadedCatalog.promotions,
            activeVariantId
          )}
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
                  {#each notices as notice (notice.key)}
                    <span
                      class="inline-block self-start rounded-full bg-success-50 px-3 py-1 text-xs font-medium text-success-800 border border-success-200"
                    >
                      {#if notice.kind === "freeShipping"}
                        {i18n.t("promotions.freeShipping")}
                      {:else}
                        {i18n.t("promotions.orderFixed", {
                          amount:
                            currencyCode === undefined
                              ? String(notice.value)
                              : formatMoney(notice.value, currencyCode, locale),
                        })}
                      {/if}
                    </span>
                  {/each}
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
                {#if offers.length > 0}
                  <div class="mt-3 flex flex-col gap-1.5">
                    {#each offers as offer (offer.key)}
                      <p
                        class="rounded-lg border border-success-200 bg-success-50 px-3 py-2 text-xs text-success-800"
                      >
                        <span class="font-semibold">{offer.name}:</span>
                        {formatOffer(i18n, offer, currencyCode, loadedCatalog.products)}
                      </p>
                    {/each}
                  </div>
                {/if}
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
                      onSelectVariant={(variantId) => (selectedVariantId = variantId)}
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
