<script lang="ts">
  import Icon from "@iconify/svelte";
  import { fade } from "svelte/transition";
  import { lineRows, type Labels } from "@/lib/basket/lineRows";
  import { formatMoney } from "@/lib/basket/money";
  import { refusalText } from "@/lib/basket/refusalText";
  import type { OrderLine } from "@/lib/basket/schemas";
  import type { PriceChange } from "@/lib/basket/stale";
  import { lineSetState, partnerPath, type PartnerLink } from "@/lib/basket/setDiscounts";
  import { ASSET_BASE } from "@/lib/vendure/client";
  import { imageUrl } from "@/lib/vendure/imageUrl";
  import type { i18n as I18n } from "i18next";
  import I18nGate from "@/components/ui/I18nGate.svelte";
  import { localizedPath, VENDURE_LANGUAGE_CODE, type Locale } from "@/lib/i18n";

  interface Props {
    locale: Locale;
    line: OrderLine;
    currencyCode: string;
    labels: Labels;
    partnerLinks: PartnerLink[];
    priceChange: PriceChange | undefined;
    highlighted: boolean;
    busy: boolean;
    /** Undefined renders the line read-only: a placed order's lines cannot change. */
    onRemove: (() => void) | undefined;
  }

  let {
    locale,
    line,
    currencyCode,
    labels,
    partnerLinks,
    priceChange,
    highlighted,
    busy,
    onRemove,
  }: Props = $props();

  const product = $derived(line.productVariant.product);
  const rows = $derived(lineRows(line, labels, VENDURE_LANGUAGE_CODE[locale]));
  const setState = $derived(lineSetState(line));
  const thumbnail = $derived(
    product.featuredAsset
      ? imageUrl(
          product.featuredAsset.source,
          "card-sm",
          ASSET_BASE,
          product.featuredAsset.focalPoint
        )
      : null
  );
</script>

<I18nGate {locale}>
  {#snippet children(i18n: I18n)}
    <article
      out:fade={{ duration: 200 }}
      class={[
        "relative flex flex-col gap-3 rounded-xl border bg-white p-4 transition-all",
        highlighted
          ? "border-success-600 ring-2 ring-success-600"
          : line.invalidReason
            ? "border-danger-500"
            : "border-brown-200",
      ]}
      data-testid="checkout-line"
    >
      <div class="flex items-start gap-3">
        {#if thumbnail}
          <img
            src={thumbnail}
            alt={product.name}
            class="size-16 shrink-0 rounded-lg object-cover"
          />
        {:else}
          <div
            class="grid size-16 shrink-0 place-items-center rounded-lg bg-brown-50 text-brown-400"
          >
            <Icon icon="mdi:image-outline" class="text-2xl" />
          </div>
        {/if}
        <div class="flex flex-col gap-1 flex-1">
          <h3 class="min-w-0 flex-1 text-base font-medium leading-tight text-dark">
            {product.name}
          </h3>

          <div class="flex gap-3 py-1 justify-between">
            <div class="flex items-center gap-3">
              <span class="text-xs select-none">{line.quantity} {i18n.t("common.piece")}</span>
            </div>
            <p class="text-sm font-medium text-dark">
              {#if line.discountedLinePriceWithTax < line.linePriceWithTax}
                <span class="mr-1.5 text-xs font-normal text-brown-400 line-through">
                  {formatMoney(line.linePriceWithTax, currencyCode, locale)}
                </span>
              {/if}
              {formatMoney(line.discountedLinePriceWithTax, currencyCode, locale)}
            </p>
          </div>
        </div>
      </div>
      {#if rows.length > 0}
        <dl class="flex flex-wrap gap-1 text-xs">
          {#each rows as row (row.label)}
            <div class="flex gap-1 max-w-full">
              <dt class="text-brown-700 font-medium whitespace-nowrap">{row.label}:</dt>
              <dd class="text-brown-700 whitespace-nowrap text-ellipsis overflow-hidden">
                {row.value}
              </dd>
            </div>
          {/each}
        </dl>
      {/if}
      {#if onRemove !== undefined}
        <div class="flex items-center gap-3 text-sm pt-1">
          <a
            href={localizedPath(`/product/${product.slug}/?line=${line.id}`, locale)}
            class="flex text-xs items-center gap-1 font-medium underline text-brown-600 transition-colors hover:text-brown-700"
          >
            <Icon icon="mdi:pencil" class="shrink-0 text-base" />
            {i18n.t("basket.edit")}
          </a>
          <div class="h-4 border-l border-brown-200"></div>
          <button
            type="button"
            onclick={onRemove}
            disabled={busy}
            aria-label={i18n.t("basket.remove")}
            class="flex cursor-pointer items-center gap-1 text-brown-500 transition-colors hover:text-danger-500 text-base"
          >
            <Icon icon="mdi:delete-outline" class="shrink-0" />
          </button>
        </div>
      {/if}

      {#if line.invalidReason || setState || priceChange}
        <div class="flex flex-col items-start justify-between gap-2 border-t border-brown-100 pt-3">
          {#if line.invalidReason}
            <p
              data-testid="line-invalid-reason"
              class="flex items-start gap-1 rounded-lg bg-danger-500/10 p-2 text-sm text-danger-500"
            >
              <Icon icon="mdi:alert-circle" class="mt-0.5 shrink-0" />
              {refusalText(i18n, line.invalidReason)}
            </p>
          {/if}
          {#if setState}
            <p
              class="flex flex-wrap items-center gap-2 text-xs text-brown-600"
              data-testid="line-set-state"
            >
              {#if setState.kind === "active"}
                {i18n.t("basket.setState.active", {
                  title: setState.title,
                  units: setState.coveredUnits,
                })}
              {:else if setState.kind === "pending-partner"}
                {i18n.t("basket.setState.pendingPartner", { title: setState.title })}
              {:else}
                {i18n.t("basket.setState.pendingMaterial", { title: setState.title })}
              {/if}
              {#if setState.kind === "pending-material" && setState.syncFromLineId}
                <a
                  href={localizedPath(
                    `/product/${product.slug}/?line=${line.id}&syncFrom=${setState.syncFromLineId}`,
                    locale
                  )}
                  class="flex items-center gap-1 rounded-full border border-brown-200 px-3 py-1 font-medium transition-all hover:bg-brown-100"
                >
                  <Icon icon="mdi:sync" class="shrink-0" />
                  {i18n.t("basket.syncMaterial")}
                </a>
              {/if}
              {#if setState.kind === "pending-partner"}
                {#each partnerLinks as partner (partner.slug)}
                  <a
                    href={partnerPath(partner, line, locale)}
                    data-testid="set-partner-link"
                    class="flex items-center gap-1 rounded-full border border-brown-200 px-3 py-1 font-medium transition-all hover:bg-brown-100"
                  >
                    {partner.name}
                  </a>
                {/each}
              {/if}
            </p>
          {/if}

          {#if priceChange}
            <p class="flex items-start gap-1 rounded-lg bg-warning-50 p-2 text-sm text-warning-800">
              <Icon icon="mdi:alert-circle" class="mt-0.5 shrink-0" />
              {i18n.t("order.priceChanged", {
                shown: formatMoney(priceChange.shown, currencyCode, locale),
                actual: formatMoney(priceChange.actual, currencyCode, locale),
              })}
            </p>
          {/if}
        </div>
      {/if}
    </article>
  {/snippet}
</I18nGate>
