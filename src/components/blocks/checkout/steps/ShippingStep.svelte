<script lang="ts">
  import { onMount } from "svelte";
  import Icon from "@iconify/svelte";
  import Button from "@/components/ui/ActionButton.svelte";
  import AddressFields from "./AddressFields.svelte";
  import CountrySelect from "./CountrySelect.svelte";
  import Collapse from "@/components/blocks/checkout/wizard/Collapse.svelte";
  import I18nGate from "@/components/ui/I18nGate.svelte";
  import type { i18n as I18n } from "i18next";
  import type { Locale } from "@/lib/i18n";
  import { FIELD, type AddressValues } from "@/lib/basket/checkoutValues";
  import { deliveryEstimate, deliveryTimeLabel } from "@/lib/basket/deliveryTime";
  import { formatMoney } from "@/lib/basket/money";
  import { selectedMethod, type FieldCheck } from "@/lib/basket/readiness";
  import {
    depositAmount,
    requiresAddress,
    requiresPickupPoint,
    type GlsDeliveryPoint,
    type PickupPoint,
    type ShippingQuote,
  } from "@/lib/basket/schemas";
  import type { PickupPointSave } from "@/lib/basket/checkoutSaves";
  import type { Result } from "@/lib/basket/api";
  import { translateMessage } from "@/lib/i18next-client";
  import { deliveryCountry, type StorefrontState } from "@/lib/storefront/policy";
  import { storefrontState } from "@/lib/storefront/client";
  import PickupPointPicker from "./PickupPointPicker.svelte";

  interface Props {
    locale: Locale;
    initial: AddressValues;
    methods: ShippingQuote[];
    /** False while the eligible methods are still loading: the empty list is not yet the verdict. */
    methodsLoaded: boolean;
    selectedId: string | undefined;
    methodPending: boolean;
    pending: boolean;
    currencyCode: string;
    subTotalWithTax: number;
    /** The pickup point stored on the order, shown by the picker for point methods. */
    pickupPoint: PickupPoint | undefined;
    /** Resolves with how the point save ended — rides the queue after the method save. */
    onPickupPoint: (pointId: string) => Promise<PickupPointSave>;
    /** The country's GLS points, cached by the wizard for its lifetime. */
    loadPoints: (countryCode: string, refresh?: boolean) => Promise<Result<GlsDeliveryPoint[]>>;
    error?: FieldCheck | undefined;
    onMethod: (shippingMethodId: string) => Promise<boolean>;
    onSave: (data: FormData) => void;
    onContinue: (data: FormData) => void;
    onBack: () => void;
  }

  let {
    locale,
    initial,
    methods,
    methodsLoaded,
    selectedId,
    methodPending,
    pending,
    currencyCode,
    subTotalWithTax,
    pickupPoint,
    onPickupPoint,
    loadPoints,
    error,
    onMethod,
    onSave,
    onContinue,
    onBack,
  }: Props = $props();

  const METHOD_INPUT = "shippingMethod";

  const method = $derived(selectedMethod(methods, selectedId));
  const addressError = $derived(
    error !== undefined && error.field !== "method" && error.field !== "pickupPoint"
  );
  // The address form belongs to the chosen method: it opens when the method
  // needs one, not before — the storefront's own country is saved on arrival,
  // which is what makes the delivery methods eligible in the first place. A
  // pickup-point method needs no address: the picker takes its place.
  const showAddress = $derived(
    (requiresAddress(method) && !requiresPickupPoint(method)) || addressError
  );
  const showPicker = $derived(requiresPickupPoint(method));

  let storefront = $state<StorefrontState>(storefrontState.get());
  let countrySaved = $state(false);

  // The points are queried for the delivery country the storefront saved on
  // arrival — the same country the picker's mutation validates against.
  const pickerCountry = $derived(deliveryCountry(storefront) ?? initial.country);

  onMount(() => storefrontState.subscribe((value) => (storefront = value)));

  // The delivery methods' eligibility starts at the destination country, and
  // the storefront already knows it — saving it on arrival surfaces the
  // methods without asking the buyer for an address first.
  $effect(() => {
    const country = deliveryCountry(storefront);

    if (
      country === undefined ||
      countrySaved ||
      country === initial.country ||
      !methodsLoaded ||
      methods.length > 0
    ) {
      return;
    }

    countrySaved = true;

    const data = new FormData();

    data.set(FIELD.country, country);
    onSave(data);
  });

  let picked = $derived(selectedId);

  async function onPick(shippingMethodId: string): Promise<void> {
    const taken = await onMethod(shippingMethodId);

    if (!taken) {
      picked = selectedId;
    }
  }

  function isBelowDeposit(option: ShippingQuote): boolean {
    const deposit = depositAmount(option);

    return deposit > 0 && subTotalWithTax < deposit;
  }

  function optionCardClass(optionId: string, blocked: boolean): string {
    if (blocked) {
      return "cursor-not-allowed border-brown-200 bg-brown-50/40 opacity-60";
    }

    if (selectedId === optionId) {
      return "cursor-pointer border-brown-600 bg-brown-50 ring-1 ring-brown-500";
    }

    return "cursor-pointer border-brown-200 bg-white hover:border-brown-400";
  }

  function onChange(event: Event & { currentTarget: HTMLFormElement }): void {
    const target = event.target;

    if (target instanceof HTMLInputElement && target.name === METHOD_INPUT) {
      return;
    }

    // The pickup-point dialog's controls (the search field) must not save
    // their values as the step's address.
    if (target instanceof Element && target.closest("dialog") !== null) {
      return;
    }

    onSave(new FormData(event.currentTarget));
  }
