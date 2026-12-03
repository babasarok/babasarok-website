import {
  LanguageCode,
  ShippingCalculator,
  TaxCategoryService,
  TaxRateService,
  TransactionalConnection,
} from "@vendure/core";
import { orderVatMode, vatPercentFor } from "./vat-mode";
import { standardVatRateForChannelDefaultZone } from "./standard-vat-rate";

export const VAT_MODE_SHIPPING_CALCULATOR_CODE = "vat-mode-shipping-calculator";

let taxRateServices:
  | {
      connection: TransactionalConnection;
      taxCategoryService: TaxCategoryService;
      taxRateService: TaxRateService;
    }
  | undefined;

/**
 * A flat, VAT-inclusive shipping rate whose VAT follows the order's VAT mode.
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
  init(injector) {
    taxRateServices = {
      connection: injector.get(TransactionalConnection),
      taxCategoryService: injector.get(TaxCategoryService),
      taxRateService: injector.get(TaxRateService),
    };
  },
  calculate: async (ctx, order, args) => {
    const mode = orderVatMode(order, ctx.channel);

    if (mode === "aam") {
      return {
        price: args.rate,
        priceIncludesTax: true,
        taxRate: vatPercentFor(mode, 0),
      };
    }

    if (taxRateServices === undefined) {
      throw new Error("VAT mode shipping calculator was not initialized");
    }

    const standardRate = await standardVatRateForChannelDefaultZone(
      ctx,
      taxRateServices.connection,
      taxRateServices.taxCategoryService,
      taxRateServices.taxRateService
    );

    return {
      price: args.rate,
      priceIncludesTax: true,
      taxRate: vatPercentFor(mode, standardRate),
    };
  },
});
