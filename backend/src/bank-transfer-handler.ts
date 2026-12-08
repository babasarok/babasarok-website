import {
  CurrencyCode,
  idsAreEqual,
  LanguageCode,
  PaymentMethod,
  PaymentMethodEligibilityChecker,
  PaymentMethodHandler,
  type Order,
  type RequestContext,
  type TransactionalConnection,
} from "@vendure/core";
import type { DemandInstrument } from "./shared/demand";
import { orderStorefrontChannel } from "./plugins/storefront/order-channel";

export const BANK_TRANSFER_PAYMENT_METHOD_CODE = "bank-transfer";

export const BANK_TRANSFER_CHECKER_CODE = "bank-transfer-ineligible";

/**
 * What the transfer pipeline can settle — capability, not storefront policy
 * (ADR 0022 decision 10). The Számlázz.hu pipeline and its IPN receiver read
 * whole forints, so until they read cents, only HUF orders can settle by
 * transfer. The eligibility checker marks the method ineligible elsewhere
 * and the placement/switch guards reuse it; the channel assignment (the
 * owner's dashboard decision) decides who is offered it at all.
 */
export function bankTransferCapability(currencyCode: CurrencyCode): boolean {
  return currencyCode === CurrencyCode.HUF;
}

export const BANK_TRANSFER_UNAVAILABLE_MESSAGE =
  "Bank transfer settles HUF orders only — the EUR storefront pays by Barion.";

export const bankTransferHandler = new PaymentMethodHandler({
  code: BANK_TRANSFER_PAYMENT_METHOD_CODE,
  description: [
    {
      languageCode: LanguageCode.hu,
      value:
        "Banki átutalás rögzítése a dashboardon — a vevő a fizetés lépésben választhatja; az online fizetési lehetőség a Barion",
    },
  ],
  args: {},
  createPayment: (_ctx, _order, amount) => ({ amount, state: "Settled" }),
  settlePayment: () => ({ success: true }),
});

export const bankTransferChecker = new PaymentMethodEligibilityChecker({
  code: BANK_TRANSFER_CHECKER_CODE,
  description: [
    {
      languageCode: LanguageCode.hu,
      value:
        "Az átutalás a Számlázz.hu-folyamat miatt egyelőre csak forint rendelést tud rendezni — másvalutás rendelésre nem jogosult, függetlenül a csatorna-hozzárendeléstől",
    },
  ],
  args: {},
  check: (_ctx, order) => bankTransferCapability(order.currencyCode),
});

/**
 * Whether the buyer may pay the order by bank transfer: the order's
 * storefront channel must have the method assigned (the owner's dashboard decision) and
 * the order's currency must be one the transfer pipeline can settle. The
 * emailed payment link's holder can act from another storefront's session,
 * so the order's channels are the source, never the request's.
 */
export async function bankTransferAllowed(
  connection: TransactionalConnection,
  ctx: RequestContext,
  order: Pick<Order, "currencyCode" | "channels">
): Promise<boolean> {
  if (!bankTransferCapability(order.currencyCode)) {
    return false;
  }

  // Enabled only, matching the menu path (payment-method.service's
  // eligibility quoting): a disabled method is neither offered nor accepted.
  const method = await connection.getRepository(ctx, PaymentMethod).findOne({
    where: { code: BANK_TRANSFER_PAYMENT_METHOD_CODE, enabled: true },
    relations: { channels: true },
  });

  const orderChannel = orderStorefrontChannel(order.channels);

  return (
    method !== null &&
    orderChannel !== undefined &&
    method.channels.some((assigned) => idsAreEqual(assigned.id, orderChannel.id))
  );
}

/**
 * The option's demand instrument (ADR 0021 §6): bank transfer cannot demand
 * the money itself — the díjbekérő is the demand, emailed via Számlázz.hu.
 */
export const BANK_TRANSFER_DEADLINE_DAYS = 8;

export const bankTransferDemand: DemandInstrument = {
  kind: "dijbekero",
  fizmod: "Átutalás",
  deadlineDays: BANK_TRANSFER_DEADLINE_DAYS,
};
