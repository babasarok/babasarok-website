import { ConfigService, Order, TransactionalConnection } from "@vendure/core";
import { EmailEventListener } from "@vendure/email-plugin";
import { messages } from "../../shared/messages";
import { loadChannelEmails } from "../email/order-emails";
import { loadTransferInstructions } from "./load-transfer-instructions";
import { OrderSwitchedToTransferEvent } from "./order-switched-to-transfer-event";
import { transferEmailView } from "./transfer-email-view";

/**
 * The transfer details after a switch to bank transfer. The switch only
 * publishes the event when there are details to send.
 */
export const transferDetailsHandler = new EmailEventListener("transfer-details")
  .on(OrderSwitchedToTransferEvent)
  .loadData(async ({ event, injector }) => {
    const connection = injector.get(TransactionalConnection);
    const order = await connection.getRepository(event.ctx, Order).findOneOrFail({
      where: { id: event.orderId },
      relations: { customer: true, payments: true, shippingLines: { shippingMethod: true } },
    });
    const instructions = await loadTransferInstructions(connection, event.ctx, order, new Date());

    if (instructions === null) {
      throw new Error(`A(z) ${order.code} rendeléshez nincs elküldhető utalási adat.`);
    }

    const precision = injector.get(ConfigService).entityOptions.moneyStrategy.precision ?? 2;
    const languageCode = event.ctx.languageCode;

    return {
      orderCode: order.code,
      buyerEmail: order.customer?.emailAddress ?? "",
      subject: messages(languageCode).transferDetailsSubject(order.code),
      transfer: transferEmailView(
        instructions,
        { currencyCode: order.currencyCode, precision },
        languageCode
      ),
      ...(await loadChannelEmails(connection, event.ctx)),
    };
  })
  .setRecipient((event) => event.data.buyerEmail)
  .setFrom("{{ fromAddress }}")
  .setSubject("{{ subject }}")
  .setTemplateVars((event) => ({
    orderCode: event.data.orderCode,
    transfer: event.data.transfer,
    subject: event.data.subject,
    fromAddress: event.data.orderEmailFrom,
  }));
