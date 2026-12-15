import { z } from "zod";
import { decodeRefusal } from "@babasarok/pricing";
import type { Reason } from "./refusalText";
import { isTokenRejection } from "./tokenRejection";
import { barionRefusalKey, BarionIntentSchema, BarionPaymentStatusSchema } from "./barion";
import { SET_LINE_FIELDS, SET_ORDER_FIELDS } from "./setDiscounts";
import {
  GlsDeliveryPointSchema,
  OrderSchema,
  PaymentMethodQuoteSchema,
  ShippingQuoteSchema,
  ProductVariantIdsSchema,
  type GlsDeliveryPoint,
  type Order,
  type PaymentMethodQuote,
  type ShippingQuote,
} from "./schemas";
import type { BarionGateway, BarionIntent, BarionPaymentStatus } from "./barion";
import { TransferInstructionsSchema, type TransferInstructions } from "./transfer";
import type { StorefrontCode, StorefrontSelection } from "@/lib/storefront/policy";

export interface TokenStore {
  get(storefront: StorefrontCode): string | null;
  set(storefront: StorefrontCode, token: string): void;
  clear(storefront: StorefrontCode): void;
}

export interface BasketApiDeps {
  fetch: typeof fetch;
  apiUrl: string;
  /**
   * The shop-API language per request: the fixed catalog language or a
   * browser function reading the page's locale when the API outlives a
   * single page.
   */
  languageCode: string | (() => string);
  getStorefront: () => Promise<StorefrontSelection>;
  tokens: TokenStore;
}

interface Failure {
  reason: Reason;
  detail: string;
  stack?: string | undefined;
  tokenRejected?: boolean;
}

export type Result<T> = { ok: true; value: T } | { ok: false; failure: Failure };

export interface LineInput {
  productVariantId: string;
  quantity: number;
  customFields: { selections: string; lengthCm?: number };
}

export interface CustomerInput {
  emailAddress: string;
  firstName: string;
  lastName: string;
  phoneNumber: string;
}

export interface OrderCustomFieldsInput {
  message?: string;
  termsAccepted?: boolean;
  taxNumber?: string;
  paymentChoice?: "barion" | "bank-transfer";
}

/** The structured delivery/billing address; the house number rides streetLine2. */
export interface AddressInput {
  fullName?: string;
  phoneNumber?: string;
  company?: string;
  streetLine1: string;
  streetLine2?: string;
  postalCode?: string;
  city?: string;
  countryCode: string;
}

export interface BasketApi {
  activeOrder(): Promise<Result<Order | null>>;
  addItem(input: LineInput): Promise<Result<Order>>;
  adjustLine(orderLineId: string, quantity: number): Promise<Result<Order>>;
  removeLine(orderLineId: string): Promise<Result<Order>>;
  /** Applies a discount code to the active order. */
  applyCouponCode(code: string): Promise<Result<Order>>;
  /** Removes an applied discount code from the active order. */
  removeCouponCode(code: string): Promise<Result<Order>>;
  /** The id of the product's one variant, or undefined when it is not orderable. */
  configuratorVariantId(slug: string): Promise<Result<string | undefined>>;
  eligibleShippingMethods(): Promise<Result<ShippingQuote[]>>;
  /** The active order's payment methods and their eligibility (ADR 0022 decision 10). */
  eligiblePaymentMethods(): Promise<Result<PaymentMethodQuote[]>>;
  setCustomer(input: CustomerInput): Promise<Result<Order>>;
  setShippingAddress(input: AddressInput): Promise<Result<Order>>;
  setBillingAddress(input: AddressInput): Promise<Result<Order>>;
  unsetBillingAddress(): Promise<Result<Order>>;
  setShippingMethod(shippingMethodId: string): Promise<Result<Order>>;
  setOrderCustomFields(input: OrderCustomFieldsInput): Promise<Result<Order>>;
  /** Stores the buyer's chosen GLS pickup point on the active order. */
  setOrderPickupPoint(pointId: string): Promise<Result<Order>>;
  /** The GLS pickup points of a delivery country. */
  glsDeliveryPoints(countryCode: string): Promise<Result<GlsDeliveryPoint[]>>;
  transitionToArrangingPayment(): Promise<Result<Order>>;
  /**
   * The gateway redirect for the placed order, addressed by its code; the
   * token is the emailed payment link's (any device).
   */
  startBarionPayment(orderCode: string, token?: string): Promise<Result<BarionGateway>>;
  /**
   * Closes the pending order's Barion track: the buyer pays the placed order
   * by bank transfer instead. Resolves the order's code.
   */
  switchPendingOrderToBankTransfer(orderCode: string, token?: string): Promise<Result<string>>;
  /** The placed order's payment status, without the order being active. */
  barionPaymentStatus(
    orderCode: string,
    token?: string
  ): Promise<Result<BarionPaymentStatus | null>>;
  /**
   * How to pay the placed order by transfer, for the placing session or the
   * emailed link's holder; null once paid, or without the owner's account.
   */
  bankTransferInstructions(
    orderCode: string,
    token?: string
  ): Promise<Result<TransferInstructions | null>>;
  /** The caller's unpaid Barion order: placed, not settled, still theirs to pay. */
  barionPendingOrder(): Promise<Result<Order | null>>;
  /** The pending order's payment methods, for the payment step's menu. */
  barionPendingPaymentMethods(): Promise<Result<PaymentMethodQuote[]>>;
}

