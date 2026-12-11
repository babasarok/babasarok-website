import { FulfillmentHandler, LanguageCode } from "@vendure/core";

import { POSTA_HANDLER_CODE } from "./posta-codes";

/** The reason shown to the owner as the fulfillment error. */
export const POSTA_REFUSAL =
  "A Magyar Posta-módszer nem hoz létre feladást: a rendelést GLS-sel szállítjuk. " +
  "Nyisd meg a rendelés módosítását, és válaszd a megfelelő GLS-szállítási módot " +
  "(a vevő beleegyezésével), vagy érvénytelenítsd a rendelést.";

export const postaFulfillmentHandler = new FulfillmentHandler({
  code: POSTA_HANDLER_CODE,
  description: [
    { languageCode: LanguageCode.hu, value: "Magyar Posta (nem szállít)" },
    { languageCode: LanguageCode.en, value: "Magyar Posta (no fulfillment)" },
  ],
  args: {},
  createFulfillment: () => {
    throw new Error(POSTA_REFUSAL);
  },
});
