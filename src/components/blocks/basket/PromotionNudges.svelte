<script lang="ts">
  import Icon from "@iconify/svelte";
  import type { i18n as I18n } from "i18next";
  import { formatMoney } from "@/lib/basket/money";
  import {
    facetsByVariant,
    promotionNudges,
    type PromotionNudge,
  } from "@/lib/basket/promotionNudges";
  import type { Order } from "@/lib/basket/schemas";
  import { productNamesForVariants, type PromotionReward } from "@/lib/catalog/promotions";
  import { remoteValue } from "@/lib/catalog/remote.svelte";
  import { catalogStore } from "@/lib/catalog/store";
  import type { Locale } from "@/lib/i18n";

  interface Props {
    locale: Locale;
    order: Order;
    i18n: I18n;
  }

  let { locale, order, i18n }: Props = $props();

  const catalog = remoteValue(() => catalogStore.catalog(locale));

  const catalogProducts = $derived(
    catalog.current.status === "ready" ? catalog.current.value.products : []
  );

  const nudges = $derived(
    catalog.current.status === "ready"
      ? promotionNudges(
          order,
          catalog.current.value.promotions,
          facetsByVariant(catalog.current.value.products)
        )
      : []
  );

  function rewardLabel(reward: PromotionReward): string {
    if (reward.kind === "percentage") {
      return i18n.t("promotions.rewardPercentage", { percent: reward.value });
    }

    if (reward.kind === "fixed") {
      return i18n.t("promotions.rewardFixed", {
        amount: formatMoney(reward.value, order.currencyCode, locale),
      });
    }

    if (reward.kind === "freeShipping") {
      return i18n.t("promotions.rewardFreeShipping");
    }

    return "";
  }

  function nudgeText(nudge: PromotionNudge): string {
    if (nudge.kind === "spendMore") {
      return i18n.t("promotions.nudgeSpendMore", {
        remaining: formatMoney(nudge.remaining, order.currencyCode, locale),
        reward: rewardLabel(nudge.reward),
        name: nudge.name,
      });
    }

    if (nudge.kind === "addMoreQuantity") {
      return i18n.t("promotions.nudgeAddQuantity", {
        count: nudge.remaining,
        reward: rewardLabel(nudge.reward),
        name: nudge.name,
      });
    }

    if (nudge.kind === "addRewardItem") {
      const products = productNamesForVariants(nudge.variantIdsY, catalogProducts).join(", ");

      if (products !== "") {
        return i18n.t("promotions.nudgeAddRewardNamed", {
          count: nudge.remainingY,
          products,
          name: nudge.name,
        });
      }

      return i18n.t("promotions.nudgeAddReward", {
        count: nudge.remainingY,
        name: nudge.name,
      });
    }

    if (nudge.kind === "addTriggerItem") {
      const productsX = productNamesForVariants(nudge.variantIdsX, catalogProducts).join(", ");
      const productsY = productNamesForVariants(nudge.variantIdsY, catalogProducts).join(", ");

      if (productsX !== "" && productsY !== "") {
        return i18n.t("promotions.nudgeAddTriggerNamed", {
          count: nudge.remainingX,
          productsX,
          amountY: nudge.amountY,
          productsY,
          name: nudge.name,
        });
      }

      return i18n.t("promotions.nudgeAddTrigger", {
        count: nudge.remainingX,
        amountY: nudge.amountY,
        name: nudge.name,
      });
    }

    const rewardProducts = productNamesForVariants(nudge.rewardVariantIds, catalogProducts).join(
      ", "
    );

    if (rewardProducts !== "") {
      return i18n.t("promotions.nudgeCrossSellNamed", {
        products: rewardProducts,
        reward: rewardLabel(nudge.reward),
        name: nudge.name,
      });
    }

    return i18n.t("promotions.nudgeCrossSell", {
      name: nudge.name,
      reward: rewardLabel(nudge.reward),
    });
  }
</script>

{#if nudges.length > 0}
  <div class="flex flex-col gap-1.5">
    {#each nudges as nudge (nudge.key)}
      <div
        class="flex items-start gap-2 rounded-lg border border-success-200 bg-success-50 p-2 text-xs text-success-800"
      >
        <Icon icon="mdi:tag-outline" class="mt-0.5 shrink-0 text-sm" />
        <span>{nudgeText(nudge)}</span>
      </div>
    {/each}
  </div>
{/if}
