import {
  EntityHydrator,
  GlobalSettingsService,
  type Injector,
  LanguageCode,
  Order,
  OrderStateTransitionEvent,
  type RequestContext,
  RequestContextService,
  TransactionalConnection,
} from "@vendure/core";
import {
  EmailEventListener,
  type EmailEventHandler,
  type EventWithAsyncData,
} from "@vendure/email-plugin";
import { env } from "../../env";
import { messages } from "../../shared/messages";
import { brandFromHost, getBrandIdentity, type BrandIdentity } from "../../shared/brand";
import { orderEmailFromFor, type OrderEmailSettings } from "./email-settings";
import { loadNativeLineContent } from "./native-line-content";
import {
  depositView,
  emailPaymentPath,
  orderEmailView,
  type EmailPaymentPath,
  type OrderEmailView,
} from "./order-email-view";
import { paymentLinkToken, paymentLinkUrl } from "../barion/payment-link";
import { orderPageBase, orderPageEmailUrl } from "../customer-orders/order-page-link";
import { loadEmailTransferInstructions } from "../bank-transfer/load-transfer-instructions";
import { transferEmailView, type TransferEmailView } from "../bank-transfer/transfer-email-view";

// Global email settings (the dashboard's global settings screen) — the
// sender follows the order's origin domain, not its channel; the env values
// stand in while the dashboard fields are unset.
export async function orderEmailSettings(
  injector: Injector,
  ctx: RequestContext,
  originDomain: string | null
): Promise<OrderEmailSettings> {
  const settings = await injector.get(GlobalSettingsService).getSettings(ctx);

  return {
    orderEmailFrom: orderEmailFromFor(
      originDomain,
      settings.customFields.orderEmailFroms ?? [],
      env.allowedDomains,
      env.orderEmailFrom
    ),
    ownerEmail: settings.customFields.shopOwnerEmail ?? env.shopOwnerEmail,
    maintainerEmail: settings.customFields.maintainerEmail?.trim() || env.maintainerEmail,
    brand: getBrandIdentity(brandFromHost(originDomain)),
  };
}

export async function orderOriginDomain(
  connection: TransactionalConnection,
  ctx: RequestContext,
  orderId: string | number
): Promise<string | null> {
  const order = await connection.getRepository(ctx, Order).findOne({ where: { id: orderId } });

  if (order === null) {
    throw new Error(`No order ${orderId} for the email settings`);
  }

  return order.customFields.originDomain ?? null;
}

// Deep link to the order itself; ADMIN_URL is per-stack (previews get
// their own host provisioned at first deploy), so one env var serves
// every stack correctly.
function adminOrderUrl(order: Order): string {
  return `${env.adminUrl.replace(/\/$/, "")}/orders/${order.id}`;
}

/** Deep link to a variant's dashboard page, for the owner notification's ready-made lines. */
function adminVariantUrl(variantId: string): string {
  return `${env.adminUrl.replace(/\/$/, "")}/product-variants/${variantId}`;
}

async function contextIn(
  injector: Injector,
  ctx: RequestContext,
  languageCode: LanguageCode
): Promise<RequestContext> {
  if (ctx.languageCode === languageCode) {
    return ctx;
  }

  return injector.get(RequestContextService).create({
    apiType: ctx.apiType,
    channelOrToken: ctx.channel,
    languageCode,
  });
}

interface NativeOrderEmail {
  /** The language the email's content is written in. */
  languageCode: (event: OrderStateTransitionEvent) => LanguageCode;
  subject: (orderCode: string, languageCode: LanguageCode) => string;
}

/**
 * Each email loads its own copy of the order: translating the event's shared
 * order into one email's language would leak into the other email.
 */
