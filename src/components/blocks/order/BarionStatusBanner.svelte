<script lang="ts">
  import Icon from "@iconify/svelte";
  import I18nGate from "@/components/ui/I18nGate.svelte";
  import type { i18n as I18n } from "i18next";
  import type { Locale } from "@/lib/i18n";
  import { basket } from "@/lib/basket/basket.svelte";
  import { confirmationView, POLL_INTERVAL_MS, type ConfirmationView } from "@/lib/basket/barion";

  interface Props {
    locale: Locale;
    orderCode: string;
    /** The emailed payment link's token, when the page was opened from it. */
    token?: string | undefined;
    /** The support address the stalled hint offers. */
    supportEmail: string | null | undefined;
    /** Called once the payment settles, so the page can re-read the order. */
    onSettled?: () => void;
    /** Hide a stale "succeeded" banner when the order now requires additional payment. */
    suppressSucceeded?: boolean;
  }

  let {
    locale,
    orderCode,
    token,
    supportEmail,
    onSettled,
    suppressSucceeded = false,
  }: Props = $props();

  let status = $state<string>();
  let elapsed = $state(0);

  /**
   * The Barion redirect's status, polled on the confirmation card's interval
   * pattern: the banner reports, the page's payment actions act.
   */
  $effect(() => {
    const started = Date.now();

    async function poll(): Promise<void> {
      const result = await basket.api.barionPaymentStatus(orderCode, token);

      if (result.ok && result.value !== null && result.value.paymentId !== null) {
        status = result.value.status;
      }
    }

    void poll();

    const timer = globalThis.setInterval(() => {
      elapsed = Date.now() - started;

      if (confirmationView(status, elapsed, "gateway") === "processing") {
        return;
      }

      globalThis.clearInterval(timer);

      if (status === "Succeeded") {
        onSettled?.();
      }
    }, POLL_INTERVAL_MS);

    return () => globalThis.clearInterval(timer);
  });

  const view = $derived<ConfirmationView>(confirmationView(status, elapsed, "gateway"));

  const bannerClass = $derived(
    view === "succeeded"
      ? "border-success-600 bg-success-50 text-success-800"
      : view === "failed"
        ? "border-danger-500/30 bg-danger-500/10 text-danger-500"
        : "border-brown-200 bg-brown-50 text-brown-600"
  );
</script>

<I18nGate {locale}>
  {#snippet children(i18n: I18n)}
    {#if !(suppressSucceeded && view === "succeeded")}
      <div
        class="flex flex-wrap items-center gap-3 rounded-xl border p-4 {bannerClass}"
        data-testid="payment-banner"
        role="status"
      >
        {#if view === "succeeded"}
          <Icon icon="mdi:check-circle" class="shrink-0 text-2xl text-success-600" />
          <p class="font-semibold">{i18n.t("payment.succeeded")}</p>
        {:else if view === "failed"}
          <Icon icon="mdi:alert-circle" class="shrink-0 text-2xl text-danger-500" />
          <p class="font-semibold">{i18n.t("payment.failed")}</p>
        {:else if view === "switched"}
          <Icon icon="mdi:check-circle" class="shrink-0 text-2xl text-success-600" />
          <p class="font-semibold">{i18n.t("payment.switched")}</p>
        {:else if view === "stalled"}
          <Icon icon="mdi:loading" class="animate-spin shrink-0 text-2xl text-brown-500" />
          <p>
            {i18n.t("payment.stalledHint")}
            {#if supportEmail}
              <a class="underline hover:text-brown-700" href={`mailto:${supportEmail}`}
                >{supportEmail}</a
              >
            {/if}
          </p>
        {:else}
          <Icon icon="mdi:loading" class="animate-spin shrink-0 text-2xl text-brown-500" />
          <p>{i18n.t("payment.processing")}</p>
        {/if}
      </div>
    {/if}
  {/snippet}
</I18nGate>
