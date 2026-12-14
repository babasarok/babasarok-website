<script lang="ts">
  import Icon from "@iconify/svelte";
  import I18nGate from "@/components/ui/I18nGate.svelte";
  import TransferDetails from "@/components/blocks/payment/TransferDetails.svelte";
  import type { i18n as I18n } from "i18next";
  import { localizedPath, type Locale } from "@/lib/i18n";
  import { basket } from "@/lib/basket/basket.svelte";
  import {
    barionRetryErrorKey,
    confirmationArrival,
    confirmationView,
    POLL_INTERVAL_MS,
    type BarionRefusalKey,
    type ConfirmationParams,
    type ConfirmationView,
  } from "@/lib/basket/barion";

  interface Props {
    locale: Locale;
    orderCode: string;
    /** The emailed payment link's token, when the page was opened from it. */
    token?: string | undefined;
    /** The gateway redirect's payment id, when the buyer came back from Barion. */
    paymentId?: string | undefined;
    supportEmail: string | null | undefined;
  }

  let { locale, orderCode, token, paymentId, supportEmail }: Props = $props();

  let status = $state<string>();
  /** Whether the buyer may pay by transfer; null while no authorized answer has arrived. */
  let bankTransfer = $state<boolean | null>(null);
  let elapsed = $state(0);
  let retrying = $state(false);
  let retryError = $state<BarionRefusalKey>();

  /**
   * The intent's own session, the order's buyer, or the emailed link's
   * holder on any device (the token, ADR 0021 §5).
   */
  async function retryPayment(): Promise<void> {
    if (retrying) {
      return;
    }

    retrying = true;
    retryError = undefined;
    const intent = await basket.api.startBarionPayment(orderCode, token);

    if (!intent.ok) {
      // A refused retry must be visible: the common case is a foreign session
      // without the emailed link, which the backend refuses by code.
      retryError = barionRetryErrorKey(intent.failure.detail);
      retrying = false;
      return;
    }

    globalThis.location.assign(intent.value.gatewayUrl);
  }

  /** The bank-transfer escape hatch, here too: the email's link may be the buyer's only way back. */
  async function switchToTransfer(): Promise<void> {
    if (retrying) {
      return;
    }

    retrying = true;
    retryError = undefined;
    const switched = await basket.api.switchPendingOrderToBankTransfer(orderCode, token);

    retrying = false;

    if (!switched.ok) {
      retryError = barionRetryErrorKey(switched.failure.detail);
      return;
    }

    status = "Switched";
    finishIfThisOrder();
  }

  /**
   * The rendered basket leaves only when it is this order: on another device
   * (the emailed link) the basket in view is an unrelated one.
   */
  function finishIfThisOrder(): void {
    if (basket.order?.code === orderCode) {
      basket.finish();
    }
  }

  const params = $derived<ConfirmationParams>({
    orderCode,
    token,
    paymentId,
  });

  const view = $derived<ConfirmationView>(
    confirmationView(status, elapsed, confirmationArrival(params))
  );

  $effect(() => {
    const arrival = confirmationArrival(params);
    const started = Date.now();

    async function poll(): Promise<void> {
      const result = await basket.api.barionPaymentStatus(orderCode, token);

      if (result.ok && result.value !== null) {
        // A null paymentId means no intent row exists for the order: nothing
        // was ever started (e.g. the wizard redirected here after a refused
        // intent) — the declined view is the honest rendering.
        status = result.value.paymentId === null ? "Failed" : result.value.status;
        bankTransfer = result.value.bankTransfer;

        // The basket is only cleared once the payment is confirmed — the
        // order is truly on our end exactly here.
        if (status === "Succeeded") {
          finishIfThisOrder();
        }
      }
    }

    void poll();

    const timer = globalThis.setInterval(() => {
      elapsed = Date.now() - started;

      if (confirmationView(status, elapsed, arrival) !== "processing") {
        globalThis.clearInterval(timer);
        return;
      }

      void poll();
    }, POLL_INTERVAL_MS);

    return () => globalThis.clearInterval(timer);
  });

  const cardClass = $derived(
    view === "succeeded" || view === "switched"
      ? "border-success-600 bg-success-50"
      : view === "failed"
        ? "border-danger-500/30 bg-danger-500/10"
        : "border-brown-200 bg-brown-50"
  );
