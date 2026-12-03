import { TransactionalConnection } from "@vendure/core";
import { EmailEventListener } from "@vendure/email-plugin";
import { env } from "../../env";
import { messages } from "../../shared/messages";
import { loadChannelEmails } from "../email/order-emails";
import { BarionAlertEvent } from "./barion-alert-event";

/** The owner's Barion money email (the Számlázz.hu flag email's pattern). */
export const barionAlertHandler = new EmailEventListener("barion-alert")
  .on(BarionAlertEvent)
  .loadData(async ({ event, injector }) => ({
    subject: messages(event.ctx.languageCode).barionAlertSubject(event.orderCode),
    adminOrderUrl: `${env.adminUrl.replace(/\/$/, "")}/orders/${event.orderId}`,
    ...(await loadChannelEmails(injector.get(TransactionalConnection), event.ctx)),
  }))
  .setRecipient((event) => event.data.ownerEmail)
  .setFrom("{{ fromAddress }}")
  .setSubject("{{ subject }}")
  .setTemplateVars((event) => ({
    orderCode: event.orderCode,
    detail: event.detail,
    subject: event.data.subject,
    fromAddress: event.data.orderEmailFrom,
    adminOrderUrl: event.data.adminOrderUrl,
  }));
