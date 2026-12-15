import { Injectable } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import {
  EntityHydrator,
  EventBus,
  idsAreEqual,
  Order,
  OrderHistoryEntry,
  OrderModification,
  PaymentMethod,
  RequestContextService,
  totalCoveredByPayments,
  TransactionalConnection,
} from "@vendure/core";
import { HistoryEntryType } from "@vendure/common/lib/generated-types";
import type { RequestContext } from "@vendure/core";
import { env } from "../../env";
import { VENDURE_LANGUAGE_CODES } from "../../language-codes";
import { paymentArrangement } from "../../shared/arrangement";
import { orderLanguage } from "../../shared/messages";
import { bankTransferAllowed } from "../../bank-transfer-handler";
import { BARION_PAYMENT_METHOD_CODE } from "../barion/barion-shared";
import { lineConfigurationText } from "../product/line-configuration";
import { nativeProductNames } from "../product/native-names";
import { orderStorefrontChannel } from "../storefront/order-channel";
import { GlsParcel } from "../gls/gls-parcel.entity";
import { CustomerOrderLinkRequestedEvent } from "./order-link-requested-event";
import {
  canAccessCustomerOrder,
  orderAccessTokenMatches,
  setCustomerOrderSessionCookie,
} from "./order-access";
import { glsTrackingUrl, orderUpdates } from "./order-updates";
import { oneLineSummary, paymentOptionsFor, type PaymentOptionView } from "./order-view";
import type { CustomerOrderView } from "./customer-order-view";

const TransitionDataSchema = z.object({ from: z.string(), to: z.string() });

const NOTE_DATA_SCHEMA = z.object({ note: z.string() });

@Injectable()
export class CustomerOrdersService {
  constructor(
    private readonly connection: TransactionalConnection,
    private readonly eventBus: EventBus,
    private readonly hydrator: EntityHydrator,
    private readonly requestContextService: RequestContextService
  ) {}

  /**
   * The order view, or null — an unknown code, a wrong token, an expired
   * cookie and a revoked token are all the same null, never an error
   * (docs/specs/customer-order-page.md).
   */
  async customerOrder(
    ctx: RequestContext,
    orderCode: string,
    accessToken?: string | null
  ): Promise<CustomerOrderView | null> {
    const order = await this.loadOrder(ctx, orderCode);

    if (order === null) {
      return null;
    }

    if (!canAccessCustomerOrder(env.tokenSecret, ctx, order, accessToken ?? null)) {
      return null;
    }

    return this.buildView(ctx, order);
  }

  /**
   * Validates a recovery link's token, sets the order-scoped session cookie
   * and returns the view so the page renders immediately.
   */
  async exchangeCustomerOrderToken(
    ctx: RequestContext,
    orderCode: string,
    accessToken: string
  ): Promise<CustomerOrderView | null> {
    const order = await this.loadOrder(ctx, orderCode);

    if (order === null) {
      return null;
    }

    if (!orderAccessTokenMatches(order, accessToken)) {
      return null;
    }

    setCustomerOrderSessionCookie(
      ctx.req?.res,
      env.tokenSecret,
      order.code,
      accessToken,
      env.isProduction
    );

    return this.buildView(ctx, order);
  }

  /**
   * The recovery flow: always true, one email at most — the capability link
   * goes out only when the email and the code match one placed order. Each
   * request rotates the token, so only the newest link works.
   */
  async requestOrderLink(ctx: RequestContext, email: string, orderCode: string): Promise<boolean> {
    const order = await this.connection.getRepository(ctx, Order).findOne({
      where: { code: orderCode, active: false },
      relations: { customer: true, lines: true, surcharges: true },
    });

    if (
      order !== null &&
      order.customer != null &&
      email.trim().toLowerCase() === order.customer.emailAddress.toLowerCase()
    ) {
      const token = randomBytes(32).toString("base64url");
      order.customFields.accessToken = token;
      await this.connection.getRepository(ctx, Order).save(order);

      await this.eventBus.publish(
        new CustomerOrderLinkRequestedEvent(
          await orderContext(ctx, this.requestContextService, order),
          String(order.id),
          order.code
        )
      );
    }

    return true;
  }

