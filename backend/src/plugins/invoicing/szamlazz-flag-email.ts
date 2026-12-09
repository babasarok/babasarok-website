import { TransactionalConnection } from "@vendure/core";
import { EmailEventListener } from "@vendure/email-plugin";
import { env } from "../../env";
import { messages } from "../../shared/messages";
import { maintainerCc } from "../email/email-settings";
import { orderEmailSettings, orderOriginDomain } from "../email/order-emails";
import { SzamlazzFlagEvent } from "./szamlazz-flag-event";

/**
 * The owner's Számlázz.hu attention email (the GLS problem email's pattern):
 * something only the owner can settle (SzamlazzFlagEvent).
 */
export const szamlazzFlagHandler = new EmailEventListener("szamlazz-flag")
  .on(SzamlazzFlagEvent)
  .loadData(async ({ event, injector }) => {
    const connection = injector.get(TransactionalConnection);

    return {
      subject: messages(event.ctx.languageCode).szamlazzFlagSubject(event.orderCode),
      adminOrderUrl: `${env.adminUrl.replace(/\/$/, "")}/orders/${event.orderId}`,
      ...(await orderEmailSettings(
        injector,
        event.ctx,
        await orderOriginDomain(connection, event.ctx, event.orderId)
      )),
    };
  })
  .setRecipient((event) => event.data.ownerEmail)
  .setOptionalAddressFields((event) => maintainerCc(event.data))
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
