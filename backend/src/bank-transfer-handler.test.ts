import {
  Channel,
  CurrencyCode,
  LanguageCode,
  Order,
  PaymentMethod,
  RequestContext,
} from "@vendure/core";
import { describe, expect, it } from "vitest";
import { bankTransferChecker } from "./bank-transfer-handler";

const ctx = new RequestContext({
  apiType: "shop",
  isAuthorized: false,
  authorizedAsOwnerOnly: false,
  channel: new Channel(),
  languageCode: LanguageCode.hu,
});

const method = new PaymentMethod();

describe("bankTransferChecker", () => {
  it("is eligible for a HUF order — the transfer pipeline settles forints", async () => {
    const huf = new Order({ currencyCode: CurrencyCode.HUF });

    await expect(bankTransferChecker.check(ctx, huf, [], method)).resolves.toBe(true);
  });

  it("is ineligible for a EUR order, whatever the channel's assignment", async () => {
    const eur = new Order({ currencyCode: CurrencyCode.EUR });

    await expect(bankTransferChecker.check(ctx, eur, [], method)).resolves.toBe(false);
  });
});