</script>

<I18nGate {locale}>
  {#snippet children(i18n: I18n)}
    <form
      id="wizard-step-shipping"
      data-testid="step-shipping"
      class="flex flex-col gap-4 rounded-2xl border border-brown-200 bg-white p-4 sm:p-6 lg:rounded-none lg:border-0 lg:bg-transparent lg:p-0"
      onchange={onChange}
      onsubmit={(event) => {
        event.preventDefault();
        onContinue(new FormData(event.currentTarget));
      }}
    >
      <CountrySelect {locale} idPrefix="shipping" initial={initial.country} />

      <div class="flex flex-col gap-2" role="radiogroup" aria-label={i18n.t("checkout.shipping")}>
        {#each methods as option (option.id)}
          {@const blocked = isBelowDeposit(option)}
          {@const estimate = deliveryEstimate(option)}
          <label
            class="flex flex-col gap-1 rounded-lg border px-4 py-3 text-sm transition-all {optionCardClass(
              option.id,
              blocked
            )}"
          >
            <span class="flex items-center gap-3">
              <input
                type="radio"
                name={METHOD_INPUT}
                value={option.id}
                data-testid={`method-${option.id}`}
                class="size-4 shrink-0 accent-accent"
                bind:group={picked}
                disabled={methodPending || blocked}
                aria-invalid={error?.field === "method"}
                onchange={() => onPick(option.id)}
              />
              <span class="font-medium text-body">{option.name}</span>
              <span class="text-body">·</span>
              <span class="text-body">{formatMoney(option.priceWithTax, currencyCode)}</span>
            </span>

            {#if estimate !== undefined}
              <span class="pl-7 text-xs text-brown-600">
                {deliveryTimeLabel(estimate, (key, vars) => translateMessage(i18n, key, vars))}
              </span>
            {/if}

            {#if blocked}
              <span class="pl-7 text-xs text-brown-600">
                {i18n.t("checkout.codMinTotal", {
                  amount: formatMoney(depositAmount(option), currencyCode),
                })}
              </span>
            {/if}
          </label>
        {/each}

        {#if methods.length === 0 && (!methodsLoaded || methodPending)}
          <div
            class="h-12 animate-pulse rounded-lg border border-brown-200 bg-brown-50/60"
            aria-hidden="true"
          ></div>
        {/if}
      </div>

      {#if error?.field === "method"}
        <p class="text-sm text-danger-500" role="alert">
          {translateMessage(i18n, error.message)}
        </p>
      {/if}

      <Collapse open={showPicker}>
        <PickupPointPicker
          {locale}
          country={pickerCountry}
          selected={pickupPoint}
          {loadPoints}
          onPick={onPickupPoint}
        />
      </Collapse>

      {#if error?.field === "pickupPoint"}
        <p class="text-sm text-danger-500" role="alert">
          {translateMessage(i18n, error.message)}
        </p>
      {/if}

      <Collapse open={showAddress}>
        <div class="flex flex-col gap-2 pt-2">
          <AddressFields
            {locale}
            {initial}
            section="shipping"
            idPrefix="shipping"
            countryHidden
            {error}
          />

          <p class="flex items-center gap-1.5 text-xs text-brown-600 italic">
            <Icon icon="mdi:information-outline" class="shrink-0" />
            {i18n.t("checkout.addressNote")}
          </p>
        </div>
      </Collapse>

      <div class="mt-2 hidden items-center justify-between gap-3 lg:flex">
        <Button type="button" variant="outlined" class="h-11 px-6" onclick={onBack}>
          {i18n.t("checkout.back")}
        </Button>

        <Button
          type="submit"
          variant="contained"
          class="flex h-11 flex-nowrap items-center gap-2 px-6 uppercase"
          disabled={pending}
          aria-busy={pending}
        >
          {i18n.t("checkout.continueBilling")}
          <Icon
            icon={pending ? "mdi:loading" : "mdi:arrow-right"}
            class="text-lg {pending ? 'animate-spin' : ''}"
          />
        </Button>
      </div>
    </form>
  {/snippet}
</I18nGate>
