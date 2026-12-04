import { LanguageCode, PaymentMethodHandler } from "@vendure/core";
import type { DemandInstrument } from "../../shared/demand";
import { BarionService } from "./barion.service";
import { BARION_PAYMENT_METHOD_CODE, BarionPaymentMetadataSchema } from "./barion-shared";

/** The gateway is the demand: no díjbekérő on any Barion branch. */
export const barionDemand: DemandInstrument = { kind: "gateway" };

let barionService: BarionService | undefined;

/**
 * Records the settled Barion payment on the order. Only the callback path may
 * create it: the shop API never drives this handler — the buyer pays on the
 * gateway, the callback re-queries the state, and this records the money.
 */
export const barionHandler = new PaymentMethodHandler({
  code: BARION_PAYMENT_METHOD_CODE,
  description: [
    {
      languageCode: LanguageCode.hu,
      value:
        "Barion bankkártyás fizetés: a rendelés teljes összegének előrefizetése a Barion Smart Gatewayen",
    },
  ],
  args: {},
  init(injector) {
    barionService = injector.get(BarionService);
  },
  createPayment: (ctx, _order, _amount, _args, metadata) => {
    if (ctx.apiType !== "admin" && ctx.apiType !== "custom") {
      throw new Error("A Barion fizetést kizárólag a fizetés-visszaigazolás rögzítheti.");
    }

    const parsed = BarionPaymentMetadataSchema.safeParse(metadata);

    if (!parsed.success) {
      throw new Error(`A Barion fizetés metaadatai hiányosak: ${parsed.error.message}`);
    }

    return {
      amount: parsed.data.amount,
      state: "Settled",
      transactionId: parsed.data.barionPaymentId,
      metadata,
    };
  },
  settlePayment: () => ({ success: true }),
  createRefund: async (ctx, _input, amount, _order, payment) => {
    if (!barionService) {
      throw new Error("A Barion szolgáltatás nem áll rendelkezésre (a handler nem inicializált).");
    }

    await barionService.refundPayment(ctx, payment.transactionId, Math.min(amount, payment.amount));

    return { state: "Settled" };
  },
});