  private async loadOrder(ctx: RequestContext, orderCode: string): Promise<Order | null> {
    return this.connection.getRepository(ctx, Order).findOne({
      where: { code: orderCode, active: false },
      relations: {
        customer: { user: true },
      },
    });
  }

  private async buildView(ctx: RequestContext, order: Order): Promise<CustomerOrderView> {
    const orderCtx = await orderContext(ctx, this.requestContextService, order);

    await this.hydrator.hydrate(orderCtx, order, {
      relations: [
        "lines.productVariant.product",
        "lines.productVariant",
        "payments.refunds",
        "shippingLines.shippingMethod",
        "customer.user",
        "channels",
      ],
    });

    const arrangement = paymentArrangement(order);
    const outstanding = Math.max(0, order.totalWithTax - totalCoveredByPayments(order));
    const parcels = await this.connection
      .getRepository(orderCtx, GlsParcel)
      .find({ where: { orderId: order.id }, order: { createdAt: "ASC", id: "ASC" } });
    const feed = await this.feedData(orderCtx, order);
    const names = await nativeProductNames(
      this.connection,
      orderCtx,
      order.lines.map((line) => Number(line.productVariant.productId))
    );

    const lineViews = await Promise.all(
      order.lines.map(async (line) => ({
        id: String(line.id),
        productName: names.get(Number(line.productVariant.productId)) ?? line.productVariant.name,
        productSlug: line.productVariant.product.slug,
        quantity: line.quantity,
        unitPriceWithTax: line.unitPriceWithTax,
        linePriceWithTax: line.proratedLinePriceWithTax,
        selections: oneLineSummary(
          await lineConfigurationText(this.connection, orderCtx, line, orderCtx.languageCode)
        ),
      }))
    );

    const trackingParcel = parcels.find((parcel) => parcel.deletedInGlsAt === null) ?? null;
    const shippingLine = order.shippingLines.at(0);

    return {
      code: order.code,
      state: order.state,
      currencyCode: order.currencyCode,
      createdAt: order.createdAt.toISOString(),
      paymentArrangement: arrangement.kind,
      outstandingAmount: outstanding,
      codRemainderAmount: arrangement.kind === "deposit" ? outstanding : null,
      totals: {
        subTotal: order.subTotalWithTax,
        shipping: order.shippingWithTax,
        totalWithTax: order.totalWithTax,
        depositAmount: arrangement.kind === "deposit" ? arrangement.deposit : null,
      },
      lines: lineViews,
      payments: order.payments.map((payment) => ({
        id: String(payment.id),
        amount: payment.amount,
        method: payment.method,
        state: payment.state,
        createdAt: payment.createdAt.toISOString(),
      })),
      delivery:
        shippingLine === undefined
          ? null
          : {
              method: shippingLine.shippingMethod.name,
              trackingUrl:
                trackingParcel === null ? null : glsTrackingUrl(trackingParcel.parcelNumber),
              address: addressView(order.shippingAddress),
            },
      billing: addressView(order.billingAddress),
      updates: orderUpdates(feed, order.currencyCode),
      paymentOptions: await this.paymentOptions(orderCtx, order, arrangement, outstanding),
    };
  }

  private async paymentOptions(
    ctx: RequestContext,
    order: Order,
    arrangement: ReturnType<typeof paymentArrangement>,
    outstanding: number
  ): Promise<PaymentOptionView[]> {
    return paymentOptionsFor({
      state: order.state,
      arrangement,
      outstanding,
      barionOffered:
        env.barion.mode !== "disabled" &&
        (await this.methodOffered(ctx, order, BARION_PAYMENT_METHOD_CODE)),
      bankTransferOffered: await bankTransferAllowed(this.connection, ctx, order),
    });
  }

  private async methodOffered(ctx: RequestContext, order: Order, code: string): Promise<boolean> {
    const method = await this.connection.getRepository(ctx, PaymentMethod).findOne({
      where: { code, enabled: true },
      relations: { channels: true },
    });

    const orderChannel = orderStorefrontChannel(order.channels);

    return (
      method !== null &&
      orderChannel !== undefined &&
      method.channels.some((assigned) => idsAreEqual(assigned.id, orderChannel.id))
    );
  }

