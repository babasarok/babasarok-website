/**
 * The Barion flow helpers the suites share: the placed order's shop-API
 * operations (intent, status poll, callback POST) and the admin lookups that
 * read the recorded payments back.
 */
import { z } from "zod";
import { run, apiBaseUrl, type IntegrationServer } from "./harness";
import { szalag } from "./lines";
import {
  addLine,
  chooseShipping,
  newShopper,
  setAddress,
  setCustomer,
  setOrderNotes,
  transitionTo,
  type Order,
  type Shopper,
} from "./shop";

export const INTENT_QUERY = `mutation($orderCode: String!) { createBarionPaymentIntent(orderCode: $orderCode) { paymentId gatewayUrl } }`;

export const STATUS_QUERY = `query($code: String!) { barionPaymentStatus(orderCode: $code) { paymentId status currencyCode } }`;

const IntentSchema = z.object({
  createBarionPaymentIntent: z.object({ paymentId: z.string(), gatewayUrl: z.string() }),
});

const StatusSchema = z.object({
  barionPaymentStatus: z.object({
    paymentId: z.string().nullable(),
    status: z.string(),
    currencyCode: z.string().nullable(),
  }),
});

export const AdminOrderSchema = z.object({
  orders: z.object({
    items: z.array(
      z.object({
        id: z.string(),
        code: z.string(),
        state: z.string(),
        payments: z.array(
          z.object({
            method: z.string(),
            amount: z.number(),
            state: z.string(),
            transactionId: z.string().nullable(),
            metadata: z.record(z.string(), z.unknown()),
          })
        ),
      })
    ),
  }),
});

export type OrderPayments = z.output<typeof AdminOrderSchema>["orders"]["items"][number];

const ADMIN_ORDER_QUERY = `query($code: String!) {
  orders(options: { filter: { code: { eq: $code } } }) {
    items { id code state payments { method amount state transactionId metadata } }
  }
}`;

export async function paymentsOf(server: IntegrationServer, code: string): Promise<OrderPayments> {
  const data = await run(server.supersetAdmin, ADMIN_ORDER_QUERY, { code }, AdminOrderSchema);
  const order = data.orders.items.at(0);

  if (!order) {
    throw new Error(`No order with code ${code}.`);
  }

  return order;
}

/** Polls until the predicate holds, or throws (the callback job runs in-process). */
export async function waitFor(
  server: IntegrationServer,
  code: string,
  predicate: (current: OrderPayments) => Promise<boolean>
): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (await predicate(await paymentsOf(server, code))) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error(`The Barion callback job did not settle order ${code} in time.`);
}

export async function statusFor(
  shopper: Shopper,
  code: string
): Promise<{ paymentId: string | null; status: string }> {
  const data = await run(shopper.client, STATUS_QUERY, { code }, StatusSchema);

  return data.barionPaymentStatus;
}

export async function postCallback(paymentId: string): Promise<Response> {
  return fetch(
    `${apiBaseUrl()}/payments/barion/callback?paymentId=${encodeURIComponent(paymentId)}`,
    {
      method: "POST",
    }
  );
}

export async function placedOrder(server: IntegrationServer): Promise<{
  shopper: Shopper;
  order: Order;
}> {
  const shopper = newShopper(server);

  return placedOrderWith(shopper, "gls-elore-utalas");
}

/** The deferred variant's order: 6 000 Ft deposit now, the remainder at handover. */
export async function placedCodOrder(server: IntegrationServer): Promise<{
  shopper: Shopper;
  order: Order;
}> {
  const shopper = newShopper(server);

  return placedOrderWith(shopper, "gls-utanvet");
}

async function placedOrderWith(
  shopper: Shopper,
  shippingCode: string
): Promise<{ shopper: Shopper; order: Order }> {
  await addLine(shopper, szalag(150));
  await setCustomer(shopper);
  await setAddress(shopper);
  await chooseShipping(shopper, shippingCode);
  await setOrderNotes(shopper, { message: "", termsAccepted: true });

  const result = await transitionTo(shopper, "ArrangingPayment");

  if (!("order" in result)) {
    throw new Error(JSON.stringify(result.refusal));
  }

  return { shopper, order: result.order };
}

export async function startIntent(
  shopper: Shopper,
  orderCode: string
): Promise<{ paymentId: string; gatewayUrl: string }> {
  const data = await run(shopper.client, INTENT_QUERY, { orderCode }, IntentSchema);

  return data.createBarionPaymentIntent;
}
