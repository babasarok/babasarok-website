<script lang="ts">
  import { onMount } from "svelte";
  import { chooseStorefront, getStorefront, storefrontState } from "@/lib/storefront/client";
  import type { StorefrontState } from "@/lib/storefront/policy";
  import type { Locale } from "@/lib/i18n";
  import { resources } from "@/locales/resources";

  interface Props {
    locale: Locale;
  }

  let { locale }: Props = $props();
  let state = $state<StorefrontState>(storefrontState.get());

  onMount(() => {
    const unsubscribe = storefrontState.subscribe((value) => {
      state = value;
    });

    void getStorefront();

    return unsubscribe;
  });

  const labels = $derived(resources[locale].translation.storefrontSelection);
</script>

{#if state.status === "unavailable"}
  <section
    aria-labelledby="storefront-selection-heading"
    aria-live="polite"
    class="mx-auto my-6 flex w-full max-w-7xl flex-col items-center gap-3 px-4 text-center"
  >
    <p id="storefront-selection-heading" class="text-brown-700">{labels.unavailable}</p>
    <div class="flex flex-wrap justify-center gap-3">
      <button
        class="rounded-lg border border-brown-600 px-4 py-2 text-brown-700 hover:bg-brown-100"
        type="button"
        onclick={() => void chooseStorefront("hu")}
      >
        {labels.hu}
      </button>
      <button
        class="rounded-lg border border-brown-600 px-4 py-2 text-brown-700 hover:bg-brown-100"
        type="button"
        onclick={() => void chooseStorefront("eur")}
      >
        {labels.eur}
      </button>
    </div>
  </section>
{/if}