const ORDER_FIELDS = `
  id code state currencyCode totalQuantity subTotal subTotalWithTax shippingWithTax totalWithTax
  discounts { description amountWithTax adjustmentSource }
  couponCodes
  promotions { id couponCode }
  ${SET_ORDER_FIELDS}
  customer { firstName lastName emailAddress phoneNumber }
  shippingAddress { fullName company streetLine1 streetLine2 postalCode city countryCode }
  billingAddress { fullName company streetLine1 streetLine2 postalCode city countryCode }
  customFields { message taxNumber pickupPoint { id type name street houseNumber houseNumberInfo city zipCode countryCode } }
  shippingLines {
    priceWithTax discountedPriceWithTax
    discounts { description amountWithTax adjustmentSource }
    shippingMethod { id }
  }
  lines {
    id quantity unitPriceWithTax linePriceWithTax discountedLinePriceWithTax
    discounts { description amountWithTax adjustmentSource }
    customFields { selections lengthCm }
    invalidReason
    ${SET_LINE_FIELDS}
    productVariant {
      id name
      options { name group { name } }
      product { slug name featuredAsset { source focalPoint { x y } } productDefinition productionTimeDays }
    }
  }
`;

// Vendure ErrorCode → i18next key; islands translate via their client i18n.
const ERROR_KEYS: Record<string, string> = {
  EMAIL_ADDRESS_CONFLICT_ERROR: "errorCodes.EMAIL_ADDRESS_CONFLICT_ERROR",
  INSUFFICIENT_STOCK_ERROR: "errorCodes.INSUFFICIENT_STOCK_ERROR",
  COUPON_CODE_INVALID_ERROR: "errorCodes.COUPON_CODE_INVALID_ERROR",
  COUPON_CODE_EXPIRED_ERROR: "errorCodes.COUPON_CODE_EXPIRED_ERROR",
  COUPON_CODE_LIMIT_ERROR: "errorCodes.COUPON_CODE_LIMIT_ERROR",
};

const ERROR_FIELDS = `__typename ... on ErrorResult { errorCode message }`;
const INTERCEPTOR_FIELDS = `... on OrderInterceptorError { interceptorError }`;
const TRANSITION_FIELDS = `... on OrderStateTransitionError { transitionError }`;

function orderResult(extraErrorFields: string): string {
  return `... on Order { __typename ${ORDER_FIELDS} } ${ERROR_FIELDS} ${extraErrorFields}`;
}

const ErrorResultSchema = z.object({
  __typename: z.string(),
  message: z.string().optional(),
  errorCode: z.string().optional(),
  interceptorError: z.string().optional(),
  transitionError: z.string().optional(),
});

const OrderResultSchema = z.union([
  OrderSchema.extend({ __typename: z.literal("Order") }),
  ErrorResultSchema,
]);

/** The pickup point mutation's outcome: the updated order, or why it was refused. */
export const PickupPointRefusalReasonSchema = z.enum([
  "NO_ACTIVE_ORDER",
  "NO_PICKUP_POINT_METHOD",
  "UNKNOWN_DELIVERY_COUNTRY",
  "UNKNOWN_POINT",
]);

export type PickupPointRefusalReason = z.output<typeof PickupPointRefusalReasonSchema>;

const SetPickupPointResultSchema = z.object({
  setOrderPickupPoint: z.object({
    order: OrderSchema.nullable(),
    refusal: z.object({ reason: PickupPointRefusalReasonSchema }).nullable(),
  }),
});

