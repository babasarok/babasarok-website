import {
  EntityHydrator,
  LanguageCode,
  Order,
  TransactionalConnection,
} from "@vendure/core";
import { EmailEventListener } from "@vendure/email-plugin";
import { env } from "../../env";
import { messages } from "../../shared/messages";
import { orderEmailSettings, orderOriginDomain } from "../email/order-emails";
import { formatMoney } from "../email/order-email-view";
import { PostaOrderPlacedEvent } from "./posta-order-event";

/**
 * The owner learns a Magyar Posta order needs her decision, in Hungarian
 * whatever language the buyer used: the email names the two exits — offer
 * the buyer the GLS switch (the order modification's shipping-method
 * change, while the order is still unpaid) or cancel the order.
 */
export const postaOrderNotificationHandler = new EmailEventListener("posta-order-notification")
  .on(PostaOrderPlacedEvent)
  .loadData(async ({ event, injector }) => {
    const connection = injector.get(TransactionalConnection);
    const order = await connection
      .getRepository(event.ctx, Order)
      .findOneOrFail({ where: { id: event.orderId } });

    await injector.get(EntityHydrator).hydrate(event.ctx, order, {
      relations: ["customer", "shippingLines", "shippingLines.shippingMethod"],
    });

    const buyer = order.customer;
    const method = order.shippingLines.at(0)?.shippingMethod;
    const money = { currencyCode: order.currencyCode };

    return {
      orderCode: order.code,
      subject: messages(LanguageCode.hu).postaOrderSubject(order.code),
      buyerName: buyer ? `${buyer.lastName} ${buyer.firstName}` : "",
      buyerEmail: buyer?.emailAddress ?? "",
      methodName: method?.name ?? "",
      shippingPrice: formatMoney(order.shippingWithTax, money, LanguageCode.hu),
      orderTotal: formatMoney(order.totalWithTax, money, LanguageCode.hu),
      adminOrderUrl: `${env.adminUrl.replace(/\/$/, "")}/orders/${order.id}`,
      ...(await orderEmailSettings(
        injector,
        event.ctx,
        await orderOriginDomain(connection, event.ctx, event.orderId)
      )),
    };
  })
  .setRecipient((event) => event.data.ownerEmail)
  .setFrom("{{ fromAddress }}")
  .setSubject("{{ subject }}")
  .setTemplateVars((event) => ({
    orderCode: event.data.orderCode,
    buyerName: event.data.buyerName,
    buyerEmail: event.data.buyerEmail,
    methodName: event.data.methodName,
    shippingPrice: event.data.shippingPrice,
    orderTotal: event.data.orderTotal,
    adminOrderUrl: event.data.adminOrderUrl,
    subject: event.data.subject,
    fromAddress: event.data.orderEmailFrom,
    brand: event.data.brand,
  }));
