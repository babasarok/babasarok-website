import { LanguageCode, ShippingCalculator } from "@vendure/core";
import { orderVatMode, vatPercentFor } from "./vat-mode";

export const VAT_MODE_SHIPPING_CALCULATOR_CODE = "vat-mode-shipping-calculator";

/**
 * A flat, VAT-inclusive shipping rate whose VAT follows the order's VAT mode
 * (none under AAM, 27% under standard) — the rate is never an argument the
 * owner has to keep in sync with the mode.
 */
export const vatModeShippingCalculator = new ShippingCalculator({
  code: VAT_MODE_SHIPPING_CALCULATOR_CODE,
  description: [
    { languageCode: LanguageCode.hu, value: "Átalánydíj (az ÁFA a rendelés ÁFA-módját követi)" },
    { languageCode: LanguageCode.en, value: "Flat rate (VAT follows the order's VAT mode)" },
  ],
  args: {
    rate: {
      type: "int",
      defaultValue: 0,
      ui: { component: "currency-form-input" },
      label: [
        { languageCode: LanguageCode.hu, value: "Szállítási díj (bruttó)" },
        { languageCode: LanguageCode.en, value: "Shipping price (gross)" },
      ],
    },
  },
  calculate: (ctx, order, args) => ({
    price: args.rate,
    priceIncludesTax: true,
    taxRate: vatPercentFor(orderVatMode(order, ctx.channel)),
  }),
});
