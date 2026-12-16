import { Order, TransactionalConnection, totalCoveredByPayments } from "@vendure/core";
import { EmailEventListener } from "@vendure/email-plugin";
import { bankTransferAllowed } from "../../bank-transfer-handler";
import { paymentArrangement } from "../../shared/arrangement";
import { messages, orderLanguage } from "../../shared/messages";
import { orderPageEmailUrl } from "../customer-orders/order-page-link";
import {
  CustomerAdditionalPaymentRequiredEvent,
  CustomerCodRemainderUpdatedEvent,
} from "../customer-orders/order-update-events";
import { env } from "../../env";
import { formatMoney } from "./order-email-view";
import { orderEmailSettings } from "./order-emails";

/**
 * The buyer owes an online payment after an owner-driven raise left the
 * order in `ArrangingAdditionalPayment` (the relay publishes the event only
 * for that case — the GLS delivery's machine hop emails nothing). The
 * deficit, the methods the page offers and the order link, in the order's
 * language.
 */
export const additionalPaymentRequiredHandler = new EmailEventListener(
  "additional-payment-required"
)
  .on(CustomerAdditionalPaymentRequiredEvent)
  .loadData(async ({ event, injector }) => {
    const connection = injector.get(TransactionalConnection);
    const order = await connection.getRepository(event.ctx, Order).findOneOrFail({
      where: { id: event.orderId },
      relations: {
        customer: true,
        payments: { refunds: true },
        shippingLines: { shippingMethod: true },
        channels: true,
      },
    });

    const languageCode = event.ctx.languageCode;
    const deficit = Math.max(0, order.totalWithTax - totalCoveredByPayments(order));

    return {
      orderCode: order.code,
      buyerEmail: order.customer?.emailAddress ?? "",
      subject: messages(orderLanguage(order)).additionalPaymentSubject(order.code),
      deficit: formatMoney(deficit, { currencyCode: order.currencyCode }, languageCode),
      bankTransfer: await bankTransferAllowed(connection, event.ctx, order),
      barion: env.barion.mode !== "disabled",
      orderLink: orderPageEmailUrl(
        order.customFields.originDomain,
        order.code,
        order.customFields.accessToken,
        languageCode,
        env.barion.redirectBase
      ),
      ...(await orderEmailSettings(injector, event.ctx, order.customFields.originDomain ?? null)),
    };
  })
  .setRecipient((event) => event.data.buyerEmail)
  .setFrom("{{ fromAddress }}")
  .setSubject("{{ subject }}")
  .setTemplateVars((event) => ({
    orderCode: event.data.orderCode,
    deficit: event.data.deficit,
    bankTransfer: event.data.bankTransfer,
    barion: event.data.barion,
    orderLink: event.data.orderLink,
    subject: event.data.subject,
    fromAddress: event.data.orderEmailFrom,
    brand: event.data.brand,
  }));

/**
 * The COD order returned to `DepositPaid` from a stay that raised the total
 * without paying it: the courier now collects more. The updated remainder
 * and the order link, in the order's language.
 */
export const codRemainderUpdatedHandler = new EmailEventListener("cod-remainder-updated")
  .on(CustomerCodRemainderUpdatedEvent)
  .loadData(async ({ event, injector }) => {
    const connection = injector.get(TransactionalConnection);
    const order = await connection.getRepository(event.ctx, Order).findOneOrFail({
      where: { id: event.orderId },
      relations: {
        customer: true,
        payments: { refunds: true },
        shippingLines: { shippingMethod: true },
        channels: true,
      },
    });

    const languageCode = event.ctx.languageCode;
    const arrangement = paymentArrangement(order);
    const covered = Math.max(
      totalCoveredByPayments(order),
      arrangement.kind === "deposit" ? arrangement.deposit : 0
    );
    const remainder = Math.max(0, order.totalWithTax - covered);

    return {
      orderCode: order.code,
      buyerEmail: order.customer?.emailAddress ?? "",
      subject: messages(orderLanguage(order)).codRemainderSubject(order.code),
      remainder: formatMoney(remainder, { currencyCode: order.currencyCode }, languageCode),
      orderLink: orderPageEmailUrl(
        order.customFields.originDomain,
        order.code,
        order.customFields.accessToken,
        languageCode,
        env.barion.redirectBase
      ),
      ...(await orderEmailSettings(injector, event.ctx, order.customFields.originDomain ?? null)),
    };
  })
  .setRecipient((event) => event.data.buyerEmail)
  .setFrom("{{ fromAddress }}")
  .setSubject("{{ subject }}")
  .setTemplateVars((event) => ({
    orderCode: event.data.orderCode,
    remainder: event.data.remainder,
    orderLink: event.data.orderLink,
    subject: event.data.subject,
    fromAddress: event.data.orderEmailFrom,
    brand: event.data.brand,
  }));
