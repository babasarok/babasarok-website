<script lang="ts">
  import Icon from "@iconify/svelte";
  import I18nGate from "@/components/ui/I18nGate.svelte";
  import BarionPaymentCard from "./BarionPaymentCard.svelte";
  import BarionStatusBanner from "./BarionStatusBanner.svelte";
  import OrderUpdates from "./OrderUpdates.svelte";
  import TransferDetails from "@/components/blocks/payment/TransferDetails.svelte";
  import type { i18n as I18n } from "i18next";
  import { localizedPath, type Locale } from "@/lib/i18n";
  import { basket } from "@/lib/basket/basket.svelte";
  import { formatMoney } from "@/lib/basket/money";
  import { barionRetryErrorKey, type BarionRefusalKey } from "@/lib/basket/barion";
  import { ordersApi } from "@/lib/orders/client.svelte";
  import { orderRecoveryUrl, parseOrderPageParams, withoutAccessToken } from "@/lib/orders/params";
  import { formatOrderDate } from "@/lib/orders/format";
  import { replaceUrl } from "@/lib/history";
  import { ORDER_STATES, PAYMENT_STATES, type CustomerOrder } from "@/lib/orders/schemas";

  interface Props {
    locale: Locale;
    /** The order code from the route. */
    code: string;
    supportEmail: string | null | undefined;
  }

  let { locale, code, supportEmail }: Props = $props();

  /**
   * The view is user-specific, so it is fetched in the browser only (ADR
   * 0017): the emailed link's token is exchanged for the order-scoped
   * session cookie and stripped from the address, everything else loads on
   * the session alone. A caller the seam refuses falls back to the payment
   * card when the URL carries a payment surface (already-sent emails), or
   * sees the invalid-link state.
   */
  type Phase =
    | { kind: "loading" }
    | { kind: "error" }
    | { kind: "unauthorized" }
    | { kind: "legacy" }
    | { kind: "order"; order: CustomerOrder };

  let phase = $state<Phase>({ kind: "loading" });
  let accessToken = $state<string>();
  let paymentToken = $state<string>();
  let paymentId = $state<string>();

  let instructionsFetched = $state(false);
  let instructionsAvailable = $state(false);
  let paying = $state(false);
  let switching = $state(false);
  let payError = $state<BarionRefusalKey>();

  const order = $derived(phase.kind === "order" ? phase.order : null);

  const barionOption = $derived(
    order?.paymentOptions.find((option) => option.method === "barion") ?? null
  );
  const transferOption = $derived(
    order?.paymentOptions.find((option) => option.method === "bank-transfer") ?? null
  );
  const payableNow = $derived(order?.paymentOptions[0]?.amount ?? 0);
  const bankTransferConfirmed = $derived(
    order !== null &&
      order.state === "ArrangingPayment" &&
      transferOption !== null &&
      instructionsAvailable &&
      paymentId === undefined
  );

  async function loadWithToken(accessToken: string): Promise<void> {
    const exchanged = await ordersApi.exchangeCustomerOrderToken(code, accessToken);

    if (!exchanged.ok) {
      phase = { kind: "error" };
      return;
    }

    phase =
      exchanged.value === null
        ? { kind: "unauthorized" }
        : { kind: "order", order: exchanged.value };
  }

  async function loadWithSession(): Promise<void> {
    const loaded = await ordersApi.customerOrder(code);

    if (!loaded.ok) {
      phase = { kind: "error" };
      return;
    }

    if (loaded.value !== null) {
      phase = { kind: "order", order: loaded.value };
      return;
    }

    phase =
      paymentToken !== undefined || paymentId !== undefined
        ? { kind: "legacy" }
        : { kind: "unauthorized" };
  }

  async function load(): Promise<void> {
    const search = new URLSearchParams(globalThis.location.search);
    const params = parseOrderPageParams(search);
    accessToken = params.accessToken;
    paymentToken = params.paymentToken;
    paymentId = params.paymentId;

    if (params.accessToken !== undefined) {
      replaceUrl(withoutAccessToken(globalThis.location.pathname, search));
      await loadWithToken(params.accessToken);
      return;
    }

    await loadWithSession();
  }

  async function retry(): Promise<void> {
    phase = { kind: "loading" };

    if (accessToken !== undefined) {
      await loadWithToken(accessToken);
      return;
    }

    await loadWithSession();
  }

  $effect(() => {
    void load();
  });

  $effect(() => {
    if (basket.cancelledOrderCode !== code) {
      return;
    }

    paymentId = undefined;
    void loadWithSession();
  });

  /** The bank-transfer option's panel: the díjbekérő's data when it exists, the switch otherwise. */
  $effect(() => {
    if (transferOption === null || instructionsFetched) {
      return;
    }

    void fetchInstructions();
  });

  async function fetchInstructions(): Promise<void> {
    const result = await basket.api.bankTransferInstructions(code, paymentToken);

    if (result.ok) {
      instructionsFetched = true;
      instructionsAvailable = result.value !== null;
    }
  }

  async function payNow(): Promise<void> {
    if (paying) {
      return;
    }

    paying = true;
    payError = undefined;
    const intent = await basket.api.startBarionPayment(code, paymentToken);
    paying = false;

    if (!intent.ok) {
      // A refused payment must be visible: the common case is a foreign
      // session without the emailed link, which the backend refuses by code.
      payError = barionRetryErrorKey(intent.failure.detail);
      return;
    }

    globalThis.location.assign(intent.value.gatewayUrl);
  }

  async function switchToTransfer(): Promise<void> {
    if (switching) {
      return;
    }

    switching = true;
    payError = undefined;
    const switched = await basket.api.switchPendingOrderToBankTransfer(code, paymentToken);
    switching = false;

    if (!switched.ok) {
      payError = barionRetryErrorKey(switched.failure.detail);
      return;
    }

    if (basket.order?.code === code) {
      basket.finish();
    }

    await fetchInstructions();
  }

  async function refreshAfterPayment(): Promise<void> {
    const loaded = await ordersApi.customerOrder(code);

    if (loaded.ok && loaded.value !== null) {
      phase = { kind: "order", order: loaded.value };
    }
  }

  function stateLabel(i18n: I18n, state: string): string {
    const known = ORDER_STATES.find((candidate) => candidate === state);

    return known === undefined ? state : i18n.t(`orders.state.${known}`);
  }

  function paymentStateLabel(i18n: I18n, state: string): string {
    const known = PAYMENT_STATES.find((candidate) => candidate === state);

    return known === undefined ? state : i18n.t(`orders.paymentState.${known}`);
  }

  function methodLabel(i18n: I18n, method: string): string {
    if (method === "barion" || method === "bank-transfer") {
      return i18n.t(`checkout.payment.${method}`);
    }

    return method;
  }
