<script lang="ts">
  import type { i18n as I18n } from "i18next";
  import Icon from "@iconify/svelte";
  import { onMount } from "svelte";
  import Dialog from "@/components/ui/Dialog.svelte";
  import I18nGate from "@/components/ui/I18nGate.svelte";
  import { persistLocale } from "@/lib/browser-locale";
  import { localizedPath, locales, type Locale } from "@/lib/i18n";
  import { chooseStorefront, getStorefront, storefrontState } from "@/lib/storefront/client";
  import {
    regionCountries,
    type DeliveryCountry,
    type StorefrontState,
  } from "@/lib/storefront/policy";

  interface Props {
    pathname: string;
    locale: Locale;
  }

  let { pathname, locale }: Props = $props();
  let storefront = $state<StorefrontState>(storefrontState.get());
  let dialogOpen = $state(false);

  const regionOptions = regionCountries();

  const COUNTRY_LABEL_KEYS = {
    HU: "languageDialog.countryHU",
    SK: "languageDialog.countrySK",
  } as const satisfies Record<DeliveryCountry, `languageDialog.country${string}`>;

  onMount(() => {
    const unsubscribe = storefrontState.subscribe((value) => {
      storefront = value;

      if (value.status === "unavailable") {
        dialogOpen = true;
      }
    });

    void getStorefront();

    return unsubscribe;
  });
</script>

<I18nGate {locale}>
  {#snippet children(i18n: I18n)}
    <Dialog
      aria-label={i18n.t("languageDialog.open")}
      open={dialogOpen}
      onOpenChange={(open) => {
        dialogOpen = open;
      }}
    >
      {#snippet button(id)}
        <button
          type="button"
          commandfor={id}
          command="show-modal"
          aria-label={i18n.t("languageDialog.open")}
          class="flex cursor-pointer items-center gap-1 p-2 text-dark transition-colors hover:text-sand-300"
        >
          <Icon icon="mdi:web" class="text-2xl" />
        </button>
      {/snippet}
      {#snippet content(close)}
        <div class="flex items-center justify-between">
          <p class="font-heading text-xl text-dark">{i18n.t("languageDialog.open")}</p>
          <button
            type="button"
            onclick={close}
            aria-label={i18n.t("languageDialog.close")}
            class="flex shrink-0 cursor-pointer rounded-full p-1.5 text-brown-500 transition-colors hover:bg-brown-100 hover:text-dark"
          >
            <Icon icon="mdi:close" class="text-2xl" />
          </button>
        </div>

        <p class="mt-4 text-xs font-medium tracking-widest text-brown-500 uppercase">
          {i18n.t("languageDialog.language")}
        </p>
        <ul class="mt-2">
          {#each locales as candidate (candidate)}
            <li>
              {#if candidate === locale}
                <span
                  aria-current="true"
                  class="flex items-center justify-between rounded-lg bg-sand-50 p-3 font-medium text-dark"
                >
                  {i18n.t(`languageNames.${candidate}`)}
                  <Icon icon="mdi:check" class="text-lg text-accent" />
                </span>
              {:else}
                <a
                  href={localizedPath(pathname, candidate)}
                  hreflang={candidate}
                  onclick={() => persistLocale(candidate)}
                  class="flex items-center justify-between rounded-lg p-3 text-dark transition-colors hover:bg-sand-50"
                >
                  {i18n.t(`languageNames.${candidate}`)}
                  <Icon icon="mdi:chevron-right" class="text-lg text-brown-500" />
                </a>
              {/if}
            </li>
          {/each}
        </ul>

        <p class="mt-4 text-xs font-medium tracking-widest text-brown-500 uppercase">
          {i18n.t("languageDialog.region")}
        </p>
        <ul class="mt-2">
          {#each regionOptions as option (option.country)}
            <li>
              {#if
                storefront.status === "ready" &&
                storefront.selection.storefront === option.storefront}
                <span
                  aria-current="true"
                  class="flex items-center justify-between rounded-lg bg-sand-50 p-3 font-medium text-dark"
                >
                  {i18n.t(COUNTRY_LABEL_KEYS[option.country])}
                  <Icon icon="mdi:check" class="text-lg text-accent" />
                </span>
              {:else}
                <button
                  type="button"
                  onclick={() => void chooseStorefront(option.storefront)}
                  class="flex w-full cursor-pointer items-center justify-between rounded-lg p-3 text-dark transition-colors hover:bg-sand-50"
                >
                  {i18n.t(COUNTRY_LABEL_KEYS[option.country])}
                  <Icon icon="mdi:chevron-right" class="text-lg text-brown-500" />
                </button>
              {/if}
            </li>
          {/each}
        </ul>
      {/snippet}
    </Dialog>
  {/snippet}
</I18nGate>
