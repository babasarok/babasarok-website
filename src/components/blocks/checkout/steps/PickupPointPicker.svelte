<script lang="ts">
  import { onMount, untrack } from "svelte";
  import {
    createVirtualizer,
    measureElement as defaultMeasureElement,
    observeElementRect as defaultObserveElementRect,
  } from "@tanstack/svelte-virtual";
  import Icon from "@iconify/svelte";
  import Dialog from "@/components/ui/Dialog.svelte";
  import I18nGate from "@/components/ui/I18nGate.svelte";
  import TextInput from "@/components/ui/TextInput.svelte";
  import Button from "@/components/ui/ActionButton.svelte";
  import { cn } from "@/lib/cn";
  import type { i18n as I18n } from "i18next";
  import type { Locale } from "@/lib/i18n";
  import { translateMessage } from "@/lib/i18next-client";
  import type { PickupPointRefusalReason, Result } from "@/lib/basket/api";
  import type { PickupPointSave } from "@/lib/basket/checkoutSaves";
  import {
    isRoundTheClock,
    pointMatchesSearch,
    sortByDistance,
    streetLine,
    type GeoPosition,
  } from "@/lib/basket/pickupPoints";
  import type { GlsDeliveryPoint, PickupPoint } from "@/lib/basket/schemas";
  import PickupPointMap from "./PickupPointMap.svelte";

  interface Props {
    locale: Locale;
    /** The delivery country the points are queried for. */
    country: string;
    /** The point stored on the order; undefined while the buyer hasn't chosen one. */
    selected: PickupPoint | undefined;
    loadPoints: (countryCode: string, refresh?: boolean) => Promise<Result<GlsDeliveryPoint[]>>;
    onPick: (pointId: string) => Promise<PickupPointSave>;
  }

  let { locale, country, selected, loadPoints, onPick }: Props = $props();

  const ESTIMATED_ROW_HEIGHT = 84;

  let isWide = $state(false);
  let scrollEl = $state<HTMLDivElement | null>(null);
  let dialogOpen = $state(false);
  let draftPointId = $state<string | undefined>();
  let mobileView = $state<"list" | "map">("list");
  const showMap = $derived(dialogOpen && (isWide || mobileView === "map"));

  onMount(() => {
    if (typeof globalThis.matchMedia !== "function") {
      return;
    }

    const queryList = globalThis.matchMedia("(min-width: 64rem)");

    isWide = queryList.matches;

    function onMediaChange(event: MediaQueryListEvent): void {
      isWide = event.matches;
    }

    queryList.addEventListener("change", onMediaChange);

    return () => {
      queryList.removeEventListener("change", onMediaChange);
    };
  });
  let points = $state<GlsDeliveryPoint[] | null>(null);
  let loading = $state(false);
  let loadFailed = $state(false);
  let query = $state("");
  let position = $state<GeoPosition | null>(null);
  let locating = $state(false);
  let geoNotice = $state(false);
  let saving = $state(false);
  /** undefined = nothing to show, null = a failure without the shop API's refusal reason. */
  let refusal = $state<PickupPointRefusalReason | null | undefined>();

  /** The chosen point's full data, when the country's points carry it (the snapshot omits the hours). */
  const chosen = $derived(cachedPoint(selected));
  const openingHours = $derived(
    chosen?.openingHours.filter((entry) => entry.open.trim() !== "") ?? []
  );

  const draftPoint = $derived.by(() => {
    if (draftPointId === undefined || points === null) {
      return;
    }

    return points.find((point) => point.id === draftPointId);
  });

  const visible = $derived.by(() => {
    if (points === null) {
      return [];
    }

    const matching = points.filter((point) => pointMatchesSearch(point, query));

    if (position === null) {
      return matching;
    }

    return sortByDistance(matching, position);
  });

  const virtualizer = createVirtualizer<HTMLDivElement, HTMLLIElement>({
    count: 0,
    getScrollElement: () => scrollEl,
    estimateSize: () => ESTIMATED_ROW_HEIGHT,
    overscan: 8,
    initialRect: { width: 400, height: 384 },
    observeElementRect: (instance, cb) =>
      defaultObserveElementRect(instance, (rect) => {
        if (rect.height > 0) {
          cb(rect);
        }
      }),
    measureElement: (element, entry, instance) => {
      const measured = defaultMeasureElement(element, entry, instance);

      if (measured > 0) {
        return measured;
      }

      return ESTIMATED_ROW_HEIGHT;
    },
  });

  $effect(() => {
    const items = visible;
    const element = scrollEl;

    untrack(() => {
      $virtualizer.setOptions({
        count: items.length,
        getScrollElement: () => element,
        getItemKey: (index) => items[index]?.id ?? index,
      });
    });
  });

  $effect(() => {
    const resetKey = `${query}:${position?.latitude ?? ""}:${position?.longitude ?? ""}`;

    untrack(() => {
      if (scrollEl !== null && resetKey.length > 0) {
        scrollEl.scrollTop = 0;
      }
    });
  });

  function measureRow(node: HTMLLIElement): { update: () => void; destroy: () => void } {
    untrack(() => $virtualizer.measureElement(node));

    return {
      update() {
        untrack(() => $virtualizer.measureElement(node));
      },
      destroy() {
        untrack(() => $virtualizer.measureElement(null));
      },
    };
  }

  function cachedPoint(snapshot: PickupPoint | undefined): GlsDeliveryPoint | undefined {
    if (snapshot === undefined || points === null) {
      return undefined;
    }

    return points.find((point) => point.id === snapshot.id);
  }

  /**
   * The points load on the first dialog open — and around a chosen point, for
   * its opening hours. Untracked: a loading/failure cycle must not re-trigger
   * the effect, the retry affordance owns that.
   */
  $effect(() => {
    if (dialogOpen || selected !== undefined) {
      untrack(() => void ensurePoints());
    }
  });

  async function ensurePoints(refresh = false): Promise<void> {
    if (loading || (points !== null && !refresh)) {
      return;
    }

    loading = true;
    loadFailed = false;

    const result = await loadPoints(country, refresh);

    loading = false;

    if (!result.ok) {
      loadFailed = true;
      return;
    }

    points = result.value;
  }

  function openDialog(): void {
    draftPointId = selected?.id;
    mobileView = "list";
    dialogOpen = true;
  }

  function openChanged(open: boolean): void {
    dialogOpen = open;
  }

  function selectFromMap(point: GlsDeliveryPoint): void {
    draftPointId = point.id;

    const index = visible.findIndex((candidate) => candidate.id === point.id);

    if (index !== -1) {
      $virtualizer.scrollToIndex(index, { align: "center" });
    }
  }

  async function confirmPick(close: () => void): Promise<void> {
    if (draftPoint === undefined) {
      return;
    }

    await choose(draftPoint, close);
  }

  async function choose(point: GlsDeliveryPoint, close: () => void): Promise<void> {
    if (saving) {
      return;
    }

    saving = true;

    try {
      const result = await onPick(point.id);

      if (result.taken) {
        refusal = undefined;
      } else {
        refusal = result.refusal;
      }
    } finally {
      saving = false;
    }

    close();
  }

  function sortByClosest(): void {
    if (!("geolocation" in globalThis.navigator)) {
      geoNotice = true;
      return;
    }

    locating = true;
    geoNotice = false;

    globalThis.navigator.geolocation.getCurrentPosition(
      (pos) => {
        position = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
        locating = false;
      },
      () => {
        geoNotice = true;
        locating = false;
      },
      { timeout: 10_000 }
    );
  }

  function badgeLabel(point: GlsDeliveryPoint, i18n: I18n): string {
    if (isRoundTheClock(point)) {
      return i18n.t("checkout.pickup.open24");
    }

    return typeLabel(point.type, i18n);
  }

  function typeLabel(type: PickupPoint["type"], i18n: I18n): string {
    return i18n.t(`checkout.pickup.types.${type}`);
  }

  // The dialog lives inside the checkout form: Enter in the search field
  // must not submit the wizard's step.
  function preventSearchSubmit(event: KeyboardEvent): void {
    if (event.key === "Enter") {
      event.preventDefault();
    }
  }