</script>

<I18nGate {locale}>
  {#snippet children(i18n: I18n)}
    <div
      class="flex flex-col items-center gap-3 rounded-2xl border p-8 text-center lg:mx-auto lg:max-w-160 {cardClass}"
    >
      {#if view === "succeeded"}
        <Icon icon="mdi:check-circle" class="text-4xl text-success-600" />
        <p class="text-lg font-semibold text-success-800">{i18n.t("payment.succeeded")}</p>
        <p class="text-success-800">
          {i18n.t("checkout.orderNumber")}
          <strong data-testid="confirmation-order-code">{orderCode}</strong>
        </p>
        <p class="text-sm text-success-800">{i18n.t("payment.succeededNote")}</p>
        <a
          href={localizedPath("/", locale)}
          class="mt-2 flex h-11 items-center justify-center rounded-md bg-brown-500 px-4 text-sm font-medium uppercase text-white transition-all hover:bg-brown-700"
        >
          {i18n.t("payment.backHome")}
        </a>
      {:else if view === "switched"}
        <Icon icon="mdi:check-circle" class="text-4xl text-success-600" />
        <p class="text-lg font-semibold text-success-800">{i18n.t("payment.switched")}</p>
        <p class="text-success-800">
          {i18n.t("checkout.orderNumber")}
          <strong>{orderCode}</strong>
        </p>
        <p class="text-sm text-success-800">{i18n.t("payment.switchedNote")}</p>
        <TransferDetails {locale} {orderCode} {token} />
        <a
          href={localizedPath("/", locale)}
          class="mt-2 flex h-11 items-center justify-center rounded-md bg-brown-500 px-4 text-sm font-medium uppercase text-white transition-all hover:bg-brown-700"
        >
          {i18n.t("payment.backHome")}
        </a>
      {:else if view === "failed"}
        <Icon icon="mdi:alert-circle" class="text-4xl text-danger-500" />
        <p class="text-lg font-semibold text-danger-500">{i18n.t("payment.failed")}</p>
        <p class="text-sm text-body">{i18n.t("payment.failedNote")}</p>
        <button
          type="button"
          onclick={retryPayment}
          disabled={retrying}
          class="mt-2 flex h-11 cursor-pointer items-center justify-center rounded-md bg-brown-500 px-4 text-sm font-medium uppercase text-white transition-all hover:bg-brown-700 disabled:cursor-not-allowed disabled:opacity-60"
          data-testid="confirmation-retry"
        >
          {i18n.t("payment.tryAgain")}
        </button>
        {#if bankTransfer === true}
          <button
            type="button"
            onclick={switchToTransfer}
            disabled={retrying}
            class="flex h-11 cursor-pointer items-center justify-center rounded-md border border-brown-500 px-4 text-sm font-medium uppercase text-brown-700 transition-all hover:bg-brown-50 disabled:cursor-not-allowed disabled:opacity-60"
            data-testid="confirmation-switch"
          >
            {i18n.t("payment.switchToTransfer")}
          </button>
        {/if}
        {#if retryError}
          <p class="text-sm text-danger-500">{i18n.t(retryError)}</p>
        {/if}
        <a
          href={localizedPath("/checkout", locale)}
          class="text-sm text-body underline hover:text-brown-700"
        >
          {i18n.t("payment.backToCheckout")}
        </a>
      {:else}
        <Icon icon="mdi:loading" class="animate-spin text-4xl text-brown-500" />
        <p class="text-brown-600">{i18n.t("payment.processing")}</p>
        <p class="text-sm text-brown-600">{i18n.t("payment.processingNote")}</p>

        <a
          href={localizedPath("/checkout", locale)}
          class="text-sm text-body underline hover:text-brown-700"
        >
          {i18n.t("payment.backToCheckout")}
        </a>

        {#if view === "stalled"}
          <p class="text-sm text-brown-600">
            {i18n.t("payment.stalledHint")}
            {#if supportEmail}
              <a class="underline hover:text-brown-700" href={`mailto:${supportEmail}`}
                >{supportEmail}</a
              >
            {/if}
          </p>
        {/if}
      {/if}
    </div>
  {/snippet}
</I18nGate>