  /** The feed's raw rows: transitions, public notes, payments, modifications, parcels. */
  private async feedData(
    ctx: RequestContext,
    order: Order
  ): Promise<{
    transitions: { createdAt: Date; from: string; to: string }[];
    publicNotes: { createdAt: Date; note: string }[];
    payments: {
      createdAt: Date;
      method: string;
      amount: number;
      state: string;
      refunds: { createdAt: Date; total: number; state: string }[];
    }[];
    modifications: { createdAt: Date; priceChange: number }[];
    parcels: { createdAt: Date; parcelNumber: string; arrivalNotifiedAt: Date | null }[];
  }> {
    const history = await this.connection.getRepository(ctx, OrderHistoryEntry).find({
      where: { order: { id: order.id } },
      order: { createdAt: "ASC", id: "ASC" },
    });
    const modifications = await this.connection.getRepository(ctx, OrderModification).find({
      where: { order: { id: order.id } },
      order: { createdAt: "ASC", id: "ASC" },
    });
    const parcels = await this.connection
      .getRepository(ctx, GlsParcel)
      .find({ where: { orderId: order.id }, order: { createdAt: "ASC", id: "ASC" } });

    const transitions: { createdAt: Date; from: string; to: string }[] = [];
    const publicNotes: { createdAt: Date; note: string }[] = [];

    for (const entry of history) {
      if (entry.type === HistoryEntryType.ORDER_STATE_TRANSITION) {
        const transition = TransitionDataSchema.safeParse(entry.data);

        if (transition.success) {
          transitions.push({
            createdAt: entry.createdAt,
            from: transition.data.from,
            to: transition.data.to,
          });
        }
      }

      if (entry.type === HistoryEntryType.ORDER_NOTE && entry.isPublic) {
        const note = NOTE_DATA_SCHEMA.safeParse(entry.data);

        if (note.success) {
          publicNotes.push({ createdAt: entry.createdAt, note: note.data.note });
        }
      }
    }

    return {
      transitions,
      publicNotes,
      payments: order.payments.map((payment) => ({
        createdAt: payment.createdAt,
        method: payment.method,
        amount: payment.amount,
        state: payment.state,
        refunds: payment.refunds.map((refund) => ({
          createdAt: refund.createdAt,
          total: refund.total,
          state: refund.state,
        })),
      })),
      modifications: modifications.map((modification) => ({
        createdAt: modification.createdAt,
        priceChange: modification.priceChange,
      })),
      parcels: parcels.map((parcel) => ({
        createdAt: parcel.createdAt,
        parcelNumber: parcel.parcelNumber,
        arrivalNotifiedAt: parcel.arrivalNotifiedAt,
      })),
    };
  }
}

async function orderContext(
  ctx: RequestContext,
  requestContextService: RequestContextService,
  order: Order
): Promise<RequestContext> {
  return requestContextService.create({
    apiType: ctx.apiType,
    channelOrToken: ctx.channel,
    languageCode: VENDURE_LANGUAGE_CODES[orderLanguage(order)],
  });
}

function addressView(address: Order["shippingAddress"]): {
  fullName: string;
  streetLine1: string;
  streetLine2: string | null;
  city: string;
  postcode: string;
  country: string;
  phoneNumber: string | null;
} | null {
  const fullName = firstNonEmpty(address.fullName, address.company);
  const streetLine1 = address.streetLine1?.trim() ?? "";
  const city = address.city?.trim() ?? "";
  const postcode = address.postalCode?.trim() ?? "";

  if (fullName === "" && streetLine1 === "" && city === "" && postcode === "") {
    return null;
  }

  return {
    fullName,
    streetLine1,
    streetLine2: address.streetLine2?.trim() || null,
    city,
    postcode,
    country: address.countryCode?.trim() ?? "",
    phoneNumber: address.phoneNumber?.trim() || null,
  };
}

function firstNonEmpty(...values: (string | null | undefined)[]): string {
  for (const value of values) {
    if (value !== null && value !== undefined && value.trim() !== "") {
      return value;
    }
  }

  return "";
}
