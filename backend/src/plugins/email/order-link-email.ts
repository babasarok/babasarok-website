import { Order, TransactionalConnection } from "@vendure/core";
import { EmailEventListener } from "@vendure/email-plugin";
import { env } from "../../env";
import { messages, orderLanguage } from "../../shared/messages";
import { orderPageLinkUrl } from "../customer-orders/order-page-link";
import { CustomerOrderLinkRequestedEvent } from "../customer-orders/order-link-requested-event";
import { orderEmailSettings } from "./order-emails";

/**
 * The recovery flow's capability link (docs/specs/customer-order-page.md):
 * the event only fires when the email and the code matched, and it carries
 * the order's language — the loader picks the template variant by it.
 */
export const orderLinkHandler = new EmailEventListener("order-link")
  .on(CustomerOrderLinkRequestedEvent)
  .loadData(async ({ event, injector }) => {
    const connection = injector.get(TransactionalConnection);
    const order = await connection.getRepository(event.ctx, Order).findOne({
      where: { id: event.orderId },
      relations: { customer: true },
    });

    if (order === null) {
      throw new Error(`No order ${event.orderId} for the order link email`);
    }

    const token = order.customFields.accessToken;

    if (token === null) {
      throw new Error(`A(z) ${order.code} rendelésnek nincs hivatkozási tokenje az e-mailhez.`);
    }

    const languageCode = orderLanguage(order);

    return {
      orderCode: order.code,
      buyerEmail: order.customer?.emailAddress ?? "",
      subject: messages(languageCode).orderLinkSubject(order.code),
      orderLink: orderPageLinkUrl(
        order.customFields.originDomain,
        order.code,
        token,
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
    orderLink: event.data.orderLink,
    subject: event.data.subject,
    fromAddress: event.data.orderEmailFrom,
    brand: event.data.brand,
  }));
