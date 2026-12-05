import {
  Channel,
  CurrencyCode,
  LanguageCode,
  Order,
  Payment,
  PaymentMethod,
  RequestContext,
} from "@vendure/core";
import { describe, expect, it } from "vitest";
import {
  bankTransferCapability,
  bankTransferChecker,
  bankTransferHandler,
} from "./bank-transfer-handler";

const ctx = new RequestContext({
  apiType: "shop",
  isAuthorized: false,
  authorizedAsOwnerOnly: false,
  channel: new Channel(),
  languageCode: LanguageCode.hu,
});

const order = new Order({ subTotalWithTax: 15_000 });
const method = new PaymentMethod();

describe("bankTransferHandler", () => {
  it("settles the payment for the quoted amount", async () => {
    expect(order.totalWithTax).toBe(15_000);

    await expect(
      bankTransferHandler.createPayment(ctx, order, order.totalWithTax, [], {}, method)
    ).resolves.toEqual({ amount: 15_000, state: "Settled", method: "bank-transfer", metadata: {} });
  });

  it("settles an already-created payment on demand", async () => {
    await expect(
      bankTransferHandler.settlePayment(ctx, order, new Payment(), [], method)
    ).resolves.toEqual({ success: true });
  });
});

describe("bankTransferChecker", () => {
  it("is eligible for a HUF order — the transfer pipeline settles forints", async () => {
    const huf = new Order({ currencyCode: CurrencyCode.HUF });

    await expect(bankTransferChecker.check(ctx, huf, [], method)).resolves.toBe(true);
  });

  it("is ineligible for a EUR order, whatever the channel's assignment", async () => {
    const eur = new Order({ currencyCode: CurrencyCode.EUR });

    await expect(bankTransferChecker.check(ctx, eur, [], method)).resolves.toBe(false);
  });

  it("offers no capability beyond the transfer pipeline's currencies", () => {
    expect(bankTransferCapability(CurrencyCode.HUF)).toBe(true);
    expect(bankTransferCapability(CurrencyCode.EUR)).toBe(false);
    expect(bankTransferCapability(CurrencyCode.CZK)).toBe(false);
  });
});
