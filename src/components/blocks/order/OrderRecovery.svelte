<script lang="ts">
  import Icon from "@iconify/svelte";
  import I18nGate from "@/components/ui/I18nGate.svelte";
  import type { i18n as I18n } from "i18next";
  import { localizedPath, type Locale } from "@/lib/i18n";
  import { ordersApi } from "@/lib/orders/client.svelte";
  import { parseRecoveryCode } from "@/lib/orders/params";

  interface Props {
    locale: Locale;
    supportEmail: string | null | undefined;
  }

  let { locale, supportEmail }: Props = $props();

  let email = $state("");
  let orderCode = $state("");
  let sending = $state(false);
  let sent = $state(false);
  let failed = $state(false);

  $effect(() => {
    const prefilled = parseRecoveryCode(new URLSearchParams(globalThis.location.search));

    if (prefilled !== "") {
      orderCode = prefilled;
    }
  });

  /**
   * The answer is generic by contract: the mutation returns true whether or
   * not the pair matched, so the page never reveals that an order exists.
   */
  async function requestLink(event: SubmitEvent): Promise<void> {
    event.preventDefault();

    if (sending) {
      return;
    }

    sending = true;
    failed = false;
    const result = await ordersApi.requestCustomerOrderLink(email.trim(), orderCode.trim());

    sending = false;

    if (!result.ok) {
      failed = true;
      return;
    }

    sent = true;
  }
</script>

<I18nGate {locale}>
  {#snippet children(i18n: I18n)}
    <div
      class="flex flex-col gap-6 rounded-2xl border border-brown-200 bg-brown-50 p-8 lg:mx-auto lg:max-w-160"
    >
      {#if sent}
        <div class="flex flex-col items-center gap-3 text-center">
          <Icon icon="mdi:email-check-outline" class="text-4xl text-success-600" />
          <p class="text-lg font-semibold text-success-800">{i18n.t("orders.recovery.sent")}</p>
          <p class="text-sm text-body">{i18n.t("orders.recovery.sentNote")}</p>
          <a
            href={localizedPath("/", locale)}
            class="mt-2 flex h-11 items-center justify-center rounded-md bg-brown-500 px-4 text-sm font-medium uppercase text-white transition-all hover:bg-brown-700"
          >
            {i18n.t("payment.backHome")}
          </a>
        </div>
      {:else}
        <p class="text-body">{i18n.t("orders.recovery.intro")}</p>
        <form class="flex flex-col gap-4" onsubmit={requestLink} data-testid="order-recovery-form">
          <div class="flex flex-col gap-1">
            <label class="text-sm font-medium" for="recovery-email">
              {i18n.t("checkout.email")}
            </label>
            <input
              id="recovery-email"
              type="email"
              required
              bind:value={email}
              autocomplete="email"
              class="h-11 rounded-md border border-brown-200 bg-white px-3 text-body focus:border-brown-500 focus:outline-none"
            />
          </div>
          <div class="flex flex-col gap-1">
            <label class="text-sm font-medium" for="recovery-code">
              {i18n.t("orders.recovery.codeLabel")}
            </label>
            <input
              id="recovery-code"
              type="text"
              required
              bind:value={orderCode}
              class="h-11 rounded-md border border-brown-200 bg-white px-3 text-body focus:border-brown-500 focus:outline-none"
            />
          </div>
          {#if failed}
            <p class="text-sm text-danger-500" role="alert">{i18n.t("orders.recovery.failed")}</p>
          {/if}
          <button
            type="submit"
            disabled={sending}
            class="flex h-11 cursor-pointer items-center justify-center rounded-md bg-brown-500 px-4 text-sm font-medium uppercase text-white transition-all hover:bg-brown-700 disabled:cursor-not-allowed disabled:opacity-60"
            data-testid="order-recovery-submit"
          >
            {i18n.t("orders.recovery.submit")}
          </button>
        </form>
        {#if supportEmail}
          <p class="text-sm text-body">
            {i18n.t("orders.recovery.supportPrefix")}
            <a class="underline hover:text-brown-700" href={`mailto:${supportEmail}`}
              >{supportEmail}</a
            >
          </p>
        {/if}
      {/if}
    </div>
  {/snippet}
</I18nGate>
