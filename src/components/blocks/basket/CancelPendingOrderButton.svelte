<script lang="ts">
  import Dialog from "@/components/ui/Dialog.svelte";
  import I18nGate from "@/components/ui/I18nGate.svelte";
  import type { i18n as I18n } from "i18next";
  import type { Locale } from "@/lib/i18n";
  import { basket } from "@/lib/basket/basket.svelte";

  interface Props {
    locale: Locale;
    orderCode: string;
    onCancelled?: () => void;
  }

  let { locale, orderCode, onCancelled }: Props = $props();

  let dialogOpen = $state(false);
  let cancelling = $state(false);
  let failed = $state(false);

  function openConfirm(): void {
    failed = false;
    dialogOpen = true;
  }

  async function confirmCancel(close: () => void): Promise<void> {
    if (cancelling) {
      return;
    }

    cancelling = true;
    failed = false;
    const result = await basket.cancelPending(orderCode);
    cancelling = false;

    if (!result.ok) {
      failed = true;
      return;
    }

    close();
    onCancelled?.();
  }
</script>

<I18nGate {locale}>
  {#snippet children(i18n: I18n)}
    <button
      type="button"
      onclick={openConfirm}
      class="flex h-9 w-full cursor-pointer items-center justify-center rounded-md border border-brown-300 px-3 text-xs font-medium text-brown-700 transition-colors hover:bg-brown-100"
      data-testid="cancel-pending-order-trigger"
    >
      {i18n.t("basket.cancelPending")}
    </button>

    <Dialog
      aria-label={i18n.t("basket.cancelPendingTitle")}
      open={dialogOpen}
      onOpenChange={(next) => (dialogOpen = next)}
    >
      {#snippet content(close)}
        <div class="flex flex-col gap-4" data-testid="cancel-pending-order-dialog">
          <h2 class="text-lg font-semibold text-dark">
            {i18n.t("basket.cancelPendingTitle")}
          </h2>
          <p class="text-sm text-body">
            {i18n.t("basket.cancelPendingNote", { code: orderCode })}
          </p>
          {#if failed}
            <p class="text-sm text-danger-500" role="alert">
              {i18n.t("basket.cancelPendingFailed")}
            </p>
          {/if}
          <div class="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onclick={close}
              disabled={cancelling}
              class="flex h-10 cursor-pointer items-center justify-center rounded-md border border-brown-300 px-4 text-sm font-medium text-brown-700 transition-colors hover:bg-brown-50 disabled:cursor-not-allowed disabled:opacity-60"
              data-testid="cancel-pending-order-keep"
            >
              {i18n.t("basket.cancelPendingKeep")}
            </button>
            <button
              type="button"
              onclick={() => void confirmCancel(close)}
              disabled={cancelling}
              class="flex h-10 cursor-pointer items-center justify-center rounded-md bg-danger-500 px-4 text-sm font-medium text-white transition-colors hover:bg-danger-600 disabled:cursor-not-allowed disabled:opacity-60"
              data-testid="cancel-pending-order-confirm"
            >
              {i18n.t("basket.cancelPendingConfirm")}
            </button>
          </div>
        </div>
      {/snippet}
    </Dialog>
  {/snippet}
</I18nGate>
