<script lang="ts">
  import type { Snippet } from "svelte";
  import { cn } from "@/lib/cn";
  import { randomUUID } from "@/lib/uuid";

  interface Props {
    "aria-label": string;
    /** The single trigger rendered beside the dialog; omit when callers open it themselves. */
    button?: Snippet<[string]>;
    content: Snippet<[() => void]>;
    onClose?: () => void;
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    class?: string;
  }

  let {
    "aria-label": ariaLabel,
    button,
    content,
    onClose,
    open = false,
    onOpenChange,
    class: className,
  }: Props = $props();

  const id = randomUUID();
  let dialogEl = $state<HTMLDialogElement | undefined>();

  $effect.pre(() => {
    if (!open || dialogEl === undefined || dialogEl.open) {
      return;
    }

    dialogEl.showModal();
  });

  function close(): void {
    if (dialogEl === undefined) {
      return;
    }

    dialogEl.close();
  }

  function handleClose(): void {
    onClose?.();
    onOpenChange?.(false);
  }
</script>

{@render button?.(id)}

<dialog
  bind:this={dialogEl}
  onclose={handleClose}
  {id}
  closedby="any"
  aria-label={ariaLabel}
  class={cn(
    "m-auto max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-lg overflow-y-auto rounded-2xl border-0 bg-white p-5 shadow-xl overscroll-contain",
    className
  )}
>
  {@render content(close)}
</dialog>

<style>
  dialog::backdrop {
    background-color: rgb(0 0 0 / 45%);
  }
</style>