</script>

<I18nGate {locale}>
  {#snippet children(i18n: I18n)}
    {#if phase.kind === "order" && order !== null}
      <div class="flex flex-col gap-6" data-testid="order-view">
        {#if paymentId !== undefined}
          <BarionStatusBanner
            {locale}
            orderCode={code}
            token={paymentToken}
            {supportEmail}
            suppressSucceeded={order.state === "ArrangingAdditionalPayment"}
            onSettled={() => void refreshAfterPayment()}
          />
        {/if}

        <div
          class="flex flex-col gap-2 rounded-2xl border p-6 {bankTransferConfirmed
            ? 'border-success-600 bg-success-50 text-success-800'
            : 'border-brown-200 bg-white'}"
          data-testid="order-status-card"
        >
          <p class="text-sm {bankTransferConfirmed ? 'text-success-800' : 'text-brown-600'}">
            {i18n.t("checkout.orderNumber")}
            <strong
              class={bankTransferConfirmed ? "text-success-800" : "text-body"}
              data-testid="order-page-code"
            >
              {order.code}
            </strong>
          </p>
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <h2 class="flex items-center gap-2 text-lg font-semibold">
              {#if bankTransferConfirmed}
                <Icon icon="mdi:check-circle" class="shrink-0 text-2xl text-success-600" />
                {i18n.t("orders.bankTransferReceivedTitle")}
              {:else}
                {stateLabel(i18n, order.state)}
              {/if}
            </h2>
            <p class="text-sm {bankTransferConfirmed ? 'text-success-800' : 'text-brown-600'}">
              {i18n.t("orders.placedOn", { date: formatOrderDate(order.createdAt, locale) })}
            </p>
          </div>
          {#if bankTransferConfirmed}
            <p class="text-sm text-success-800">{i18n.t("orders.bankTransferReceivedNote")}</p>
          {/if}
        </div>

        {#if order.paymentOptions.length > 0}
          <section
            class="flex flex-col gap-3 rounded-2xl border border-brown-200 bg-brown-50 p-6"
            data-testid="order-payment-options"
          >
            <h2 class="text-lg font-semibold">{i18n.t("orders.paymentTitle")}</h2>
            {#if payableNow > 0}
              <p class="text-body">
                {i18n.t("orders.outstanding")}
                <strong>{formatMoney(payableNow, order.currencyCode, locale)}</strong>
              </p>
            {/if}
            {#if transferOption !== null && !instructionsFetched}
              <p class="text-sm text-brown-600">{i18n.t("orders.loading")}</p>
            {:else if transferOption !== null && instructionsAvailable}
              <div class="flex flex-col items-start gap-2">
                <TransferDetails {locale} orderCode={code} token={paymentToken} />
              </div>
              {#if barionOption !== null}
                <div
                  class="mt-1 flex flex-col items-start gap-2 border-t border-brown-200 pt-3"
                  data-testid="order-barion-alternative"
                >
                  <p class="text-sm text-brown-600">
                    {i18n.t("orders.payByCardAlternativeHint")}
                  </p>
                  <button
                    type="button"
                    onclick={payNow}
                    disabled={paying}
                    class="flex h-10 cursor-pointer items-center justify-center rounded-md border border-brown-500 px-4 text-sm font-medium text-brown-700 transition-all hover:bg-brown-100 disabled:cursor-not-allowed disabled:opacity-60"
                    data-testid="order-pay-barion"
                  >
                    {i18n.t("orders.payByCardAlternative")}
                    ({formatMoney(barionOption.amount, order.currencyCode, locale)})
                  </button>
                </div>
              {/if}
            {:else}
              {#if barionOption !== null}
                <div class="flex flex-col items-start gap-2">
                  <button
                    type="button"
                    onclick={payNow}
                    disabled={paying}
                    class="flex h-11 cursor-pointer items-center justify-center rounded-md bg-brown-500 px-4 text-sm font-medium uppercase text-white transition-all hover:bg-brown-700 disabled:cursor-not-allowed disabled:opacity-60"
                    data-testid="order-pay-barion"
                  >
                    {i18n.t("checkout.payment.pay")}
                    {formatMoney(barionOption.amount, order.currencyCode, locale)}
                  </button>
                  <p class="text-sm text-brown-600">{i18n.t("checkout.payment.barionNote")}</p>
                </div>
              {/if}
              {#if transferOption !== null}
                <div class="flex flex-col items-start gap-2">
                  <button
                    type="button"
                    onclick={switchToTransfer}
                    disabled={switching}
                    class="flex h-11 cursor-pointer items-center justify-center rounded-md border border-brown-500 px-4 text-sm font-medium uppercase text-brown-700 transition-all hover:bg-brown-50 disabled:cursor-not-allowed disabled:opacity-60"
                    data-testid="order-pay-transfer"
                  >
                    {i18n.t("payment.switchToTransfer")}
                  </button>
                </div>
              {/if}
            {/if}
            {#if payError}
              <p class="text-sm text-danger-500" role="alert">{i18n.t(payError)}</p>
            {/if}
          </section>
        {:else if order.codRemainderAmount !== null && order.codRemainderAmount > 0}
          <section
            class="flex flex-col gap-1 rounded-2xl border border-brown-200 bg-brown-50 p-6"
            data-testid="order-cod-note"
          >
            <h2 class="text-lg font-semibold">{i18n.t("orders.paymentTitle")}</h2>
            <p class="text-body">
              {i18n.t("orders.codRemainder", {
                amount: formatMoney(order.codRemainderAmount, order.currencyCode, locale),
              })}
            </p>
          </section>
        {/if}

        <section class="flex flex-col gap-3" data-testid="order-lines">
          <h2 class="text-lg font-semibold">{i18n.t("orders.linesTitle")}</h2>
          <ul class="flex flex-col gap-2">
            {#each order.lines as line (line.id)}
              <li class="flex flex-col gap-1 rounded-xl border border-brown-200 bg-white p-4">
                <div class="flex flex-wrap items-baseline justify-between gap-2">
                  {#if line.productSlug !== null}
                    <a
                      href={localizedPath(`/product/${line.productSlug}`, locale)}
                      class="font-medium underline hover:text-brown-700"
                    >
                      {line.productName}
                    </a>
                  {:else}
                    <span class="font-medium">{line.productName}</span>
                  {/if}
                  <span class="font-medium">
                    {formatMoney(line.linePriceWithTax, order.currencyCode, locale)}
                  </span>
                </div>
                {#if line.selections !== null && line.selections !== ""}
                  <p class="text-sm text-brown-600">{line.selections}</p>
                {/if}
                <p class="text-sm text-brown-600">
                  {i18n.t("orders.quantity", { quantity: line.quantity })} ×
                  {formatMoney(line.unitPriceWithTax, order.currencyCode, locale)}
                </p>
              </li>
            {/each}
          </ul>
          <dl
            class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 self-end text-sm"
            data-testid="order-totals"
          >
            <dt class="text-brown-600">{i18n.t("checkout.subtotal")}</dt>
            <dd class="text-right font-medium">
              {formatMoney(order.totals.subTotal, order.currencyCode, locale)}
            </dd>
            <dt class="text-brown-600">{i18n.t("checkout.shipping")}</dt>
            <dd class="text-right font-medium">
              {order.totals.shipping === 0
                ? i18n.t("checkout.free")
                : formatMoney(order.totals.shipping, order.currencyCode, locale)}
            </dd>
            {#if order.totals.depositAmount !== null}
              <dt class="text-brown-600">{i18n.t("orders.deposit")}</dt>
              <dd class="text-right font-medium">
                {formatMoney(order.totals.depositAmount, order.currencyCode, locale)}
              </dd>
            {/if}
            <dt class="text-base font-semibold">{i18n.t("checkout.total")}</dt>
            <dd class="text-right text-base font-semibold" data-testid="order-total">
              {formatMoney(order.totals.totalWithTax, order.currencyCode, locale)}
            </dd>
          </dl>
        </section>

        {#if order.payments.length > 0}
          <section class="flex flex-col gap-3" data-testid="order-payments">
            <h2 class="text-lg font-semibold">{i18n.t("orders.paymentsTitle")}</h2>
            <ul class="flex flex-col gap-2">
              {#each order.payments as payment (payment.id)}
                <li
                  class="flex flex-wrap items-baseline justify-between gap-2 rounded-xl border border-brown-200 bg-white p-4"
                >
                  <div class="flex flex-col gap-0.5">
                    <span class="font-medium">
                      {methodLabel(i18n, payment.method)}
                    </span>
                    <span class="text-sm text-brown-600">
                      {paymentStateLabel(i18n, payment.state)}
                    </span>
                  </div>
                  <div class="flex flex-col items-end gap-0.5">
                    <span class="font-medium">
                      {formatMoney(payment.amount, order.currencyCode, locale)}
                    </span>
                    <span class="text-sm text-brown-600">
                      {formatOrderDate(payment.createdAt, locale)}
                    </span>
                  </div>
                </li>
              {/each}
            </ul>
          </section>
        {/if}

        {#if order.delivery !== null}
          <section class="flex flex-col gap-3" data-testid="order-delivery">
            <h2 class="text-lg font-semibold">{i18n.t("orders.deliveryTitle")}</h2>
            <div class="flex flex-col gap-2 rounded-xl border border-brown-200 bg-white p-4">
              <p class="font-medium">{order.delivery.method}</p>
              {#if order.delivery.trackingUrl !== null}
                <a
                  href={order.delivery.trackingUrl}
                  rel="noopener noreferrer"
                  target="_blank"
                  class="text-sm underline hover:text-brown-700"
                >
                  {i18n.t("orders.trackShipment")}
                </a>
              {/if}
              {#if order.delivery.address !== null}
                {@render address(order.delivery.address)}
              {/if}
            </div>
          </section>
        {/if}

        {#if order.billing !== null}
          <section class="flex flex-col gap-3" data-testid="order-billing">
            <h2 class="text-lg font-semibold">{i18n.t("orders.billingTitle")}</h2>
            <div class="rounded-xl border border-brown-200 bg-white p-4">
              {@render address(order.billing)}
            </div>
          </section>
        {/if}

        <OrderUpdates {locale} updates={order.updates} />
      </div>

      {#snippet address(address: {
        fullName: string;
        streetLine1: string;
        streetLine2: string | null;
        city: string;
        postcode: string;
        country: string;
        phoneNumber: string | null;
      })}
        {@const locality = [address.postcode, address.city].filter((part) => part !== "").join(" ")}
        {@const locationLine = [locality, address.country].filter((part) => part !== "").join(", ")}
        <address class="mt-2 flex flex-col gap-0.5 text-sm not-italic text-body">
          {#if address.fullName !== ""}
            <span class="font-medium">{address.fullName}</span>
          {/if}
          {#if address.streetLine1 !== ""}
            <span
              >{address.streetLine1}{address.streetLine2 === null
                ? ""
                : ` ${address.streetLine2}`}</span
            >
          {/if}
          {#if locationLine !== ""}
            <span>{locationLine}</span>
          {/if}
          {#if address.phoneNumber !== null && address.phoneNumber !== ""}
            <span>{address.phoneNumber}</span>
          {/if}
        </address>
      {/snippet}
    {:else if phase.kind === "legacy"}
      <BarionPaymentCard
        {locale}
        orderCode={code}
        token={paymentToken}
        {paymentId}
        {supportEmail}
      />
    {:else if phase.kind === "unauthorized"}
      <div
        class="flex flex-col items-center gap-3 rounded-2xl border border-brown-200 bg-brown-50 p-8 text-center lg:mx-auto lg:max-w-160"
        data-testid="order-unauthorized"
      >
        <Icon icon="mdi:lock-outline" class="text-4xl text-brown-400" />
        <p class="text-lg font-semibold">{i18n.t("orders.unauthorized.title")}</p>
        <p class="text-sm text-body">{i18n.t("orders.unauthorized.note")}</p>
        <a
          href={orderRecoveryUrl(locale, code)}
          class="mt-2 flex h-11 items-center justify-center rounded-md bg-brown-500 px-4 text-sm font-medium uppercase text-white transition-all hover:bg-brown-700"
          data-testid="order-recovery-link"
        >
          {i18n.t("orders.unauthorized.recovery")}
        </a>
      </div>
    {:else if phase.kind === "error"}
      <div
        class="flex flex-col items-center gap-3 rounded-2xl border border-brown-200 bg-brown-50 p-8 text-center lg:mx-auto lg:max-w-160"
        data-testid="order-error"
      >
        <Icon icon="mdi:alert-circle" class="text-4xl text-danger-500" />
        <p class="text-lg font-semibold">{i18n.t("orders.error.title")}</p>
        <p class="text-sm text-body">{i18n.t("orders.error.note")}</p>
        <button
          type="button"
          onclick={retry}
          class="mt-2 flex h-11 cursor-pointer items-center justify-center rounded-md bg-brown-500 px-4 text-sm font-medium uppercase text-white transition-all hover:bg-brown-700"
        >
          {i18n.t("catalog.retry")}
        </button>
      </div>
    {:else}
      <div
        class="flex items-center justify-center gap-3 rounded-2xl border border-brown-200 bg-brown-50 p-8 text-brown-600 lg:mx-auto lg:max-w-160"
        data-testid="order-loading"
      >
        <Icon icon="mdi:loading" class="animate-spin text-3xl text-brown-500" />
        <p>{i18n.t("orders.loading")}</p>
      </div>
    {/if}
  {/snippet}
</I18nGate>