const EnvelopeSchema = z.object({
  data: z.unknown().optional(),
  errors: z
    .array(
      z.object({
        message: z.string(),
        extensions: z.object({ code: z.string().optional() }).optional(),
      })
    )
    .optional(),
});

function asFailure(error: unknown): Failure {
  if (error instanceof Error) {
    return {
      reason: "errors.network",
      detail: `${error.name}: ${error.message}`,
      stack: error.stack,
    };
  }

  return { reason: "errors.network", detail: String(error) };
}

export function createBasketApi(deps: BasketApiDeps): BasketApi {
  function language(): string {
    return typeof deps.languageCode === "function" ? deps.languageCode() : deps.languageCode;
  }

  async function request<Schema extends z.ZodType>(
    query: string,
    variables: Record<string, unknown>,
    schema: Schema
  ): Promise<Result<z.output<Schema>>> {
    let storefront: StorefrontSelection;

    try {
      storefront = await deps.getStorefront();
    } catch (error) {
      return { ok: false, failure: asFailure(error) };
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "Accept-Language": language(),
      "vendure-token": storefront.token,
    };
    const token = deps.tokens.get(storefront.storefront);

    if (token !== null) {
      headers.Authorization = `Bearer ${token}`;
    }

    let response: Response;

    try {
      response = await deps.fetch(
        `${deps.apiUrl}/shop-api?languageCode=${encodeURIComponent(language())}`,
        { method: "POST", headers, body: JSON.stringify({ query, variables }) }
      );
    } catch (error) {
      return { ok: false, failure: asFailure(error) };
    }

    const issued = response.headers.get("vendure-auth-token");

    if (issued !== null) {
      deps.tokens.set(storefront.storefront, issued);
    }

    const status = `HTTP ${response.status.toString()}`;
    let body: unknown;

    try {
      body = await response.json();
    } catch (error) {
      const failure = asFailure(error);

      return {
        ok: false,
        failure: { ...failure, reason: "errors.server", detail: `${status}: ${failure.detail}` },
      };
    }

    const envelope = EnvelopeSchema.safeParse(body);

    if (!envelope.success) {
      return {
        ok: false,
        failure: { reason: "errors.server", detail: `${status}: ${JSON.stringify(body)}` },
      };
    }

    if (envelope.data.errors !== undefined && envelope.data.errors.length > 0) {
      return {
        ok: false,
        failure: {
          reason: "errors.server",
          detail: `${status}: ${envelope.data.errors.map((e) => e.message).join("; ")}`,
          tokenRejected: isTokenRejection(
            response.status,
            envelope.data.errors.flatMap((e) => e.extensions?.code ?? [])
          ),
        },
      };
    }

    const data = schema.safeParse(envelope.data.data);

    if (!data.success) {
      return {
        ok: false,
        failure: { reason: "errors.server", detail: `${status}: ${data.error.message}` },
      };
    }

    return { ok: true, value: data.data };
  }

  /**
   * The two payment-menu sources, aliased to one response shape: the active
   * order's methods (the shop API's own query) and the pending order's (the
   * barion plugin's, for a session without an active order).
   */
  async function paymentQuotesQuery(
    rootField: "eligiblePaymentMethods" | "barionPendingPaymentMethods"
  ): Promise<Result<PaymentMethodQuote[]>> {
    const result = await request(
      `query PaymentQuotes { quotes: ${rootField} { code isEligible } }`,
      {},
      z.object({ quotes: z.array(PaymentMethodQuoteSchema) })
    );

    return result.ok ? { ok: true, value: result.value.quotes } : result;
  }

  async function orderMutation(
    field: string,
    signature: string,
    args: string,
    variables: Record<string, unknown>,
    extraErrorFields = ""
  ): Promise<Result<Order>> {
    const result = await request(
      `mutation M${signature} { ${field}${args} { ${orderResult(extraErrorFields)} } }`,
      variables,
      z.partialRecord(z.string(), OrderResultSchema)
    );

    if (!result.ok) {
      return result;
    }

    const payload = result.value[field];

    if (payload === undefined) {
      return { ok: false, failure: { reason: "errors.server", detail: `missing ${field}` } };
    }

    if ("id" in payload) {
      return { ok: true, value: payload };
    }

    const known =
      "errorCode" in payload && typeof payload.errorCode === "string"
        ? ERROR_KEYS[payload.errorCode]
        : undefined;

    const message =
      known ??
      ("interceptorError" in payload ? payload.interceptorError : undefined) ??
      ("transitionError" in payload ? payload.transitionError : undefined) ??
      ("message" in payload ? payload.message : undefined) ??
      payload.__typename;

    return {
      ok: false,
      failure: {
        reason: decodeRefusal(message) ?? message,
        detail: `${payload.__typename}: ${message}`,
      },
    };
  }

  async function requestBarionIntent(
    orderCode: string,
    token?: string
  ): Promise<Result<BarionIntent>> {
    const result = await request(
      `mutation BarionIntent($orderCode: String!, $token: String) { createBarionPaymentIntent(orderCode: $orderCode, token: $token) { paymentId gatewayUrl } }`,
      { orderCode, token: token ?? null },
      z.object({ createBarionPaymentIntent: BarionIntentSchema })
    );

    if (!result.ok) {
      return {
        ...result,
        failure: {
          ...result.failure,
          reason: barionRefusalKey(result.failure.detail) ?? result.failure.reason,
        },
      };
    }

    return { ok: true, value: result.value.createBarionPaymentIntent };
  }

  return {
    async activeOrder() {
      const result = await request(
        `query ActiveOrder { activeOrder { ${ORDER_FIELDS} } }`,
        {},
        z.object({ activeOrder: OrderSchema.nullable() })
      );

      return result.ok ? { ok: true, value: result.value.activeOrder } : result;
    },
    addItem: (input) =>
      orderMutation(
        "addItemToOrder",
        "($id: ID!, $quantity: Int!, $customFields: OrderLineCustomFieldsInput)",
        "(productVariantId: $id, quantity: $quantity, customFields: $customFields)",
        { id: input.productVariantId, quantity: input.quantity, customFields: input.customFields },
        INTERCEPTOR_FIELDS
      ),
    adjustLine: (orderLineId, quantity) =>
      orderMutation(
        "adjustOrderLine",
        "($id: ID!, $quantity: Int!)",
        "(orderLineId: $id, quantity: $quantity)",
        { id: orderLineId, quantity },
        INTERCEPTOR_FIELDS
      ),
    removeLine: (orderLineId) =>
      orderMutation(
        "removeOrderLine",
        "($id: ID!)",
        "(orderLineId: $id)",
        { id: orderLineId },
        INTERCEPTOR_FIELDS
      ),
    applyCouponCode: (code) =>
      orderMutation("applyCouponCode", "($code: String!)", "(couponCode: $code)", { code }),
    async removeCouponCode(code) {
      const result = await request(
        `mutation RemoveCouponCode($code: String!) { removeCouponCode(couponCode: $code) { ${ORDER_FIELDS} } }`,
        { code },
        z.object({ removeCouponCode: OrderSchema.nullable() })
      );

      if (!result.ok) {
        return result;
      }

      if (result.value.removeCouponCode === null) {
        return {
          ok: false,
          failure: { reason: "errors.server", detail: "missing removeCouponCode" },
        };
      }

      return { ok: true, value: result.value.removeCouponCode };
    },
    async configuratorVariantId(slug) {
      const result = await request(
        `query ProductVariant($slug: String!) { product(slug: $slug) { variants { id } } }`,
        { slug },
        ProductVariantIdsSchema
      );

      if (!result.ok) {
        return result;
      }

      return { ok: true, value: result.value.product?.variants.at(0)?.id };
    },
    async eligibleShippingMethods() {
      const result = await request(
        `query Eligible { eligibleShippingMethods { id name description priceWithTax customFields { requiresAddress requiresPickupPoint deposit estimatedDeliveryDaysMin estimatedDeliveryDaysMax } } }`,
        {},
        z.object({ eligibleShippingMethods: z.array(ShippingQuoteSchema) })
      );

      return result.ok ? { ok: true, value: result.value.eligibleShippingMethods } : result;
    },
    async glsDeliveryPoints(countryCode) {
      const result = await request(
        `query GlsPoints($countryCode: String!) { glsDeliveryPoints(countryCode: $countryCode) { id type name street houseNumber houseNumberInfo city zipCode countryCode cardPaymentAllowed codHandler openingHours { dayOfWeek open breakTime } latitude longitude } }`,
        { countryCode },
        z.object({ glsDeliveryPoints: z.array(GlsDeliveryPointSchema) })
      );

      return result.ok ? { ok: true, value: result.value.glsDeliveryPoints } : result;
    },
    async eligiblePaymentMethods() {
      return paymentQuotesQuery("eligiblePaymentMethods");
    },
    async barionPendingPaymentMethods() {
      return paymentQuotesQuery("barionPendingPaymentMethods");
    },
    setCustomer: (input) =>
      orderMutation("setCustomerForOrder", "($input: CreateCustomerInput!)", "(input: $input)", {
        input,
      }),
    setShippingAddress: (input) =>
      orderMutation("setOrderShippingAddress", "($input: CreateAddressInput!)", "(input: $input)", {
        input,
      }),
    setBillingAddress: (input) =>
      orderMutation("setOrderBillingAddress", "($input: CreateAddressInput!)", "(input: $input)", {
        input,
      }),
    unsetBillingAddress: () => orderMutation("unsetOrderBillingAddress", "", "", {}),
    setShippingMethod: (shippingMethodId) =>
      orderMutation("setOrderShippingMethod", "($id: [ID!]!)", "(shippingMethodId: $id)", {
        id: [shippingMethodId],
      }),
    setOrderCustomFields: (customFields) =>
      orderMutation("setOrderCustomFields", "($input: UpdateOrderInput!)", "(input: $input)", {
        input: { customFields },
      }),
    async setOrderPickupPoint(pointId) {
      const result = await request(
        `mutation SetPickupPoint($pointId: String!) { setOrderPickupPoint(pointId: $pointId) { order { ${ORDER_FIELDS} } refusal { reason } } }`,
        { pointId },
        SetPickupPointResultSchema
      );

      if (!result.ok) {
        return result;
      }

      const { order, refusal } = result.value.setOrderPickupPoint;

      if (order !== null) {
        return { ok: true, value: order };
      }

      return {
        ok: false,
        failure: {
          reason: "errors.changeFailed",
          detail:
            refusal === null
              ? "missing setOrderPickupPoint result"
              : `SetPickupPointRefusal: ${refusal.reason}`,
        },
      };
    },
    transitionToArrangingPayment: () =>
      orderMutation(
        "transitionOrderToState",
        "($state: String!)",
        "(state: $state)",
        { state: "ArrangingPayment" },
        TRANSITION_FIELDS
      ),
    async startBarionPayment(orderCode, token) {
      const intent = await requestBarionIntent(orderCode, token);

      if (!intent.ok) {
        return intent;
      }

      return { ok: true, value: { gatewayUrl: intent.value.gatewayUrl } };
    },
    async switchPendingOrderToBankTransfer(orderCode, token) {
      const result = await request(
        `mutation BarionSwitch($orderCode: String!, $token: String) { switchPendingOrderToBankTransfer(orderCode: $orderCode, token: $token) }`,
        { orderCode, token: token ?? null },
        z.object({ switchPendingOrderToBankTransfer: z.string() })
      );

      if (!result.ok) {
        return {
          ...result,
          failure: {
            ...result.failure,
            reason: barionRefusalKey(result.failure.detail) ?? result.failure.reason,
          },
        };
      }

      return { ok: true, value: result.value.switchPendingOrderToBankTransfer };
    },
    async barionPaymentStatus(orderCode, token) {
      const result = await request(
        `query BarionPaymentStatus($orderCode: String!, $token: String) { barionPaymentStatus(orderCode: $orderCode, token: $token) { paymentId status currencyCode bankTransfer } }`,
        { orderCode, token: token ?? null },
        z.object({ barionPaymentStatus: BarionPaymentStatusSchema.nullable() })
      );

      return result.ok ? { ok: true, value: result.value.barionPaymentStatus } : result;
    },
    async bankTransferInstructions(orderCode, token) {
      const result = await request(
        `query BankTransferInstructions($orderCode: String!, $token: String) { bankTransferInstructions(orderCode: $orderCode, token: $token) { beneficiary accountNumber iban swift amount currencyCode reference deadline } }`,
        { orderCode, token: token ?? null },
        z.object({ bankTransferInstructions: TransferInstructionsSchema.nullable() })
      );

      return result.ok ? { ok: true, value: result.value.bankTransferInstructions } : result;
    },
    async barionPendingOrder() {
      const result = await request(
        `query BarionPendingOrder { barionPendingOrder { ${ORDER_FIELDS} } }`,
        {},
        z.object({ barionPendingOrder: OrderSchema.nullable() })
      );

      return result.ok ? { ok: true, value: result.value.barionPendingOrder } : result;
    },
  };
}
