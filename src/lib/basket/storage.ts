import type { TokenStore } from "./api";
import type { StorefrontCode } from "@/lib/storefront/policy";

const TOKEN_KEYS: Record<StorefrontCode, string> = {
  hu: "babasarok-basket-token-v1:hu",
  eur: "babasarok-basket-token-v1:eur",
};
const REVISION_KEY = "babasarok-basket-revision";
const LEGACY_BASKET_KEY = "babasarok-order-state";

export const BASKET_STORAGE_KEYS: readonly string[] = [...Object.values(TOKEN_KEYS), REVISION_KEY];

type StorageAccess = () => Storage | null;

function getStorage(): Storage | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

export function createTokenStore(storage: StorageAccess = getStorage): TokenStore {
  const memory: Record<StorefrontCode, string | null> = { hu: null, eur: null };

  return {
    get(storefront) {
      try {
        return storage()?.getItem(TOKEN_KEYS[storefront]) ?? memory[storefront];
      } catch {
        return memory[storefront];
      }
    },
    set(storefront, token) {
      memory[storefront] = token;

      try {
        storage()?.setItem(TOKEN_KEYS[storefront], token);
      } catch {
        // Persisting is best effort: the basket still works in-session.
      }
    },
    clear(storefront) {
      memory[storefront] = null;

      try {
        storage()?.removeItem(TOKEN_KEYS[storefront]);
      } catch {
        // Nothing to clear when storage is unavailable.
      }
    },
  };
}

export function announceBasketChange(): void {
  try {
    getStorage()?.setItem(REVISION_KEY, String(Date.now()));
  } catch {
    // Other tabs just miss the hint.
  }
}

export function dropLegacyBasket(): void {
  try {
    getStorage()?.removeItem(LEGACY_BASKET_KEY);
  } catch {
    // Nothing to drop when storage is unavailable.
  }
}
