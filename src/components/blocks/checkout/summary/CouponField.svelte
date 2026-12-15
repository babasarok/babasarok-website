<script lang="ts">
  import Icon from "@iconify/svelte";
  import ActionButton from "@/components/ui/ActionButton.svelte";
  import TextInput from "@/components/ui/TextInput.svelte";
  import I18nGate from "@/components/ui/I18nGate.svelte";
  import type { i18n as I18n } from "i18next";
  import type { Locale } from "@/lib/i18n";
  import type { Result } from "@/lib/basket/api";
  import { reasonText, type Reason } from "@/lib/basket/refusalText";
  import type { Order } from "@/lib/basket/schemas";
  import { isCouponEffective } from "@/lib/basket/coupons";

  interface Props {
    locale: Locale;
    order: Order;
    busy?: boolean;
    onApplyCoupon: (code: string) => Promise<Result<Order>>;
    onRemoveCoupon: (code: string) => Promise<Result<Order>>;
  }

  let { locale, order, busy = false, onApplyCoupon, onRemoveCoupon }: Props = $props();

  const id = $props.id();
  let code = $state("");
  let failure = $state<Reason | null>(null);

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const trimmed = code.trim();

    if (trimmed === "") {
      return;
    }

    const result = await onApplyCoupon(trimmed);

    if (result.ok) {
      code = "";
      failure = null;
      return;
    }

    failure = result.failure.reason;
  }

  async function remove(coupon: string): Promise<void> {
    const result = await onRemoveCoupon(coupon);

    if (result.ok) {
      failure = null;
      return;
    }

    failure = result.failure.reason;
  }
</script>

<I18nGate {locale}>
  {#snippet children(i18n: I18n)}
    <div class="flex flex-col gap-2">
      {#each order.couponCodes as coupon (coupon)}
        <div class="flex flex-col gap-1">
          <div
            class="flex items-center justify-between gap-2 rounded-full bg-sand-100 px-3 py-1 text-sm text-brown-700"
          >
            <span class="flex min-w-0 items-center gap-1.5">
              <Icon icon="mdi:tag-outline" class="shrink-0 text-base" />
              <span class="truncate">{coupon}</span>
            </span>
            <button
              type="button"
              class="shrink-0 cursor-pointer text-brown-500 transition-colors hover:text-brown-700"
              aria-label={i18n.t("checkout.coupon.remove", { code: coupon })}
              disabled={busy}
              onclick={() => void remove(coupon)}
            >
              <Icon icon="mdi:close" class="text-base" />
            </button>
          </div>
          {#if !isCouponEffective(order, coupon)}
            <p class="flex items-center gap-1 px-2 text-xs text-brown-500">
              <Icon icon="mdi:information-outline" class="size-3.5 shrink-0" />
              <span>{i18n.t("checkout.coupon.notYetMet")}</span>
            </p>
          {/if}
        </div>
      {/each}

      <form class="flex flex-col gap-1" onsubmit={(event) => void submit(event)}>
        <label for={id} class="text-sm font-medium text-body">
          {i18n.t("checkout.coupon.label")}
        </label>
        <div class="flex items-start gap-2">
          <TextInput
            {id}
            name="couponCode"
            type="text"
            autocomplete="off"
            placeholder={i18n.t("checkout.coupon.placeholder")}
            aria-describedby={failure === null ? undefined : `${id}-failure`}
            bind:value={code}
            disabled={busy}
          />
          <ActionButton
            type="submit"
            variant="contained"
            class="h-9 shrink-0 px-4 uppercase"
            disabled={busy}
          >
            {i18n.t("checkout.coupon.apply")}
          </ActionButton>
        </div>
        {#if failure !== null}
          <p
            id={`${id}-failure`}
            role="alert"
            class="flex items-center gap-1 text-xs text-danger-500"
          >
            <Icon icon="mdi:alert-circle-outline" class="size-3.5 shrink-0" />
            <span>{reasonText(i18n, failure)}</span>
          </p>
        {/if}
      </form>
    </div>
  {/snippet}
</I18nGate>