</script>

<I18nGate {locale}>
  {#snippet children(i18n: I18n)}
    <div class="flex flex-col gap-2" data-testid="pickup-picker">
      {#if selected === undefined}
        <div
          class="flex flex-col items-start gap-3 rounded-lg border border-brown-200 bg-brown-50/60 p-4"
        >
          <p class="text-sm text-body">{i18n.t("checkout.pickup.note")}</p>

          <Button
            type="button"
            variant="contained"
            class="flex h-11 items-center gap-2 px-4 uppercase"
            onclick={openDialog}
          >
            <Icon icon="mdi:map-marker-radius-outline" class="text-lg" />
            {i18n.t("checkout.pickup.choose")}
          </Button>
        </div>
      {:else}
        <div
          class="flex flex-col gap-1 rounded-lg border border-brown-200 bg-brown-50/60 p-4"
          data-testid="pickup-summary"
        >
          <div class="flex items-center justify-between gap-2">
            <p class="font-medium text-body">{selected.name}</p>
            <span class="shrink-0 rounded-full bg-brown-100 px-2 py-0.5 text-xs text-brown-700">
              {typeLabel(selected.type, i18n)}
            </span>
          </div>

          <p class="text-sm text-body">{streetLine(selected)}</p>
          <p class="text-sm text-body">{selected.zipCode} {selected.city}</p>

          {#if openingHours.length > 0}
            <details class="text-sm text-body">
              <summary class="cursor-pointer select-none">{i18n.t("checkout.pickup.hours")}</summary
              >
              <ul class="mt-1 flex flex-col">
                {#each openingHours as opening (opening.dayOfWeek)}
                  <li class="flex justify-between gap-4">
                    <span>
                      {translateMessage(i18n, `checkout.pickup.days.${opening.dayOfWeek}`)}
                    </span>
                    <span>{opening.open}</span>
                  </li>
                {/each}
              </ul>
            </details>
          {/if}

          <button
            type="button"
            class="cursor-pointer self-start text-sm font-medium text-brown-500 underline transition-colors hover:text-brown-700"
            onclick={openDialog}
          >
            {i18n.t("checkout.modify")}
          </button>
        </div>
      {/if}

      {#if refusal !== undefined}
        <p class="text-sm text-danger-500" role="alert" data-testid="pickup-refusal">
          {refusal === null
            ? translateMessage(i18n, "errors.changeFailed")
            : i18n.t(`checkout.pickup.refusal.${refusal}`)}
        </p>
      {/if}
    </div>

    <Dialog
      aria-label={i18n.t("checkout.pickup.choose")}
      open={dialogOpen}
      onOpenChange={openChanged}
      class="max-w-5xl"
    >
      {#snippet content(close)}
        <div class="flex flex-col gap-3" data-testid="pickup-dialog">
          <div class="flex items-center justify-between">
            <p class="font-heading text-xl text-dark">{i18n.t("checkout.pickup.choose")}</p>
            <button
              type="button"
              onclick={close}
              aria-label={i18n.t("checkout.pickup.close")}
              class="flex shrink-0 cursor-pointer rounded-full p-1.5 text-brown-500 transition-colors hover:bg-brown-100 hover:text-dark"
            >
              <Icon icon="mdi:close" class="text-2xl" />
            </button>
          </div>

          <div
            role="tablist"
            class="grid grid-cols-2 rounded-lg border border-brown-200 bg-brown-50 p-1 lg:hidden"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mobileView === "list"}
              data-testid="pickup-view-list"
              class={cn(
                "cursor-pointer rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                mobileView === "list"
                  ? "bg-white text-dark shadow-xs"
                  : "text-brown-600 hover:text-dark"
              )}
              onclick={() => (mobileView = "list")}
            >
              {i18n.t("checkout.pickup.list")}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={mobileView === "map"}
              data-testid="pickup-view-map"
              class={cn(
                "cursor-pointer rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                mobileView === "map"
                  ? "bg-white text-dark shadow-xs"
                  : "text-brown-600 hover:text-dark"
              )}
              onclick={() => (mobileView = "map")}
            >
              {i18n.t("checkout.pickup.map")}
            </button>
          </div>

          <div class="flex flex-col gap-3 lg:grid lg:grid-cols-[minmax(0,22rem)_1fr] lg:gap-4">
            <div class={cn("flex flex-col gap-3", mobileView === "map" && "hidden lg:flex")}>
              <label class="flex flex-col gap-1 text-sm font-medium text-body">
                {i18n.t("checkout.pickup.search")}
                <TextInput
                  type="search"
                  data-testid="pickup-search"
                  placeholder={i18n.t("checkout.pickup.searchPlaceholder")}
                  autocomplete="off"
                  onkeydown={preventSearchSubmit}
                  bind:value={query}
                />
              </label>

              <div class="flex flex-wrap items-center justify-between gap-2">
                <Button
                  type="button"
                  variant="outlined"
                  class="inline-flex h-9 items-center gap-1.5 px-3"
                  onclick={sortByClosest}
                  disabled={locating}
                  aria-busy={locating}
                >
                  <Icon icon="mdi:map-marker-radius-outline" class="shrink-0 text-base" />
                  {#if locating}
                    {i18n.t("checkout.pickup.locating")}
                  {:else}
                    {i18n.t("checkout.pickup.closest")}
                  {/if}
                </Button>

                {#if geoNotice}
                  <p class="text-xs text-brown-600" role="status" data-testid="pickup-geo-notice">
                    {i18n.t("checkout.pickup.closestFailed")}
                  </p>
                {/if}
              </div>

              {#if loading}
                <p class="text-sm text-brown-600">{i18n.t("checkout.pickup.loading")}</p>
              {:else if loadFailed}
                <div class="flex flex-col items-start gap-2">
                  <p class="text-sm text-danger-500">{i18n.t("checkout.pickup.loadFailed")}</p>

                  <Button
                    type="button"
                    variant="outlined"
                    class="h-9 px-3"
                    onclick={() => void ensurePoints(true)}
                  >
                    {i18n.t("checkout.pickup.retry")}
                  </Button>
                </div>
              {:else if visible.length === 0}
                <p class="text-sm text-brown-600">{i18n.t("checkout.pickup.empty")}</p>
              {:else}
                <div
                  class="max-h-96 overflow-y-auto pr-1"
                  data-testid="pickup-list"
                  bind:this={scrollEl}
                >
                  <ul class="relative w-full" style:height={`${$virtualizer.getTotalSize()}px`}>
                    {#each $virtualizer.getVirtualItems() as row (row.key)}
                      {@const point = visible.at(row.index)}
                      {#if point !== undefined}
                        <li
                          data-index={row.index}
                          use:measureRow
                          class="absolute top-0 left-0 w-full pb-1"
                          style:transform={`translateY(${row.start}px)`}
                        >
                          <button
                            type="button"
                            data-testid={`pickup-point-${point.id}`}
                            aria-pressed={draftPointId === point.id}
                            class={cn(
                              "flex w-full cursor-pointer flex-col gap-0.5 rounded-lg border px-3 py-2 text-left text-sm transition-all disabled:cursor-not-allowed disabled:opacity-60",
                              draftPointId === point.id
                                ? "border-brown-600 bg-brown-50 ring-1 ring-brown-500"
                                : "border-brown-200 bg-white hover:border-brown-400 hover:bg-brown-50/60"
                            )}
                            disabled={saving}
                            onclick={() => {
                              draftPointId = point.id;
                            }}
                          >
                            <span class="flex items-center justify-between gap-2">
                              <span class="font-medium text-body">{point.name}</span>
                              <span
                                class="shrink-0 rounded-full bg-brown-100 px-2 py-0.5 text-xs text-brown-700"
                              >
                                {badgeLabel(point, i18n)}
                              </span>
                            </span>

                            <span class="text-body">{streetLine(point)}</span>
                            <span class="text-body">{point.zipCode} {point.city}</span>
                          </button>
                        </li>
                      {/if}
                    {/each}
                  </ul>
                </div>
              {/if}
            </div>

            <div class={cn("h-96 lg:h-[30rem]", mobileView === "list" && "hidden lg:block")}>
              {#if showMap}
                <PickupPointMap
                  points={visible}
                  activeId={draftPointId}
                  {position}
                  filtered={query.trim() !== ""}
                  labels={{
                    open24: i18n.t("checkout.pickup.open24"),
                    types: {
                      "parcel-shop": typeLabel("parcel-shop", i18n),
                      "parcel-locker": typeLabel("parcel-locker", i18n),
                      depot: typeLabel("depot", i18n),
                    },
                    mapLabel: i18n.t("checkout.pickup.mapLabel"),
                  }}
                  onSelect={selectFromMap}
                />
              {/if}
            </div>
          </div>

          <div
            class="flex flex-wrap items-center justify-between gap-3 border-t border-brown-200 pt-3"
          >
            {#if draftPoint !== undefined}
              <div class="flex min-w-0 flex-col text-sm">
                <span class="truncate font-medium text-dark">{draftPoint.name}</span>
                <span class="truncate text-xs text-body">
                  {streetLine(draftPoint)}, {draftPoint.zipCode}
                  {draftPoint.city}
                </span>
              </div>
            {:else}
              <p class="text-sm text-brown-600">{i18n.t("checkout.pickup.note")}</p>
            {/if}

            <Button
              type="button"
              variant="contained"
              class="h-10 shrink-0 px-5 uppercase"
              data-testid="pickup-confirm"
              disabled={draftPoint === undefined || saving}
              onclick={() => void confirmPick(close)}
            >
              {i18n.t("checkout.pickup.select")}
            </Button>
          </div>
        </div>
      {/snippet}
    </Dialog>
  {/snippet}
</I18nGate>
