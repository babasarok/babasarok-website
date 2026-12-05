import { expect, test as base } from "@playwright/test";
import { setHuStorefrontOverride } from "./helpers";

export const test = base.extend({
  context: async ({ context, baseURL }, use) => {
    if (baseURL === undefined) {
      throw new Error("the checkout project needs a baseURL to set storefront selection");
    }

    await setHuStorefrontOverride(context, baseURL);
    await use(context);
  },
});

export { expect };
