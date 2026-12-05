<script lang="ts">
  import { onMount } from "svelte";
  import I18nGate from "@/components/ui/I18nGate.svelte";
  import type { i18n as I18n } from "i18next";
  import type { Locale } from "@/lib/i18n";
  import { FIELD } from "@/lib/basket/checkoutValues";
  import { DELIVERY_COUNTRIES, type StorefrontState } from "@/lib/storefront/policy";
  import { storefrontState } from "@/lib/storefront/client";

  interface Props {
    locale: Locale;
    idPrefix: string;
    section: "shipping" | "billing";
    initial: string;
  }

  let { locale, idPrefix, section, initial }: Props = $props();

  let storefront = $state<StorefrontState>(storefrontState.get());

  onMount(() => storefrontState.subscribe((value) => (storefront = value)));

  const ALL_COUNTRIES = ["HU", "SK"] as const;

  const countries = $derived(
    storefront.status === "ready"
      ? DELIVERY_COUNTRIES[storefront.selection.storefront]
      : [...ALL_COUNTRIES]
  );

  const country = $derived(countries.includes(initial) ? initial : countries[0]);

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
      <select
        id={`${idPrefix}-country`}
        name={FIELD.country}
        autocomplete={`${section} country`}
        class="w-full rounded border border-brown-200 bg-white px-2 py-1 text-sm transition-all focus:outline-none focus:ring-2 focus:ring-sand-300/40"
        value={country}
      >
        {#each countries as code (code)}
          <option value={code}>{countryLabel(code, i18n)}</option>
        {/each}
      </select>
    </div>
  {/snippet}
</I18nGate>
