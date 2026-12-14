<script lang="ts">
  import { onMount, tick } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import Icon from "@iconify/svelte";
  import TransferDetails from "@/components/blocks/payment/TransferDetails.svelte";
  import StepStrip from "./wizard/StepStrip.svelte";
  import StepSummary from "./wizard/StepSummary.svelte";
  import Collapse from "./wizard/Collapse.svelte";
  import BasketStep from "./steps/BasketStep.svelte";
  import ContactStep from "./steps/ContactStep.svelte";
  import ShippingStep from "./steps/ShippingStep.svelte";
  import BillingStep from "./steps/BillingStep.svelte";
  import PaymentStep from "./steps/PaymentStep.svelte";
  import ReviewStep from "./steps/ReviewStep.svelte";
  import SummaryColumn from "./summary/SummaryColumn.svelte";
  import MobileActionBar from "./MobileActionBar.svelte";
  import I18nGate from "@/components/ui/I18nGate.svelte";
  import type { i18n as I18n } from "i18next";
  import { localizedPath, type Locale } from "@/lib/i18n";
  import { basket } from "@/lib/basket/basket.svelte";
  import { createCheckoutSaves } from "@/lib/basket/checkoutSaves";
  import type { PickupPointSave } from "@/lib/basket/checkoutSaves";
  import { createPointsCache } from "@/lib/basket/pickupPoints";
  import { pushUrl, replaceUrl } from "@/lib/history";
  import type { Result } from "@/lib/basket/api";
  import type { GlsDeliveryPoint } from "@/lib/basket/schemas";
  import {
    addressFromForm,
    billingFromForm,
    contactFromForm,
    messageFromForm,
    paymentFromForm,
    valuesFromOrder,
    type CheckoutValues,
  } from "@/lib/basket/checkoutValues";
  import type { Labels } from "@/lib/basket/lineRows";
  import { formatMoney, majorUnits } from "@/lib/basket/money";
  import {
    billingCheck,
    contactCheck,
    entryStep,
    orderBlocker,
    orderMethod,
    reviewCheck,
    shippingCheck,
    type FieldCheck,
  } from "@/lib/basket/readiness";
  import type { Order, ShippingQuote } from "@/lib/basket/schemas";
  import { depositDisclosure } from "@/lib/basket/arrangement";
  import type { SetMembers } from "@/lib/basket/setDiscounts";
  import {
    barionRetryErrorKey,
    paymentMethodsFor,
    type PaymentMethodId,
  } from "@/lib/basket/barion";
  import { customerOrderUrl } from "@/lib/orders/params";
  import {
    layoutSteps,
    nextStep,
    previousStep,
    stepFromHash,
    stepIn,
    stepIndex,
    type StepId,
  } from "@/lib/basket/steps";
  import {
    billingRows,
    contactRows,
    paymentRows,
    shippingRows,
    summaryLine,
    type DetailRow,
    type T,
  } from "@/lib/basket/summaryText";
  import { placeOrder, type SubmitFailure } from "@/lib/basket/submit";
  import { productionNote } from "@/lib/basket/productionTime";
  import { reportClientError } from "@/lib/errorReport";
  import { translateMessage } from "@/lib/i18next-client";

  interface Props {
    locale: Locale;
    labels: Labels;
    setMembers: SetMembers;
    supportEmail: string | null | undefined;
  }

  let { locale, labels, setMembers, supportEmail }: Props = $props();

  let methods = $state<ShippingQuote[]>([]);
  let methodsLoaded = $state(false);
  let paymentOptions = $state<readonly PaymentMethodId[]>([]);
  let initial = $state.raw<CheckoutValues | null>(null);
  let step = $state<StepId>("contact");
  let fieldError = $state<FieldCheck | undefined>();
  let error = $state<string | null>(null);
  let submitFailure = $state<SubmitFailure | null>(null);
  let methodPending = $state(false);
  let advancing = $state(false);
  let sending = $state(false);
  let busy = $state(false);
  let success = $state<{ code: string } | null>(null);
  let highlightedLines = $state<readonly string[]>([]);
  let termsAccepted = $state(false);
  let paymentMethod = $state<PaymentMethodId>();

  const wide = new MediaQuery("min-width: 64rem");
  const steps = $derived(layoutSteps(wide.current));
  const order = $derived(basket.order);
  const method = $derived(orderMethod(order, methods));
  const saved = $derived(order === null ? null : valuesFromOrder(order));
  const currentIndex = $derived(stepIndex(step));
  const blocker = $derived(orderBlocker(order));
  const submitDisabled = $derived(sending || blocker !== undefined || !termsAccepted);

  /**
   * A pending order is placed and immutable: everything before the payment is
   * already fixed on it, and its buyer gets the payment step only — the
   * earlier steps would run mutations the server refuses (the delivery
   * methods list is empty for a session without an active order).
   */
  const pending = $derived(basket.pendingPayment && order !== null);
  const disclosure = $derived(
    order === null
      ? null
      : depositDisclosure(method, order.totalWithTax, order.currencyCode, locale)
  );
  const wizardSteps = $derived(
    pending ? steps.filter((stepDef) => stepDef.id === "payment") : steps
  );

  const saves = createCheckoutSaves(basket.api, {
    order: () => basket.order,
    apply: (result) => basket.apply(result),
  });

  /** The countries' GLS points live for the wizard's lifetime, shared by every dialog open. */
  const points = createPointsCache(basket.api);

  onMount(() => {
    basket.start();

    globalThis.addEventListener("hashchange", syncFromHash);
    globalThis.addEventListener("popstate", syncFromHash);

    return () => {
      globalThis.removeEventListener("hashchange", syncFromHash);
      globalThis.removeEventListener("popstate", syncFromHash);
    };
  });

  $effect(() => {
    const key = order === null ? null : `${order.id}:${order.totalWithTax}`;

    if (key === null) {
      return;
    }

    void loadMethods();
  });

  $effect(() => {
    if (initial !== null || order === null || !methodsLoaded) {
      return;
    }

    const values = valuesFromOrder(order);

    initial = values;
    step = pending
      ? "payment"
      : entryStep(
          values,
          steps,
          method,
          stepFromHash(globalThis.location.hash.slice(1)),
          paymentMethod,
          order.customFields?.pickupPoint
        );

    if (globalThis.location.hash.slice(1) !== step) {
      replaceUrl(`#${step}`);
    }
  });

  $effect(() => {
    const own = stepIn(wizardSteps, step);

    if (initial === null || own === step) {
      return;
    }

    step = own;
    replaceUrl(`#${own}`);
  });

  async function loadMethods(): Promise<void> {
    const result = await basket.api.eligibleShippingMethods();

    if (!result.ok) {
      error = "errors.loadMethods";
      return;
    }

    methods = result.value;

    // The menu follows the order's channel assignment (ADR 0022 decision
    // 10). A pending order is placed and inactive, so the shop API's
    // top-level query (the active order's methods) answers nothing for it —
    // the pending order's own query serves that path.
    const payment = await (basket.pendingPayment
      ? basket.api.barionPendingPaymentMethods()
      : basket.api.eligiblePaymentMethods());

    if (!payment.ok) {
      error = "errors.loadMethods";
      return;
    }

    paymentOptions = paymentMethodsFor(payment.value);
    methodsLoaded = true;
  }

  function focusHeading(id: StepId): void {
    void tick().then(() => {
      document.getElementById(`step-heading-${id}`)?.focus({ preventScroll: true });
    });
  }

  function focusInvalid(id: StepId): void {
    void tick().then(() => {
      const form = document.forms.namedItem(`wizard-step-${id}`);

      form?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    });
  }

  function syncFromHash(): void {
    const hashStep = stepFromHash(globalThis.location.hash.slice(1));

    if (hashStep === undefined) {
      return;
    }

    const own = stepIn(wizardSteps, hashStep);

    if (own !== hashStep) {
      replaceUrl(`#${own}`);
    }

    if (own === step) {
      focusHeading(own);
      return;
    }

    fieldError = undefined;
    error = null;
    submitFailure = null;
    step = own;
    focusHeading(own);
  }

  function goTo(id: StepId): void {
    pushUrl(`#${id}`);
    fieldError = undefined;
    error = null;
    submitFailure = null;
    step = id;
    globalThis.scrollTo({ top: 0 });
    focusHeading(id);
  }

  function onBack(id: StepId): void {
    const previous = previousStep(wizardSteps, id);

    if (previous === undefined) {
      return;
    }

    goTo(previous);
  }

  function saveContact(data: FormData): Promise<void> {
    const contact = contactFromForm(data);

    if (contactCheck(contact) !== undefined) {
      return Promise.resolve();
    }

    return saves.contact(contact);
  }

  async function saveShipping(data: FormData): Promise<void> {
    await saves.shipping(addressFromForm(data));
    await loadMethods();
  }

  function saveBilling(data: FormData): Promise<void> {
    return saves.billing(billingFromForm(data), method);
  }

  function saveMessage(data: FormData): Promise<void> {
    return saves.message(messageFromForm(data));
  }

  function stepCheck(id: StepId, data: FormData): FieldCheck | undefined {
    if (id === "contact") {
      return contactCheck(contactFromForm(data));
    }

    if (id === "shipping") {
      return shippingCheck(addressFromForm(data), method, order?.customFields?.pickupPoint);
    }

    if (id === "billing") {
      return billingCheck(billingFromForm(data), method);
    }

    return undefined;
  }

  function stepSave(id: StepId, data: FormData): Promise<void> {
    if (id === "contact") {
      return saveContact(data);
    }

    if (id === "shipping") {
      return saveShipping(data);
    }

    if (id === "billing") {
      return saveBilling(data);
    }

    if (id === "payment") {
      paymentMethod = paymentFromForm(data);
      return Promise.resolve();
    }

    if (id === "review") {
      return saveMessage(data);
    }

    return Promise.resolve();
  }

  async function onContinue(id: StepId, data: FormData): Promise<void> {
    if (advancing) {
      return;
    }

    const check = stepCheck(id, data);

    if (check !== undefined) {
      fieldError = check;
      focusInvalid(id);
      return;
    }

    fieldError = undefined;

    if (pending && id === "payment") {
      advancing = true;

      try {
        await pendingSubmit(paymentFromForm(data));
      } finally {
        advancing = false;
      }

      return;
    }

    advancing = true;

    try {
      await stepSave(id, data);
    } finally {
      advancing = false;
    }

    const next = nextStep(wizardSteps, id);

    if (next === undefined) {
      return;
    }

    goTo(next);
  }

  /**
   * The pending order is already placed: the payment re-submission branches on
   * the method — Barion restarts the gateway payment, bank transfer closes
   * the Barion track on the server (the díjbekérő obligation replaces it) and
   * shows the placed order's code. No conversion events: the placement fired
   * them the first time.
   */
  async function pendingSubmit(methodId: PaymentMethodId | undefined): Promise<void> {
    if (methodId === undefined || order === null) {
      showError("blockers.payment");
      return;
    }

    if (methodId === "bank-transfer") {
      const switched = await basket.api.switchPendingOrderToBankTransfer(order.code);

      if (!switched.ok) {
        showError(barionRetryErrorKey(switched.failure.detail));
        return;
      }

      const code = switched.value;

      basket.finish();
      success = { code };
      return;
    }

    sending = true;

    try {
      const intent = await basket.api.startBarionPayment(order.code);

      if (!intent.ok) {
        showError(barionRetryErrorKey(intent.failure.detail));
        return;
      }

      globalThis.location.assign(intent.value.gatewayUrl);
    } finally {
      sending = false;
    }
  }

  async function onMethod(shippingMethodId: string): Promise<boolean> {
    methodPending = true;

    try {
      const taken = await saves.method(shippingMethodId);

      if (!taken) {
        error = "errors.changeFailed";
        return false;
      }

      // Every field error the step held belongs to the previous method's
      // requirements; a different method invalidates them.
      fieldError = undefined;

      return true;
    } finally {
      methodPending = false;
    }
  }

  /** The picker's save: queued after the method save, its refusal worded in the picker. */
  async function onPickupPoint(pointId: string): Promise<PickupPointSave> {
    const result = await saves.pickupPoint(pointId);

    if (result.taken && fieldError?.field === "pickupPoint") {
      fieldError = undefined;
    }

    return result;
  }

  function loadDeliveryPoints(
    countryCode: string,
    refresh?: boolean
  ): Promise<Result<GlsDeliveryPoint[]>> {
    return points.load(countryCode, refresh);
  }

  function formData(id: StepId): FormData {
    const form = document.forms.namedItem(`wizard-step-${id}`);

    if (form === null) {
      return new FormData();
    }

    return new FormData(form);
  }

  function valuesFromForms(): CheckoutValues {
    return {
      contact: contactFromForm(formData("contact")),
      address: addressFromForm(formData("shipping")),
      billing: billingFromForm(formData("billing")),
      message: messageFromForm(formData("review")),
    };
  }

  function stepRows(id: StepId, values: CheckoutValues, current: Order, t: T): DetailRow[] {
    if (id === "contact") {
      return contactRows(values.contact, t);
    }

    if (id === "shipping") {
      const fee = {
        listPrice: current.shippingLines.at(0)?.priceWithTax ?? 0,
        charged: current.shippingWithTax,
      };

      return shippingRows(
        method,
        values.address,
        fee,
        current.currencyCode,
        locale,
        t,
        current.customFields?.pickupPoint
      );
    }

    if (id === "payment") {
      return paymentRows(paymentMethod, disclosure, t);
    }

    return billingRows(values.billing, method, t);
  }

  function translator(i18n: I18n): T {
    return (key, vars) => translateMessage(i18n, key, vars);
  }

  function mobileNextLabelKey(id: StepId): string {
    if (id === "review") {
      return "checkout.submitShort";
    }

    return "checkout.next";
  }

  async function removeLine(lineId: string): Promise<void> {
    busy = true;

    try {
      const result = await basket.remove(lineId);

      if (!result.ok) {
        error = "errors.changeFailed";
      }
    } finally {
      busy = false;
    }
  }

  async function applyCoupon(code: string): Promise<Result<Order>> {
    busy = true;

    try {
      return await basket.applyCoupon(code);
    } finally {
      busy = false;
    }
  }

  async function removeCoupon(code: string): Promise<Result<Order>> {
    busy = true;

    try {
      return await basket.removeCoupon(code);
    } finally {
      busy = false;
    }
  }

  function revealError(): void {
    void tick().then(() => {
      document.getElementById("checkout-error")?.scrollIntoView({ block: "center" });
    });
  }

  function showError(message: string): void {
    error = message;
    revealError();
  }

  async function onSubmit(): Promise<void> {
    error = null;
    submitFailure = null;

    const found = blocker ?? reviewCheck(termsAccepted);

    if (found !== undefined) {
      showError(found.message);
      return;
    }

    if (method === undefined) {
      showError("blockers.method");
      return;
    }

    if (paymentMethod === undefined) {
      showError("blockers.payment");
      return;
    }

    sending = true;
    await saves.settled();

    const result = await placeOrder(
      basket.api,
      {
        values: valuesFromForms(),
        shippingMethod: method,
        paymentChoice: paymentMethod,
        termsAccepted,
        orderCode: order?.code ?? "",
      },
      (report) => reportClientError({ kind: "order", ...report })
    );

    if (!result.ok) {
      sending = false;
      submitFailure = result.failure;
      revealError();
      return;
    }

    const value = majorUnits(result.order.totalWithTax, result.order.currencyCode);
    const currency = result.order.currencyCode;

    if (globalThis.window.fbq) {
      try {
        globalThis.window.fbq("track", "Purchase", {
          currency,
          value,
          num_items: result.order.lines.length,
        });
      } catch (e) {
        console.error("Failed to record purchase", e);
      }
    }

    try {
      gtag("event", "conversion", { value, currency, transaction_id: result.order.code });
    } catch (e) {
      console.error("Failed to record purchase conversion", e);
    }

    if (paymentFromForm(formData("payment")) === "barion") {
      const intent = await basket.api.startBarionPayment(result.order.code);

      if (!intent.ok) {
        // The placed order is inactive, so re-submitting the wizard cannot
        // retry: the order page owns the retry (same session, the placed
        // order is still the intent's target). The basket stays — it is only
        // cleared once the payment is confirmed.
        globalThis.location.assign(customerOrderUrl(result.order.code, locale));
        return;
      }

      // No success panel: the buyer goes straight to the gateway. The basket
      // is cleared by the confirmation page once the payment is confirmed.
      globalThis.location.assign(intent.value.gatewayUrl);
      return;
    }

    sending = false;
    basket.finish();
    success = { code: result.order.code };
  }
