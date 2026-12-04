<script lang="ts">
  import Icon from "@iconify/svelte";
  import Button from "@/components/ui/ActionButton.svelte";
  import AddressFields from "./AddressFields.svelte";
  import Collapse from "@/components/blocks/checkout/wizard/Collapse.svelte";
  import I18nGate from "@/components/ui/I18nGate.svelte";
  import type { i18n as I18n } from "i18next";
  import type { Locale } from "@/lib/i18n";
  import type { AddressValues } from "@/lib/basket/checkoutValues";
  import { formatMoney } from "@/lib/basket/money";
  import { selectedMethod, type FieldCheck } from "@/lib/basket/readiness";
  import { requiresAddress, type ShippingQuote } from "@/lib/basket/schemas";
  import { translateMessage } from "@/lib/i18next-client";

  interface Props {
    locale: Locale;
    initial: AddressValues;
    methods: ShippingQuote[];
    /** False while the eligible methods are still loading: the empty list is not yet the verdict. */
    methodsLoaded: boolean;
    selectedId: string | undefined;
    methodPending: boolean;
    methodResets: number;
    pending: boolean;
    currencyCode: string;
    error?: FieldCheck | undefined;
    onMethod: (shippingMethodId: string) => void;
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
    methodResets,
    pending,
    currencyCode,
    error,
    onMethod,
    onSave,
    onContinue,
    onBack,
  }: Props = $props();

  const METHOD_INPUT = "shippingMethod";

  const method = $derived(selectedMethod(methods, selectedId));
  const addressError = $derived(error !== undefined && error.field !== "method");
  // No eligible method at all (the EUR storefront's delivery is the only one,
  // and it is address-gated): the buyer needs the address form to unlock the
  // methods — without it the step dead-ends on an empty radio list.
  const showAddress = $derived(
    requiresAddress(method) ||
      addressError ||
      (methodsLoaded && method === undefined && methods.length === 0)
  );

  function onChange(event: Event & { currentTarget: HTMLFormElement }): void {
    if (event.target instanceof HTMLInputElement && event.target.name === METHOD_INPUT) {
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
      <div class="flex flex-col gap-2" role="radiogroup" aria-label={i18n.t("checkout.shipping")}>
        {#key methodResets}
          {#each methods as option (option.id)}
            <label
              class="flex cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 text-sm transition-all {selectedId ===
              option.id
                ? 'border-brown-600 bg-brown-50 ring-1 ring-brown-500'
                : 'border-brown-200 bg-white hover:border-brown-400'}"
            >
              <input
                type="radio"
                name={METHOD_INPUT}
                value={option.id}
                data-testid={`method-${option.id}`}
                class="size-4 shrink-0 accent-accent"
                checked={option.id === selectedId}
                disabled={methodPending}
                aria-invalid={error?.field === "method"}
                onchange={() => onMethod(option.id)}
              />
              <span class="font-medium text-body">{option.name}</span>
              <span class="text-body">·</span>
              <span class="text-body">{formatMoney(option.priceWithTax, currencyCode)}</span>
            </label>
          {/each}
        {/key}
      </div>

      {#if error?.field === "method"}
        <p class="text-sm text-danger-500" role="alert">
          {translateMessage(i18n, error.message)}
        </p>
      {/if}

      <Collapse open={showAddress}>
        <div class="flex flex-col gap-2 pt-2">
          <AddressFields {locale} {initial} section="shipping" idPrefix="shipping" {error} />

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
