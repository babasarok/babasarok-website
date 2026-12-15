<script lang="ts">
  import Icon from "@iconify/svelte";
  import LineCard from "./LineCard.svelte";
  import SetChips from "./SetChips.svelte";
  import CouponField from "./CouponField.svelte";
  import PromotionNudges from "@/components/blocks/basket/PromotionNudges.svelte";
  import { formatMoney } from "@/lib/basket/money";
  import {
    shippingDiscountLabels,
    subtotalBeforeDiscounts,
    summaryDiscounts,
  } from "@/lib/basket/coupons";
  import type { Labels } from "@/lib/basket/lineRows";
  import type { Result } from "@/lib/basket/api";
  import type { Order, OrderLine } from "@/lib/basket/schemas";
  import { partnerLinks, type SetMembers } from "@/lib/basket/setDiscounts";
  import { priceChange, type PriceChange, type ShownPrices } from "@/lib/basket/stale";
  import type { i18n as I18n } from "i18next";
  import I18nGate from "@/components/ui/I18nGate.svelte";
  import type { Locale } from "@/lib/i18n";

  interface Props {
    locale: Locale;
    order: Order;
    labels: Labels;
    setMembers: SetMembers;
    highlightedLines: readonly string[];
    basketInfo?: string | undefined;
    shownPrices?: ShownPrices | undefined;
    busy?: boolean;
    onHighlight: (lineIds: readonly string[]) => void;
    /** Undefined renders the lines read-only: a placed order's lines cannot change. */
    onRemoveLine: ((lineId: string) => void) | undefined;
    /** Undefined renders the summary read-only: a placed order's coupons cannot change. */
    onApplyCoupon: ((code: string) => Promise<Result<Order>>) | undefined;
    onRemoveCoupon: ((code: string) => Promise<Result<Order>>) | undefined;
  }

  let {
    locale,
    order,
    labels,
    setMembers,
    highlightedLines,
    basketInfo,
    shownPrices,
    busy = false,
    onHighlight,
    onRemoveLine,
    onApplyCoupon,
    onRemoveCoupon,
  }: Props = $props();

  const shippingLine = $derived(order.shippingLines.at(0));
  const shippingFree = $derived(
    shippingLine !== undefined && shippingLine.priceWithTax > 0 && order.shippingWithTax === 0
  );
  const shippingDiscounted = $derived(
    shippingLine !== undefined &&
      shippingLine.priceWithTax > order.shippingWithTax &&
      order.shippingWithTax > 0
  );
  const shippingLabels = $derived(shippingDiscountLabels(order));
  const discounts = $derived(summaryDiscounts(order));

  function linePriceChange(line: OrderLine): PriceChange | undefined {
    if (shownPrices === undefined) {
      return undefined;
    }

    return priceChange(line, shownPrices);
  }
</script>

<I18nGate {locale}>
  {#snippet children(i18n: I18n)}
    <div class="flex flex-col gap-4">
      {#each order.lines as line (line.id)}
        <LineCard
          {locale}
          {line}
          currencyCode={order.currencyCode}
          {labels}
          partnerLinks={partnerLinks(line, order, setMembers)}
          priceChange={linePriceChange(line)}
          highlighted={highlightedLines.includes(line.id)}
          {busy}
          onRemove={onRemoveLine === undefined ? undefined : () => onRemoveLine(line.id)}
        />
      {/each}

      <SetChips {locale} {order} {onHighlight} />

      {#if onRemoveLine !== undefined}
        <PromotionNudges {locale} {order} {i18n} />
      {/if}

      {#if basketInfo}
        <div class="flex items-start gap-2 rounded-lg bg-brown-100 p-2 text-xs text-brown-600">
          <Icon icon="mdi:information-outline" class="mt-0.5 shrink-0" />
          <span>{basketInfo}</span>
        </div>
      {/if}

      {#if onApplyCoupon !== undefined && onRemoveCoupon !== undefined}
        <CouponField {locale} {order} {busy} {onApplyCoupon} {onRemoveCoupon} />
      {/if}

      <div class="flex flex-col gap-1 rounded-xl bg-brown-50 p-4 text-sm text-body">
        <div class="flex items-center justify-between gap-4">
          <span>{i18n.t("checkout.subtotal")}</span>
          <span>{formatMoney(subtotalBeforeDiscounts(order), order.currencyCode, locale)}</span>
        </div>
        {#each discounts as discount (discount.key)}
          <div class="flex items-center justify-between gap-4">
            <span>
              {discount.code === null
                ? discount.label
                : i18n.t("checkout.coupon.discount", { code: discount.code })}
            </span>
            <span class="text-success-600">
              −{formatMoney(Math.abs(discount.amountWithTax), order.currencyCode, locale)}
            </span>
          </div>
        {/each}
        <div class="flex items-center justify-between gap-4">
          <span>
            {i18n.t("checkout.shipping")}
            {#if shippingLabels.length > 0}
              <span class="block text-xs text-success-600">{shippingLabels.join(", ")}</span>
            {/if}
          </span>
          <span class="text-right">
            {#if shippingLine === undefined}
              <span class="text-brown-500 italic">{i18n.t("checkout.shippingLater")}</span>
            {:else if shippingFree}
              <span class="mr-1 line-through opacity-60">
                {formatMoney(shippingLine.priceWithTax, order.currencyCode, locale)}
              </span>
              <span class="text-success-600">{i18n.t("checkout.free")}</span>
            {:else if shippingDiscounted}
              <span class="mr-1 line-through opacity-60">
                {formatMoney(shippingLine.priceWithTax, order.currencyCode, locale)}
              </span>
              <span class="text-success-600">
                {formatMoney(order.shippingWithTax, order.currencyCode, locale)}
              </span>
            {:else}
              {formatMoney(order.shippingWithTax, order.currencyCode, locale)}
            {/if}
          </span>
        </div>
        <div class="mt-1 flex items-center justify-between gap-4 border-t border-brown-200 pt-2">
          <span class="text-lg font-medium uppercase">{i18n.t("checkout.total")}</span>
          <span data-testid="checkout-total" class="text-lg font-semibold text-dark">
            {formatMoney(order.totalWithTax, order.currencyCode, locale)}
          </span>
        </div>
      </div>
    </div>
  {/snippet}
</I18nGate>
