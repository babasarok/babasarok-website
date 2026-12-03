import { LanguageCode, PaymentMethodEligibilityChecker, PaymentMethodHandler } from "@vendure/core";
import type { DemandInstrument } from "./shared/demand";

export const bankTransferHandler = new PaymentMethodHandler({
  code: "bank-transfer",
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
  code: "bank-transfer-ineligible",
  description: [
    {
      languageCode: LanguageCode.hu,
      value:
        "A vevő a fizetés lépésben választhatja az átutalást, ezért minden rendelésre jogosult",
    },
  ],
  args: {},
  check: () => true,
});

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
