import { PUBLIC_VENDURE_API_URL } from "astro:env/client";
import { trackMetaAddToCart } from "@/lib/metaEvents";
import { pageLanguageCode } from "@/lib/vendure/client";
import { storefrontState, waitForStorefrontSelection } from "@/lib/storefront/client";
import type { StorefrontCode } from "@/lib/storefront/policy";
import { createBasketApi, type LineInput, type Result } from "./api";
import type { Order } from "./schemas";
import { loadActiveOrder } from "./tokenRejection";
import { loadShownPrices, rememberShownPrice, type ShownPrices } from "./stale";
import {
  BASKET_STORAGE_KEYS,
  announceBasketChange,
  createTokenStore,
  dropLegacyBasket,
} from "./storage";

function priceStorage(): Storage | null {
  try {
    return globalThis.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * The single live basket (the Vendure active order) shared by every order
 * island on the page. Other tabs announce their changes through localStorage;
 * every mutation result replaces the order wholesale.
 */
class Basket {
  order = $state<Order | null>(null);
  loaded = $state(false);
  loadFailed = $state(false);
  /** The rendered order is the caller's placed-but-unpaid Barion order: immutable, payment pending. */
  pendingPayment = $state(false);
  /** Code of the pending order most recently cancelled from the header/checkout basket. */
  cancelledOrderCode = $state<string | null>(null);
  shownPrices = $state<ShownPrices>({});
  #started = false;
  #storefront: StorefrontCode | null = null;
  #generation = 0;

  readonly #tokens = createTokenStore();

  readonly api = createBasketApi({
    fetch: (input, init) => fetch(input, init),
    apiUrl: PUBLIC_VENDURE_API_URL,
    languageCode: () => pageLanguageCode(globalThis.location.pathname),
    getStorefront: waitForStorefrontSelection,
    tokens: this.#tokens,
  });

  get count(): number {
    return this.order?.totalQuantity ?? 0;
  }

  start(): void {
    if (this.#started) {
      return;
    }

    this.#started = true;
    dropLegacyBasket();
    globalThis.document.addEventListener("astro:page-load", () => {
      void this.refresh();
    });
    globalThis.addEventListener("storage", (event) => {
      if (event.key !== null && BASKET_STORAGE_KEYS.includes(event.key)) {
        void this.refresh();
      }
    });
    storefrontState.subscribe((state) => {
      if (state.status !== "ready") {
        if (this.#storefront !== null) {
          this.#generation += 1;
        }

        this.#storefront = null;
        this.order = null;
        this.loaded = false;
        this.loadFailed = false;
        this.pendingPayment = false;
        this.shownPrices = {};
        return;
      }

      if (this.#storefront === state.selection.storefront) {
        return;
      }

      this.#generation += 1;
      this.#storefront = state.selection.storefront;
      this.order = null;
      this.loaded = false;
      this.loadFailed = false;
      this.pendingPayment = false;
      this.shownPrices = loadShownPrices(priceStorage(), this.#storefront);
      void this.refresh();
    });
  }

  async refresh(): Promise<void> {
    const storefront = this.#storefront;

    if (storefront === null) {
      return;
    }

    const generation = this.#generation;
    const load = await loadActiveOrder({
      activeOrder: () => this.api.activeOrder(),
      discardToken: () => this.#tokens.clear(storefront),
    });

    if (generation !== this.#generation) {
      return;
    }

    this.loaded = true;
    this.loadFailed = load === null;

    if (load === null) {
      return;
    }

    if (load.order !== null) {
      this.order = load.order;
      this.pendingPayment = false;
      this.shownPrices = loadShownPrices(priceStorage(), storefront);
      return;
    }

    // No active order: the caller's unpaid Barion order still shows as the
    // basket until its payment settles — coming back from the gateway or a
    // reload must not look like the order vanished. A placed order is
    // immutable, so the basket renders it read-only.
    const pending = await this.api.barionPendingOrder();

    if (generation !== this.#generation) {
      return;
    }

    if (pending.ok && pending.value !== null) {
      this.order = pending.value;
      this.pendingPayment = true;
    } else {
      this.order = null;
      this.pendingPayment = false;
    }

    this.shownPrices = loadShownPrices(priceStorage(), storefront);
  }

  apply(
    result: Result<Order>,
    storefront: StorefrontCode | null = this.#storefront,
    generation: number = this.#generation
  ): Result<Order> {
    if (result.ok) {
      if (
        storefront === null ||
        this.#storefront !== storefront ||
        this.#generation !== generation
      ) {
        return result;
      }

      const currencyCode = storefront === "hu" ? "HUF" : "EUR";

      if (result.value.currencyCode !== currencyCode) {
        return result;
      }

      this.order = result.value;
      this.pendingPayment = false;
      announceBasketChange();
    }

    return result;
  }

  async add(input: LineInput): Promise<Result<Order>> {
    const storefront = this.#storefront;
    const generation = this.#generation;
    const result = await this.api.addItem(input);
    const applied = this.apply(result, storefront, generation);

    if (applied.ok) {
      const addedLine = applied.value.lines.findLast(
        (line) => line.productVariant.id === input.productVariantId
      );

      trackMetaAddToCart({
        contentId: input.productVariantId,
        quantity: input.quantity,
        currency: applied.value.currencyCode,
        valueMinor: addedLine ? addedLine.unitPriceWithTax * input.quantity : 0,
      });
    }

    return applied;
  }

  async adjust(orderLineId: string, quantity: number): Promise<Result<Order>> {
    const storefront = this.#storefront;
    const generation = this.#generation;
    const result = await this.api.adjustLine(orderLineId, quantity);

    return this.apply(result, storefront, generation);
  }

  async remove(orderLineId: string): Promise<Result<Order>> {
    const storefront = this.#storefront;
    const generation = this.#generation;
    const result = await this.api.removeLine(orderLineId);

    return this.apply(result, storefront, generation);
  }

  async applyCoupon(code: string): Promise<Result<Order>> {
    const storefront = this.#storefront;
    const generation = this.#generation;
    const result = await this.api.applyCouponCode(code);

    return this.apply(result, storefront, generation);
  }

  async removeCoupon(code: string): Promise<Result<Order>> {
    const storefront = this.#storefront;
    const generation = this.#generation;
    const result = await this.api.removeCouponCode(code);

    return this.apply(result, storefront, generation);
  }

  async setShippingMethod(shippingMethodId: string): Promise<Result<Order>> {
    const storefront = this.#storefront;
    const generation = this.#generation;
    const result = await this.api.setShippingMethod(shippingMethodId);

    return this.apply(result, storefront, generation);
  }

  rememberShownPrice(lineId: string, price: number): void {
    if (this.#storefront === null) {
      return;
    }

    rememberShownPrice(priceStorage(), this.#storefront, lineId, price);
    this.shownPrices = loadShownPrices(priceStorage(), this.#storefront);
  }

  async cancelPending(orderCode: string): Promise<Result<boolean>> {
    const result = await this.api.cancelPendingBarionOrder(orderCode);

    if (result.ok) {
      this.cancelledOrderCode = orderCode;
      this.finish();
    }

    return result;
  }

  finish(): void {
    this.order = null;
    this.pendingPayment = false;
    announceBasketChange();
  }
}

export const basket = new Basket();