function onNativeOrderPlaced(
  name: string,
  email: NativeOrderEmail
): EmailEventHandler<
  string,
  EventWithAsyncData<
    OrderStateTransitionEvent,
    {
      order: Order;
      subject: string;
      orderEmailFrom: string;
      ownerEmail: string;
      maintainerEmail: string | null;
      brand: BrandIdentity;
      view: OrderEmailView;
      deposit: string | undefined;
      paymentPath: EmailPaymentPath;
      orderLink: string;
      paymentLink: string | undefined;
      transfer: TransferEmailView | undefined;
    }
  >
> {
  return new EmailEventListener(name)
    .on(OrderStateTransitionEvent)
    .filter((event) => event.toState === "ArrangingPayment" && event.fromState === "AddingItems")
    .loadData(async ({ event, injector }) => {
      const languageCode = email.languageCode(event);
      const ctx = await contextIn(injector, event.ctx, languageCode);
      const connection = injector.get(TransactionalConnection);
      const order = await connection
        .getRepository(ctx, Order)
        .findOneOrFail({ where: { id: event.order.id } });

      await injector.get(EntityHydrator).hydrate(ctx, order, {
        relations: [
          "lines",
          "lines.productVariant",
          "lines.productVariant.product",
          "customer",
          "shippingLines",
          "shippingLines.shippingMethod",
          "payments",
          "payments.refunds",
          "promotions",
          // The email job serializes the order, and its taxSummary getter needs these.
          "surcharges",
        ],
      });

      const money = { currencyCode: order.currencyCode };
      const paymentPath = emailPaymentPath(order.customFields.paymentChoice);
      const instructions =
        paymentPath === "bank-transfer"
          ? await loadEmailTransferInstructions(connection, ctx, order)
          : null;
      const view = orderEmailView(
        order,
        await loadNativeLineContent(connection, ctx, order),
        money,
        languageCode,
        adminVariantUrl
      );

      return {
        order,
        subject: email.subject(order.code, languageCode),
        view,
        deposit: depositView(order, money, languageCode),
        paymentPath,
        paymentLink:
          paymentPath === "barion"
            ? paymentLinkUrl(
                orderPageBase(order.customFields.originDomain, env.barion.redirectBase),
                order.code,
                paymentLinkToken(env.tokenSecret, order.code),
                languageCode
              )
            : undefined,
        orderLink: orderPageEmailUrl(
          order.customFields.originDomain,
          order.code,
          order.customFields.accessToken,
          languageCode,
          env.barion.redirectBase
        ),
        transfer:
          instructions === null ? undefined : transferEmailView(instructions, money, languageCode),
        ...(await orderEmailSettings(injector, ctx, order.customFields.originDomain ?? null)),
      };
    })
    .setTemplateVars((event) => ({
      order: event.data.order,
      fromAddress: event.data.orderEmailFrom,
      brand: event.data.brand,
      adminOrderUrl: adminOrderUrl(event.data.order),
      subject: event.data.subject,
      deposit: event.data.deposit,
      paidByBarion: event.data.paymentPath === "barion",
      paidByTransfer: event.data.paymentPath === "bank-transfer",
      paymentLink: event.data.paymentLink,
      orderLink: event.data.orderLink,
      transfer: event.data.transfer,
      ...event.data.view,
    }));
}

export const nativeOrderConfirmationHandler = onNativeOrderPlaced("order-confirmation", {
  languageCode: (event) => event.ctx.languageCode,
  subject: (orderCode, languageCode) => messages(languageCode).orderConfirmationSubject(orderCode),
})
  .setRecipient((event) => event.order.customer?.emailAddress ?? "")
  .setFrom("{{ fromAddress }}")
  .setSubject("{{ subject }}");

/** The owner reads every order in Hungarian, whatever language the buyer used. */
export const nativeOrderNotificationHandler = onNativeOrderPlaced("order-notification", {
  languageCode: () => LanguageCode.hu,
  subject: (orderCode, languageCode) => messages(languageCode).orderNotificationSubject(orderCode),
})
  .setRecipient((event) => event.data.ownerEmail)
  .setFrom("{{ fromAddress }}")
  .setSubject("{{ subject }}");
