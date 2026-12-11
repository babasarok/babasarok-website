import { LanguageCode, Order, TransactionalConnection } from "@vendure/core";
import { EmailEventListener } from "@vendure/email-plugin";
import { env } from "../../env";
import { messages, orderLanguage } from "../../shared/messages";
import { loadNativeLineContent } from "../email/native-line-content";
import { maintainerCc } from "../email/email-settings";
import { orderEmailSettings, orderOriginDomain } from "../email/order-emails";
import { emailProducts } from "../email/order-email-view";
import { GlsParcelArrivedEvent } from "./gls-arrived-event";
import { GlsParcelProblemEvent } from "./gls-parcel-problem-event";
import { GlsPollFailureEvent } from "./gls-poll-failure-event";
import type { PickupPointSnapshot } from "./gls-pickup-point";
import { GlsParcelShippedEvent } from "./gls-shipped-event";

/** The GLS parcel's public tracking page (verified 2026-11-21; GLS serves it in English only). */
function glsTrackingUrl(parcelNumber: string): string {
  return `https://gls-group.eu/HU/en/parcel-tracking?match=${parcelNumber}`;
}

/**
 * The pickup point the templates name: the address one string (name,
 * street with the house number, city) and whether it is a parcellocker
 * (the templates' 0–24 hint).
 */
export interface PickupPointEmailView {
  address: string;
  isLocker: boolean;
}

function pickupPointView(point: PickupPointSnapshot | null): PickupPointEmailView | null {
  if (!point) {
    return null;
  }

  const houseNumber = point.houseNumber === null ? "" : ` ${point.houseNumber}`;

  return {
    address: `${point.name}, ${point.street}${houseNumber}, ${point.city}`,
    isLocker: point.type === "parcel-locker",
  };
}

function orderPickupPointView(order: Order): PickupPointEmailView | null {
  if (order.shippingLines.at(0)?.shippingMethod.customFields.requiresPickupPoint !== true) {
    return null;
  }

  return pickupPointView(order.customFields.pickupPoint);
}

/**
 * The buyer learns the parcel is on its way, in the order's own language:
 * the relayed event's context carries it, so the loader picks the template
 * variant and the subject reads the order's recorded language.
 */
export const glsShippedHandler = new EmailEventListener("gls-shipped")
  .on(GlsParcelShippedEvent)
  .loadData(async ({ event, injector }) => {
    const connection = injector.get(TransactionalConnection);
    const order = await connection.getRepository(event.ctx, Order).findOne({
      where: { id: event.orderId },
      relations: {
        customer: true,
        lines: { productVariant: { product: true } },
        shippingLines: { shippingMethod: true },
      },
    });

    if (!order) {
      throw new Error(`No order ${event.orderId} for GLS parcel ${event.parcelNumber}`);
    }

    return {
      orderCode: order.code,
      buyerEmail: order.customer?.emailAddress ?? "",
      subject: messages(orderLanguage(order)).glsShippedSubject(order.code),
      parcelNumber: event.parcelNumber,
      products: emailProducts(order, await loadNativeLineContent(connection, event.ctx, order)),
      pickupPoint: orderPickupPointView(order),
      ...(await orderEmailSettings(injector, event.ctx, order.customFields.originDomain ?? null)),
    };
  })
  .setRecipient((event) => event.data.buyerEmail)
  .setFrom("{{ fromAddress }}")
  .setSubject("{{ subject }}")
  .setTemplateVars((event) => ({
    orderCode: event.data.orderCode,
    parcelNumber: event.data.parcelNumber,
    trackingUrl: glsTrackingUrl(event.data.parcelNumber),
    products: event.data.products,
    pickupPoint: event.data.pickupPoint,
    subject: event.data.subject,
    fromAddress: event.data.orderEmailFrom,
    brand: event.data.brand,
  }));

/**
 * The buyer learns the parcel waits at their pickup point, in the order's
 * own language: the poll published the event with a context rebuilt at
 * that language, so the loader picks the template variant and the subject
 * reads the order's recorded language.
 */
export const glsArrivedHandler = new EmailEventListener("gls-arrived")
  .on(GlsParcelArrivedEvent)
  .loadData(async ({ event, injector }) => {
    const connection = injector.get(TransactionalConnection);
    const order = await connection.getRepository(event.ctx, Order).findOne({
      where: { id: event.orderId },
      relations: { customer: true, shippingLines: { shippingMethod: true } },
    });

    if (!order) {
      throw new Error(`No order ${event.orderId} for GLS parcel ${event.parcelNumber}`);
    }

    return {
      orderCode: order.code,
      buyerEmail: order.customer?.emailAddress ?? "",
      subject: messages(orderLanguage(order)).glsArrivedSubject(order.code),
      parcelNumber: event.parcelNumber,
      pickupPoint: orderPickupPointView(order),
      ...(await orderEmailSettings(injector, event.ctx, order.customFields.originDomain ?? null)),
    };
  })
  .setRecipient((event) => event.data.buyerEmail)
  .setFrom("{{ fromAddress }}")
  .setSubject("{{ subject }}")
  .setTemplateVars((event) => ({
    orderCode: event.data.orderCode,
    parcelNumber: event.data.parcelNumber,
    pickupPoint: event.data.pickupPoint,
    subject: event.data.subject,
    fromAddress: event.data.orderEmailFrom,
    brand: event.data.brand,
  }));

export const glsProblemHandler = new EmailEventListener("gls-parcel-problem")
  .on(GlsParcelProblemEvent)
  .loadData(async ({ event, injector }) => {
    const connection = injector.get(TransactionalConnection);

    return {
      subject: messages(LanguageCode.hu).glsProblemSubject(event.orderCode),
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
    parcelNumber: event.parcelNumber,
    statusCode: event.statusCode,
    statusDescription: event.statusDescription,
    subject: event.data.subject,
    fromAddress: event.data.orderEmailFrom,
    adminOrderUrl: event.data.adminOrderUrl,
    brand: event.data.brand,
  }));

export const glsPollFailureHandler = new EmailEventListener("gls-poll-failure")
  .on(GlsPollFailureEvent)
  .loadData(async ({ event, injector }) => {
    const connection = injector.get(TransactionalConnection);
    const adminBase = env.adminUrl.replace(/\/$/, "");
    const originDomain = event.order
      ? await orderOriginDomain(connection, event.ctx, event.order.id)
      : null;

    return {
      subject: messages(LanguageCode.hu).glsPollFailureSubject(event.order?.code),
      adminUrl: event.order ? `${adminBase}/orders/${event.order.id}` : `${adminBase}/orders`,
      ...(await orderEmailSettings(injector, event.ctx, originDomain)),
    };
  })
  .setRecipient((event) => event.data.ownerEmail)
  .setOptionalAddressFields((event) => maintainerCc(event.data))
  .setFrom("{{ fromAddress }}")
  .setSubject("{{ subject }}")
  .setTemplateVars((event) => ({
    orderCode: event.order?.code ?? "",
    parcelNumber: event.order?.parcelNumber ?? "",
    detail: event.detail,
    subject: event.data.subject,
    fromAddress: event.data.orderEmailFrom,
    adminUrl: event.data.adminUrl,
    brand: event.data.brand,
  }));
