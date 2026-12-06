import { Order, TransactionalConnection } from "@vendure/core";
import { EmailEventListener } from "@vendure/email-plugin";
import { messages } from "../../shared/messages";
import { orderEmailSettings } from "../email/order-emails";
import { loadTransferInstructions } from "./load-transfer-instructions";
import { awaitTransferInstructions } from "./await-transfer-instructions";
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
    const now = new Date();
    const instructions = await awaitTransferInstructions(() =>
      loadTransferInstructions(connection, event.ctx, order, now)
    );

    if (instructions === null) {
      throw new Error(`A(z) ${order.code} rendeléshez nincs elküldhető utalási adat.`);
    }

    const languageCode = event.ctx.languageCode;

    return {
      orderCode: order.code,
      buyerEmail: order.customer?.emailAddress ?? "",
      subject: messages(languageCode).transferDetailsSubject(order.code),
      transfer: transferEmailView(instructions, { currencyCode: order.currencyCode }, languageCode),
      ...(await orderEmailSettings(injector, event.ctx, order.customFields.originDomain ?? null)),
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
    brand: event.data.brand,
  }));
