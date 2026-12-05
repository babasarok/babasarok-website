import { describe, expect, it } from "vitest";
import { createTokenStore } from "./storage";

function storageMock(): Storage & { values: Map<string, string> } {
  const values = new Map<string, string>();

  return {
    values,
    get length() {
      return values.size;
    },
    clear: () => {
      values.clear();
    },
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => {
      values.delete(key);
    },
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

describe("storefront basket sessions", () => {
  it("stores and clears a separate session token for each storefront", () => {
    const storage = storageMock();
    const tokens = createTokenStore(() => storage);

    tokens.set("hu", "hu-session");
    tokens.set("eur", "eur-session");

    expect(tokens.get("hu")).toBe("hu-session");
    expect(tokens.get("eur")).toBe("eur-session");
    tokens.clear("hu");
    expect(tokens.get("hu")).toBeNull();
    expect(tokens.get("eur")).toBe("eur-session");
  });
});
