import { LanguageCode, PaymentMethod } from "@vendure/core";
import type { PaymentMethodService, RequestContext, TransactionalConnection } from "@vendure/core";
import {
  BANK_TRANSFER_CHECKER_CODE,
  BANK_TRANSFER_PAYMENT_METHOD_CODE,
} from "../../bank-transfer-handler";
import { withSetupSeedLock } from "./seed-lock";

/**
 * The bank-transfer `PaymentMethod`, create-if-missing and never
 * overwritten (the delivery-seed pattern; the owner edits it in the
 * dashboard afterwards). Which storefront offers bank transfer is the
 * channel's assignment of this row (ADR 0022 decision 10), so it must
 * exist; Barion's row seeds itself (plugins/barion) and the EUR seed
 * assigns it there.
 */
export async function seedBankTransferPaymentMethod(
  connection: TransactionalConnection,
  paymentMethodService: PaymentMethodService,
  ctx: RequestContext
): Promise<void> {
  await withSetupSeedLock(connection, async () => {
    const existing = await connection
      .getRepository(ctx, PaymentMethod)
      .findOne({ where: { code: BANK_TRANSFER_PAYMENT_METHOD_CODE }, withDeleted: true });

    if (existing !== null) {
      return;
    }

    await paymentMethodService.create(ctx, {
      code: BANK_TRANSFER_PAYMENT_METHOD_CODE,
      enabled: true,
      handler: { code: BANK_TRANSFER_PAYMENT_METHOD_CODE, arguments: [] },
      checker: { code: BANK_TRANSFER_CHECKER_CODE, arguments: [] },
      translations: [
        {
          languageCode: LanguageCode.hu,
          name: "Átutalás",
          description:
            "A vevő átutalással egyenlíti ki a rendelést; a díjbekérőt a Számlázz.hu küldi ki, a beérkezést az IPN rögzíti.",
        },
      ],
    });
  });
}
