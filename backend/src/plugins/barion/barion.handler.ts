import { LanguageCode, PaymentMethodHandler } from "@vendure/core";
import type { DemandInstrument } from "../../shared/demand";
import type { BarionClient } from "./barion-client";
import {
  BARION_CLIENT,
  BARION_PAYMENT_METHOD_CODE,
  BarionPaymentMetadataSchema,
} from "./barion-shared";

/** The gateway is the demand: no díjbekérő on any Barion branch. */
export const barionDemand: DemandInstrument = { kind: "gateway" };

let client: BarionClient | undefined;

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
    client = injector.get<BarionClient>(BARION_CLIENT);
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
  createRefund: async (_ctx, _input, amount, order, payment) => {
    if (!client) {
      throw new Error("A Barion kliens nem áll rendelkezésre (a handler nem inicializált).");
    }

    await client.refundPayment({
      paymentId: payment.transactionId,
      totalMinorUnits: Math.min(amount, payment.amount),
      currencyCode: order.currencyCode,
    });

    return { state: "Settled" };
  },
});
