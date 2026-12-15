<script lang="ts">
  import { onMount } from "svelte";
  import ProductList from "@/components/blocks/product/ProductList.svelte";
  import ProductListSkeleton from "@/components/blocks/product/ProductListSkeleton.svelte";
  import { toProductListData } from "@/lib/catalog/listItems";
  import { remoteValue } from "@/lib/catalog/remote.svelte";
  import type { Catalog } from "@/lib/catalog";
  import { catalogStore } from "@/lib/catalog/store";
  import type { Locale } from "@/lib/i18n";
  import { storefrontState } from "@/lib/storefront/client";
  import type { StorefrontState } from "@/lib/storefront/policy";
  import { ASSET_BASE } from "@/lib/vendure/client";
  import CatalogState from "./CatalogState.svelte";

  interface Props {
    locale: Locale;
  }

  let { locale }: Props = $props();

  const catalog = remoteValue(() => catalogStore.catalog(locale));
  let storefront = $state<StorefrontState>(storefrontState.get());
  const currencyCode = $derived(
    storefront.status === "ready" ? storefront.selection.currency : undefined
  );

  onMount(() => storefrontState.subscribe((value) => (storefront = value)));
</script>

<CatalogState {locale} remote={catalog.current} retry={catalog.retry}>
  {#snippet skeleton()}
    <ProductListSkeleton />
  {/snippet}

  {#snippet children(loaded: Catalog)}
    {@const list = toProductListData(
      loaded.products,
      loaded.groups,
      ASSET_BASE,
      locale,
      loaded.promotions,
      currencyCode
    )}
    <ProductList {locale} items={list.items} sets={list.sets} popularOrder={list.popularOrder} />
  {/snippet}
</CatalogState>
