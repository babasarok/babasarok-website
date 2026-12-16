/**
 * The customer-order page's shop-API client: the single server-side access
 * seam (docs/adr/0028) plus nothing else — the payment surfaces (Barion
 * intent/status/switch, transfer instructions) ride the existing basket
 * client, which already addresses them by order code and payment-link token.
 * The order-scoped session rides an httpOnly cookie, so every request sends
 * credentials.
 */

import { z } from "zod";
import { createShopRequest, type ShopRequestDeps, type Result } from "@/lib/vendure/shopRequest";
import { CustomerOrderSchema, type CustomerOrder } from "./schemas";

export type OrdersApiDeps = ShopRequestDeps;

export interface OrdersApi {
  /** The order's full view for an authorized caller; null when unauthorized (never an error). */
  customerOrder(orderCode: string): Promise<Result<CustomerOrder | null>>;
  /**
   * Exchanges the emailed link's access token for the order-scoped session
   * cookie and returns the view, so the page renders immediately; null on an
   * invalid token.
   */
  exchangeCustomerOrderToken(
    orderCode: string,
    accessToken: string
  ): Promise<Result<CustomerOrder | null>>;
  /**
   * Emails the order's capability link when email and code match a placed
   * order; always true (the page's generic confirmation never reveals a miss).
   */
  requestCustomerOrderLink(email: string, orderCode: string): Promise<Result<boolean>>;
}

const CUSTOMER_ORDER_VIEW = `
  fragment CustomerOrderView on CustomerOrder {
    code state currencyCode createdAt paymentArrangement outstandingAmount codRemainderAmount
    totals { subTotal shipping totalWithTax depositAmount }
    lines { id productName productSlug quantity unitPriceWithTax linePriceWithTax selections }
    payments { id amount method state createdAt }
    delivery { method trackingUrl address { fullName streetLine1 streetLine2 city postcode country phoneNumber } }
    billing { fullName streetLine1 streetLine2 city postcode country phoneNumber }
    updates { date kind messageCode messageArgs trackingUrl }
    paymentOptions { method amount }
  }
`;

const CustomerOrderResultSchema = z.object({
  customerOrder: CustomerOrderSchema.nullable(),
});

const ExchangeResultSchema = z.object({
  exchangeCustomerOrderToken: CustomerOrderSchema.nullable(),
});

const RequestLinkResultSchema = z.object({
  requestCustomerOrderLink: z.boolean(),
});

export function createOrdersApi(deps: OrdersApiDeps): OrdersApi {
  const request = createShopRequest({ ...deps, credentials: "include" });

  return {
    async customerOrder(orderCode) {
      const result = await request(
        `query CustomerOrder($orderCode: String!) { customerOrder(orderCode: $orderCode) { ...CustomerOrderView } }${CUSTOMER_ORDER_VIEW}`,
        { orderCode },
        CustomerOrderResultSchema
      );

      return result.ok ? { ok: true, value: result.value.customerOrder } : result;
    },
    async exchangeCustomerOrderToken(orderCode, accessToken) {
      const result = await request(
        `mutation ExchangeOrderToken($orderCode: String!, $accessToken: String!) { exchangeCustomerOrderToken(orderCode: $orderCode, accessToken: $accessToken) { ...CustomerOrderView } }${CUSTOMER_ORDER_VIEW}`,
        { orderCode, accessToken },
        ExchangeResultSchema
      );

      return result.ok ? { ok: true, value: result.value.exchangeCustomerOrderToken } : result;
    },
    async requestCustomerOrderLink(email, orderCode) {
      const result = await request(
        `mutation RequestOrderLink($email: String!, $orderCode: String!) { requestCustomerOrderLink(email: $email, orderCode: $orderCode) }`,
        { email, orderCode },
        RequestLinkResultSchema
      );

      return result.ok ? { ok: true, value: result.value.requestCustomerOrderLink } : result;
    },
  };
}
