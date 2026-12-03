import { TransactionalConnection } from "@vendure/core";
import { EmailEventListener } from "@vendure/email-plugin";
import { env } from "../../env";
import { messages } from "../../shared/messages";
import { loadChannelEmails } from "../email/order-emails";
import { SzamlazzFlagEvent } from "./szamlazz-flag-event";

/**
 * The owner's payment-attention email (the GLS problem email's pattern): the
 * receiver or the sweep flagged something only the owner can settle.
 */
export const szamlazzFlagHandler = new EmailEventListener("szamlazz-flag")
  .on(SzamlazzFlagEvent)
  .loadData(async ({ event, injector }) => ({
    subject: messages(event.ctx.languageCode).szamlazzFlagSubject(event.orderCode),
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
