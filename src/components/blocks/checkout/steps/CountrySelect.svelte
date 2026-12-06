<script lang="ts">
  import { onMount } from "svelte";
  import I18nGate from "@/components/ui/I18nGate.svelte";
  import type { i18n as I18n } from "i18next";
  import type { Locale } from "@/lib/i18n";
  import { FIELD } from "@/lib/basket/checkoutValues";
  import { deliveryCountry, type StorefrontState } from "@/lib/storefront/policy";
  import { storefrontState } from "@/lib/storefront/client";

  interface Props {
    locale: Locale;
    idPrefix: string;
    initial: string;
  }

  let { locale, idPrefix, initial }: Props = $props();

  let storefront = $state<StorefrontState>(storefrontState.get());

  onMount(() => storefrontState.subscribe((value) => (storefront = value)));

  const country = $derived(deliveryCountry(storefront) ?? initial);

  function countryLabel(code: string, i18n: I18n): string {
    if (code === "SK") {
      return i18n.t("checkout.countrySK");
    }

    return i18n.t("checkout.countryHU");
  }
</script>

<I18nGate {locale}>
  {#snippet children(i18n: I18n)}
    <div class="flex flex-col gap-1">
      <label for={`${idPrefix}-country`} class="text-sm font-medium text-body">
        {i18n.t("checkout.country")}
      </label>
      <input type="hidden" name={FIELD.country} value={country} />
      <select
        id={`${idPrefix}-country`}
        disabled
        aria-describedby={`${idPrefix}-country-note`}
        class="w-full cursor-not-allowed rounded border border-brown-200 bg-brown-50/50 px-2 py-1 text-sm text-body"
        value={country}
      >
        <option value={country}>{countryLabel(country, i18n)}</option>
      </select>
      <p id={`${idPrefix}-country-note`} class="text-xs text-brown-600 italic">
        {i18n.t("checkout.countryFixed")}
      </p>
    </div>
  {/snippet}
</I18nGate>
