import { TransactionalConnection } from "@vendure/core";
import { EmailEventListener } from "@vendure/email-plugin";
import { env } from "../../env";
import { messages } from "../../shared/messages";
import { orderEmailSettings, orderOriginDomain } from "../email/order-emails";
import { BarionAlertEvent } from "./barion-alert-event";

/** The owner's Barion money email (the Számlázz.hu flag email's pattern). */
export const barionAlertHandler = new EmailEventListener("barion-alert")
  .on(BarionAlertEvent)
  .loadData(async ({ event, injector }) => {
    const connection = injector.get(TransactionalConnection);

    return {
      subject: messages(event.ctx.languageCode).barionAlertSubject(event.orderCode),
      adminOrderUrl: `${env.adminUrl.replace(/\/$/, "")}/orders/${event.orderId}`,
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
    orderCode: event.orderCode,
    detail: event.detail,
    subject: event.data.subject,
    fromAddress: event.data.orderEmailFrom,
    adminOrderUrl: event.data.adminOrderUrl,
    brand: event.data.brand,
  }));
