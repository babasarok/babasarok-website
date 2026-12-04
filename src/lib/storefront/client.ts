import { atom } from "nanostores";
import {
  STOREFRONT_OVERRIDE_COOKIE,
  StorefrontOverrideCookieSchema,
  StorefrontResponseSchema,
  type StorefrontCode,
  type StorefrontSelection,
  type StorefrontState,
} from "./policy";

const COOKIE_MAX_AGE_SECONDS = 31_536_000;

export interface StorefrontClientDeps {
  fetch: typeof fetch;
  writeOverrideCookie: (value: StorefrontCode) => void | Promise<void>;
}

export interface StorefrontClient {
  state: ReturnType<typeof atom<StorefrontState>>;
  resolve: () => Promise<StorefrontSelection | null>;
  waitForSelection: () => Promise<StorefrontSelection>;
  chooseStorefront: (code: StorefrontCode) => Promise<void>;
}

export function createStorefrontClient(deps: StorefrontClientDeps): StorefrontClient {
  const state = atom<StorefrontState>({ status: "loading" });
  let generation = 0;
  let resolved = false;
  let selection: StorefrontSelection | null = null;
  let pending: Promise<StorefrontSelection | null> | undefined;
  let waiting: Array<(value: StorefrontSelection) => void> = [];

  function publish(value: StorefrontSelection | null): void {
    selection = value;
    resolved = true;

    if (value === null) {
      state.set({ status: "unavailable" });
      return;
    }

    state.set({ status: "ready", selection: value });

    for (const resolve of waiting) {
      resolve(value);
    }

    waiting = [];
  }

  function resolve(): Promise<StorefrontSelection | null> {
    if (resolved) {
      return Promise.resolve(selection);
    }

    if (pending !== undefined) {
      return pending;
    }

    const requestGeneration = generation;
    state.set({ status: "loading" });
    pending = deps
      .fetch("/storefront.json", { headers: { Accept: "application/json" } })
      .then(async (response) => {
        if (!response.ok) {
          return null;
        }

        const result = StorefrontResponseSchema.parse(await response.json());

        if (result.storefront === null) {
          return null;
        }

        return result;
      })
      .catch(() => null)
      .then((result) => {
        if (requestGeneration === generation) {
          publish(result);
        }

        return result;
      })
      .finally(() => {
        if (requestGeneration === generation) {
          pending = undefined;
        }
      });

    return pending;
  }

  async function waitForSelection(): Promise<StorefrontSelection> {
    const requestGeneration = generation;
    const current = await resolve();

    if (requestGeneration !== generation) {
      return waitForSelection();
    }

    if (current !== null) {
      return current;
    }

    return new Promise((resolveSelection) => {
      waiting.push(resolveSelection);
    });
  }

  async function chooseStorefront(code: StorefrontCode): Promise<void> {
    const override = StorefrontOverrideCookieSchema.parse(code);
    await deps.writeOverrideCookie(override);
    generation += 1;
    resolved = false;
    pending = undefined;
    selection = null;
    state.set({ status: "loading" });
    await resolve();
  }

  return { state, resolve, waitForSelection, chooseStorefront };
}

async function writeOverrideCookie(value: StorefrontCode): Promise<void> {
  if ("cookieStore" in globalThis) {
    try {
      await globalThis.cookieStore.set({
        name: STOREFRONT_OVERRIDE_COOKIE,
        value,
        path: "/",
        expires: Date.now() + COOKIE_MAX_AGE_SECONDS * 1000,
        sameSite: "lax",
      });

      return;
    } catch {
      writeDocumentCookie(value);
      return;
    }
  }

  writeDocumentCookie(value);
}

function writeDocumentCookie(value: StorefrontCode): void {
  const secure = globalThis.location.protocol === "https:" ? "; Secure" : "";
  // eslint-disable-next-line unicorn/no-document-cookie -- Cookie Store is unavailable in older browsers, so this fallback keeps region selection usable.
  globalThis.document.cookie = `${STOREFRONT_OVERRIDE_COOKIE}=${encodeURIComponent(value)}; Path=/; Max-Age=${COOKIE_MAX_AGE_SECONDS}; SameSite=Lax${secure}`;
}

const client = createStorefrontClient({
  fetch: (input, init) => fetch(input, init),
  writeOverrideCookie,
});

export const storefrontState = client.state;
export const getStorefront = client.resolve;
export const waitForStorefrontSelection = client.waitForSelection;

export async function chooseStorefront(code: StorefrontCode): Promise<void> {
  await client.chooseStorefront(code);
  globalThis.location.reload();
}