</script>

<I18nGate {locale}>
  {#snippet children(i18n: I18n)}
    <div class="mx-auto flex w-full max-w-160 flex-col gap-6 text-body lg:max-w-6xl">
      {#if success}
        <div
          class="flex flex-col items-center gap-3 rounded-2xl border border-success-600 bg-success-50 p-8 text-center lg:mx-auto lg:max-w-160"
        >
          <Icon icon="mdi:check-circle" class="text-4xl text-success-600" />
          <p class="text-success-800">
            {i18n.t("checkout.success")}
          </p>
          <p class="text-success-800">
            {i18n.t("checkout.orderNumber")}
            <strong data-testid="order-code">{success.code}</strong>
          </p>
          <TransferDetails {locale} orderCode={success.code} />
          <a
            href={localizedPath("/product/", locale)}
            class="mt-2 flex h-11 items-center justify-center rounded-md bg-brown-500 px-4 text-sm font-medium uppercase text-white transition-all hover:bg-brown-700"
          >
            {i18n.t("checkout.backToProducts")}
          </a>
        </div>
      {:else if basket.loaded && (order === null || order.lines.length === 0)}
        <div
          class="flex flex-col items-center gap-3 rounded-2xl border border-brown-200 bg-brown-50 p-8 text-center lg:mx-auto lg:max-w-160"
        >
          <Icon icon="mdi:cart-outline" class="text-4xl text-brown-400" />
          <p class="text-brown-600">
            {basket.loadFailed
              ? i18n.t("checkout.basketUnavailable")
              : i18n.t("checkout.basketEmpty")}
          </p>
          <a
            href={localizedPath("/product/", locale)}
            class="mt-2 flex h-11 items-center justify-center rounded-md bg-brown-500 px-4 text-sm font-medium uppercase text-white transition-all hover:bg-brown-700"
          >
            {i18n.t("checkout.viewProducts")}
          </a>
        </div>
      {:else if initial === null || order === null || saved === null}
        <div
          class="min-h-64 w-full animate-pulse rounded-xl border border-brown-200 bg-brown-100 lg:mx-auto lg:max-w-160"
        ></div>
      {:else}
        {@const t = translator(i18n)}
        {@const basketNote = productionNote(order, t)}
        <div class="grid grid-cols-1 items-start gap-6 pb-24 lg:grid-cols-[1fr_420px] lg:pb-0">
          <div class="flex min-w-0 flex-col">
            <div class="pb-4">
              <StepStrip {locale} steps={wizardSteps} current={step} onJump={goTo} />
            </div>

            {#each wizardSteps as stepDef (stepDef.id)}
              {@const active = stepDef.id === step}
              {@const shown = stepIndex(stepDef.id) < currentIndex && step !== "review"}

              <div>
                <Collapse open={active}>
                  <div class="pb-4">
                    <div class="lg:rounded-2xl lg:border lg:border-brown-200 lg:bg-white lg:p-6">
                      <h2
                        id={`step-heading-${stepDef.id}`}
                        tabindex="-1"
                        class="text-2xl font-bold text-headings outline-none"
                      >
                        {translateMessage(i18n, stepDef.labelKey)}
                      </h2>
                      <p class="pt-1 pb-4 text-sm text-brown-600">
                        {i18n.t(`checkout.stepIntro.${stepDef.id}`)}
                      </p>

                      {#if stepDef.id === "basket"}
                        <BasketStep
                          {locale}
                          {order}
                          {labels}
                          {setMembers}
                          {highlightedLines}
                          basketInfo={basketNote}
                          shownPrices={basket.shownPrices}
                          {busy}
                          onContinue={() => void onContinue("basket", new FormData())}
                          onHighlight={(lineIds) => (highlightedLines = lineIds)}
                          onRemoveLine={(lineId) => removeLine(lineId)}
                          onApplyCoupon={(code) => applyCoupon(code)}
                          onRemoveCoupon={(code) => removeCoupon(code)}
                        />
                      {:else if stepDef.id === "contact"}
                        <ContactStep
                          {locale}
                          initial={initial.contact}
                          error={fieldError}
                          pending={advancing}
                          onSave={(data) => void saveContact(data)}
                          onContinue={(data) => void onContinue("contact", data)}
                        />
                      {:else if stepDef.id === "shipping"}
                        <ShippingStep
                          {locale}
                          initial={initial.address}
                          {methods}
                          {methodsLoaded}
                          selectedId={method?.id}
                          {methodPending}
                          pending={advancing}
                          currencyCode={order.currencyCode}
                          pickupPoint={order.customFields?.pickupPoint ?? undefined}
                          {onPickupPoint}
                          loadPoints={loadDeliveryPoints}
                          error={fieldError}
                          {onMethod}
                          onSave={(data) => void saveShipping(data)}
                          onContinue={(data) => void onContinue("shipping", data)}
                          onBack={() => onBack("shipping")}
                        />
                      {:else if stepDef.id === "billing"}
                        <BillingStep
                          {locale}
                          initial={initial.billing}
                          {method}
                          error={fieldError}
                          pending={advancing}
                          onSave={(data) => void saveBilling(data)}
                          onContinue={(data) => void onContinue("billing", data)}
                          onBack={() => onBack("billing")}
                        />
                      {:else if stepDef.id === "payment"}
                        <PaymentStep
                          {locale}
                          initial={paymentMethod}
                          pending={advancing}
                          onBack={pending ? undefined : () => onBack("payment")}
                          onSelect={(payment) => (paymentMethod = payment)}
                          onContinue={(data) => void onContinue("payment", data)}
                          payNow={pending}
                          available={paymentOptions}
                          deposit={disclosure?.deposit ?? null}
                          remainder={disclosure?.remainder ?? null}
                        />
                      {:else}
                        <ReviewStep
                          {locale}
                          {order}
                          {labels}
                          {setMembers}
                          {highlightedLines}
                          initialMessage={initial.message}
                          paymentChoice={paymentMethod}
                          contactRows={stepRows("contact", saved, order, t)}
                          shippingRows={stepRows("shipping", saved, order, t)}
                          billingRows={stepRows("billing", saved, order, t)}
                          paymentRows={stepRows("payment", saved, order, t)}
                          total={formatMoney(order.totalWithTax, order.currencyCode, locale)}
                          bind:terms={termsAccepted}
                          {error}
                          {submitFailure}
                          {sending}
                          {submitDisabled}
                          onBack={() => onBack("review")}
                          onEdit={goTo}
                          onSave={(data) => void saveMessage(data)}
                          {onSubmit}
                          {supportEmail}
                          basketInfo={basketNote}
                          shownPrices={basket.shownPrices}
                          {busy}
                          onHighlight={(lineIds) => (highlightedLines = lineIds)}
                          onRemoveLine={(lineId) => removeLine(lineId)}
                          onApplyCoupon={(code) => applyCoupon(code)}
                          onRemoveCoupon={(code) => removeCoupon(code)}
                        />
                      {/if}
                    </div>
                  </div>
                </Collapse>

                {#if stepDef.id !== "basket"}
                  <div
                    inert={!shown}
                    aria-hidden={shown ? undefined : "true"}
                    class="hidden transition-[grid-template-rows,opacity] duration-200 ease-out lg:grid {shown
                      ? 'grid-rows-[1fr] opacity-100 delay-100'
                      : 'grid-rows-[0fr] opacity-0'}"
                  >
                    <div class="overflow-hidden min-h-0">
                      <div class="pb-4">
                        <StepSummary
                          {locale}
                          title={translateMessage(i18n, stepDef.labelKey)}
                          summary={summaryLine(stepRows(stepDef.id, saved, order, t))}
                          onEdit={() => goTo(stepDef.id)}
                        />
                      </div>
                    </div>
                  </div>
                {/if}
              </div>
            {/each}

            {#if error !== null && step !== "review"}
              <p
                role="alert"
                class="flex items-start gap-1.5 rounded-lg bg-danger-500/10 p-2 text-sm text-danger-500"
              >
                <Icon icon="mdi:alert-circle" class="mt-0.5 shrink-0" />
                {translateMessage(i18n, error)}
              </p>
            {/if}
          </div>

          <SummaryColumn
            {locale}
            {order}
            {labels}
            {setMembers}
            {highlightedLines}
            hint={!pending && step !== "review"}
            basketInfo={basketNote}
            shownPrices={basket.shownPrices}
            {busy}
            onHighlight={(lineIds) => (highlightedLines = lineIds)}
            onRemoveLine={pending ? undefined : (lineId) => removeLine(lineId)}
            onApplyCoupon={pending ? undefined : (code) => applyCoupon(code)}
            onRemoveCoupon={pending ? undefined : (code) => removeCoupon(code)}
          />
        </div>

        <MobileActionBar
          {locale}
          backVisible={!pending && step !== steps[0].id}
          onBack={() => onBack(step)}
          nextLabel={translateMessage(
            i18n,
            pending && step === "payment" ? "checkout.payment.pay" : mobileNextLabelKey(step)
          )}
          nextDisabled={step === "review" ? submitDisabled : false}
          pending={step === "review" ? sending : advancing}
          formId={`wizard-step-${step}`}
        />
      {/if}
    </div>
  {/snippet}
</I18nGate>
