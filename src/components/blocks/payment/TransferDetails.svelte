<script lang="ts">
  import Icon from "@iconify/svelte";
  import I18nGate from "@/components/ui/I18nGate.svelte";
  import type { i18n as I18n } from "i18next";
  import type { Locale } from "@/lib/i18n";
  import { basket } from "@/lib/basket/basket.svelte";
  import {
    DIJBEKERO_POLL_INTERVAL_MS,
    DIJBEKERO_POLL_BUDGET_MS,
    referenceValue,
    transferRows,
    type ReferenceValue,
    type TransferInstructions,
    type TransferRow,
  } from "@/lib/basket/transfer";

  interface Props {
    locale: Locale;
    orderCode: string;
    /** The emailed payment link's token, when the page was opened from it. */
    token?: string | undefined;
  }

  let { locale, orderCode, token }: Props = $props();

  let instructions = $state<TransferInstructions | null>(null);
  let elapsed = $state(0);

  /**
   * The díjbekérő issues seconds after the order is placed, so the first load
   * rarely carries the reference: the panel re-reads the instructions until it
   * arrives (the emails take the same wait server-side), then stops.
   */
  $effect(() => {
    const started = Date.now();
    let timer: ReturnType<typeof globalThis.setInterval> | undefined;

    function stop(): void {
      if (timer !== undefined) {
        globalThis.clearInterval(timer);
        timer = undefined;
      }
    }

    async function poll(): Promise<void> {
      const result = await basket.api.bankTransferInstructions(orderCode, token);

      if (!result.ok) {
        return;
      }

      instructions = result.value;

      if (result.value === null || result.value.reference !== null) {
        stop();
      }
    }

    void poll();

    timer = globalThis.setInterval(() => {
      elapsed = Date.now() - started;

      if (elapsed >= DIJBEKERO_POLL_BUDGET_MS) {
        stop();
        return;
      }

      void poll();
    }, DIJBEKERO_POLL_INTERVAL_MS);

    return () => stop();
  });

  const rows = $derived<TransferRow[]>(
    instructions === null ? [] : transferRows(instructions, locale)
  );

  const reference = $derived<ReferenceValue>(
    instructions === null ? { kind: "pending" } : referenceValue(instructions.reference, elapsed)
  );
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
            <dd class="min-w-0 font-medium break-words text-body">
              {#if row.key === "reference"}
                {#if reference.kind === "number"}
                  {reference.value}
                {:else if reference.kind === "email"}
                  {i18n.t("payment.transfer.referenceByEmail")}
                {:else}
                  <Icon
                    icon="mdi:loading"
                    class="inline-block h-4 w-4 animate-spin align-[-3px] text-brown-500"
                    aria-hidden="true"
                  />
                  <span class="sr-only">{i18n.t("payment.transfer.referencePending")}</span>
                {/if}
              {:else}
                {row.value}
              {/if}
            </dd>
          {/each}
        </dl>
        <p class="text-sm text-body">{i18n.t("payment.transfer.referenceNote")}</p>
      </section>
    {/if}
  {/snippet}
</I18nGate>
