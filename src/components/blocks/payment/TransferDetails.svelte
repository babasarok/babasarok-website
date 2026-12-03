<script lang="ts">
  import I18nGate from "@/components/ui/I18nGate.svelte";
  import type { i18n as I18n } from "i18next";
  import type { Locale } from "@/lib/i18n";
  import { basket } from "@/lib/basket/basket.svelte";
  import { transferRows, type TransferRow } from "@/lib/basket/transfer";

  interface Props {
    locale: Locale;
    orderCode: string;
    /** The emailed payment link's token, when the page was opened from it. */
    token?: string | undefined;
  }

  let { locale, orderCode, token }: Props = $props();

  let rows = $state<TransferRow[]>([]);

  $effect(() => {
    void basket.api.bankTransferInstructions(orderCode, token).then((result) => {
      if (!result.ok || result.value === null) {
        return;
      }

      rows = transferRows(result.value, locale);
    });
  });
</script>

<I18nGate {locale}>
  {#snippet children(i18n: I18n)}
    {#if rows.length > 0}
      <section
        class="flex w-full flex-col gap-2 rounded-xl border border-success-600/40 bg-white p-4 text-left"
        data-testid="transfer-details"
      >
        <h2 class="font-semibold text-success-800">{i18n.t("payment.transfer.title")}</h2>
        <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          {#each rows as row (row.key)}
            <dt class="text-brown-600">{i18n.t(`payment.transfer.${row.key}`)}</dt>
            <dd class="min-w-0 font-medium break-words text-body">{row.value}</dd>
          {/each}
        </dl>
        <p class="text-sm text-body">{i18n.t("payment.transfer.referenceNote")}</p>
      </section>
    {/if}
  {/snippet}
</I18nGate>
