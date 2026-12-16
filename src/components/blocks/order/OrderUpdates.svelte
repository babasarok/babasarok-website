<script lang="ts">
  import Icon from "@iconify/svelte";
  import I18nGate from "@/components/ui/I18nGate.svelte";
  import type { i18n as I18n } from "i18next";
  import { INTL_LOCALE, type Locale } from "@/lib/i18n";
  import type { CustomerOrderUpdate } from "@/lib/orders/schemas";
  import {
    parseMessageArgs,
    UPDATE_KINDS,
    updateMessageKey,
    type UpdateKind,
  } from "@/lib/orders/updates";

  interface Props {
    locale: Locale;
    updates: CustomerOrderUpdate[];
  }

  let { locale, updates }: Props = $props();

  function kindOf(update: CustomerOrderUpdate): UpdateKind {
    const parsed = UPDATE_KINDS.find((kind) => kind === update.kind);

    return parsed ?? "note";
  }

  const KIND_ICONS: Record<UpdateKind, string> = {
    state: "mdi:flag-outline",
    payment: "mdi:credit-card-outline",
    modification: "mdi:pencil-outline",
    shipping: "mdi:truck-outline",
    note: "mdi:note-outline",
  };

  function formatDate(iso: string): string {
    return new Intl.DateTimeFormat(INTL_LOCALE[locale], {
      dateStyle: "long",
      timeZone: "UTC",
    }).format(new Date(iso));
  }
</script>

<I18nGate {locale}>
  {#snippet children(i18n: I18n)}
    {#if updates.length > 0}
      <section class="flex flex-col gap-3" data-testid="order-updates">
        <h2 class="text-lg font-semibold">{i18n.t("orders.updatesTitle")}</h2>
        <ol class="flex flex-col gap-3">
          {#each updates as update, index (index)}
            <li
              class="flex flex-col gap-1 rounded-xl border border-brown-200 bg-white p-4 sm:flex-row sm:items-baseline sm:gap-4"
              data-testid="order-update"
            >
              <div class="flex min-w-0 flex-1 items-start gap-3">
                <Icon
                  icon={KIND_ICONS[kindOf(update)]}
                  class="mt-0.5 shrink-0 text-xl text-brown-400"
                  aria-hidden="true"
                />
                <div class="flex min-w-0 flex-col gap-1">
                  <span class="sr-only">{i18n.t(`orders.update.kind.${kindOf(update)}`)}</span>
                  <p class="text-body">
                    {i18n.t(updateMessageKey(update.messageCode), {
                      ...parseMessageArgs(update.messageArgs, locale),
                      defaultValue: i18n.t("orders.update.fallback"),
                    })}
                  </p>
                  {#if update.trackingUrl !== null && update.trackingUrl !== ""}
                    <a
                      href={update.trackingUrl}
                      rel="noopener noreferrer"
                      target="_blank"
                      class="text-sm underline hover:text-brown-700"
                    >
                      {i18n.t("orders.trackShipment")}
                    </a>
                  {/if}
                </div>
              </div>
              <time class="shrink-0 text-sm text-brown-600" datetime={update.date}>
                {formatDate(update.date)}
              </time>
            </li>
          {/each}
        </ol>
      </section>
    {/if}
  {/snippet}
</I18nGate>
