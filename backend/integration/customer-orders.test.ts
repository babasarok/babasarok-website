/**
 * Seam: the customer order page's shop-API contract (docs/specs/
 * customer-order-page.md) — the access seam (cookie, accessToken, the placing
 * session, the registered buyer) against the real backend, the recovery flow's
 * emails, the plain order link in the confirmation email, and the two
 * modification emails' trigger rule (the GLS settle-on-delivery machine hop
 * emails nothing).
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { ChannelService, RequestContextService, TransactionalConnection } from "@vendure/core";
import { OrderModification } from "@vendure/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { SimpleGraphQLClient } from "@vendure/testing";
import { env } from "../dist/env";
import { STOREFRONTS } from "../dist/shared/storefront";
import { FakeGlsClient } from "../dist/plugins/gls/fake-gls-client";
import { GLS_CLIENT, GlsService } from "../dist/plugins/gls/gls.service";
import { ORDER_SESSION_COOKIE_NAME } from "../src/plugins/customer-orders/order-access";
import { seedCatalog } from "./fixtures";
import { placedOrder } from "./barion-flow";
import {
  EMAIL_OUT_DIR,
  apiBaseUrl,
  emailsFor,
  emailText,
  forintText,
  run,
  startServer,
  type EmailFile,
  type IntegrationServer,
} from "./harness";
import {
  recordBankTransfer,
  GLS_SENDER,
  placeOrder,
  recordDeposit,
  setSender,
  fulfill,
  transitionOrder,
  type Placed,
} from "./gls-flow";
import { szalag } from "./lines";
import { newShopper, setChannelBankAccount, OWNER_ACCOUNT } from "./shop";

const EmailFileSchema = z.object({
  subject: z.string(),
  recipient: z.string(),
  cc: z.string().optional(),
  body: z.string(),
});

let server: IntegrationServer;
let gls: FakeGlsClient;

const ORDER_VIEW = `
  query($orderCode: String!, $accessToken: String) {
    customerOrder(orderCode: $orderCode, accessToken: $accessToken) {
      code state currencyCode createdAt paymentArrangement
      outstandingAmount codRemainderAmount
      totals { subTotal shipping totalWithTax depositAmount }
      lines { id productName productSlug quantity unitPriceWithTax linePriceWithTax selections }
      payments { id amount method state createdAt }
      delivery { method trackingUrl address { fullName streetLine1 city postcode country phoneNumber } }
      billing { fullName }
      updates { date kind messageCode messageArgs trackingUrl }
      paymentOptions { method amount }
    }
  }
`;

const EXCHANGE_MUTATION = `
  mutation($orderCode: String!, $accessToken: String!) {
    exchangeCustomerOrderToken(orderCode: $orderCode, accessToken: $accessToken) {
      code state
    }
  }
`;

const LINK_MUTATION = `
  mutation($email: String!, $orderCode: String!) {
    requestCustomerOrderLink(email: $email, orderCode: $orderCode)
  }
`;

const ViewSchema = z.object({
  customerOrder: z
    .object({
      code: z.string(),
      state: z.string(),
      currencyCode: z.string(),
      createdAt: z.string(),
      paymentArrangement: z.string().nullable(),
      outstandingAmount: z.number(),
      codRemainderAmount: z.number().nullable(),
      totals: z.object({
        subTotal: z.number(),
        shipping: z.number(),
        totalWithTax: z.number(),
        depositAmount: z.number().nullable(),
      }),
      lines: z.array(
        z.object({
          id: z.string(),
          productName: z.string(),
          productSlug: z.string().nullable(),
          quantity: z.number(),
          unitPriceWithTax: z.number(),
          linePriceWithTax: z.number(),
          selections: z.string().nullable(),
        })
      ),
      payments: z.array(
        z.object({
          id: z.string(),
          amount: z.number(),
          method: z.string(),
          state: z.string(),
          createdAt: z.string(),
        })
      ),
      delivery: z
        .object({
          method: z.string(),
          trackingUrl: z.string().nullable(),
          address: z
            .object({
              fullName: z.string(),
              streetLine1: z.string(),
              city: z.string(),
              postcode: z.string(),
              country: z.string(),
              phoneNumber: z.string().nullable(),
            })
            .nullable(),
        })
        .nullable(),
      billing: z.object({ fullName: z.string() }).nullable(),
      updates: z.array(
        z.object({
          date: z.string(),
          kind: z.string(),
          messageCode: z.string(),
          messageArgs: z.string().nullable(),
          trackingUrl: z.string().nullable(),
        })
      ),
      paymentOptions: z.array(z.object({ method: z.string(), amount: z.number() })),
    })
    .nullable(),
});

const LinkSchema = z.object({ requestCustomerOrderLink: z.boolean() });

const ExchangeSchema = z.object({
  exchangeCustomerOrderToken: z.object({ code: z.string(), state: z.string() }).nullable(),
});

/** The order's stored access token, read straight from the internal column. */
async function storedAccessToken(code: string): Promise<string | null> {
  const { Pool } = await import("pg");
  const pool = new Pool({ connectionString: env.databaseUrl, max: 1 });

  try {
    const result = await pool.query<{ token: string | null }>(
      `SELECT "customFieldsAccesstoken" AS token FROM "order" WHERE code = $1`,
      [code]
    );

    return result.rows.at(0)?.token ?? null;
  } finally {
    await pool.end();
  }
}

function shopApiUrl(): string {
  return `${apiBaseUrl()}/shop-api`;
}

/**
 * Sends a document through the client's own headers (channel token, CSRF
 * preflight) and captures the order-scoped session cookie the response sets.
 */
async function rawExchange(
  client: SimpleGraphQLClient,
  orderCode: string,
  accessToken: string
): Promise<{
  setCookie: string | null;
  cookie: string | null;
  data: z.output<typeof ExchangeSchema>;
}> {
  const response = await client.fetch(shopApiUrl(), {
    method: "POST",
    body: JSON.stringify({
      query: EXCHANGE_MUTATION,
      variables: { orderCode, accessToken },
    }),
  });

  if (!response.ok) {
    throw new Error(`The exchange HTTP request failed with ${String(response.status)}`);
  }

  const parsed = z.object({ data: ExchangeSchema }).parse(await response.json());
  const sessionCookie = response.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith(`${ORDER_SESSION_COOKIE_NAME}=`));

  return {
    setCookie: sessionCookie ?? null,
    cookie: sessionCookie?.split(";").at(0) ?? null,
    data: parsed.data,
  };
}

/**
 * Logs into the admin API with a raw request and returns the session cookies
 * the login sets, so a test can replay a browser that holds a dashboard login
 * beside its shop session (both APIs share the host, so the browser sends
 * every cookie to both).
 */
async function dashboardLoginCookies(): Promise<string[]> {
  const response = await fetch(`${apiBaseUrl()}/admin-api`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Apollo-Require-Preflight": "true" },
    body: JSON.stringify({
      query:
        "mutation($username: String!, $password: String!) { login(username: $username, password: $password) { __typename } }",
      variables: { username: env.superadmin.email, password: env.superadmin.password },
    }),
  });

  if (!response.ok) {
    throw new Error(`The dashboard login HTTP request failed with ${String(response.status)}`);
  }

  const parsed = z
    .object({ data: z.object({ login: z.object({ __typename: z.string() }) }) })
    .parse(await response.json());

  if (parsed.data.login.__typename !== "CurrentUser") {
    throw new Error("The dashboard login was refused.");
  }

  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";").at(0) ?? "")
    .filter((cookie) => cookie !== "");
}

async function allEmailsFor(code: string): Promise<EmailFile[]> {
  const files = (await readdir(EMAIL_OUT_DIR).catch(() => [])).filter((file) =>
    file.includes(code.toLowerCase())
  );

  return Promise.all(
    files.map(async (file) =>
      EmailFileSchema.parse(JSON.parse(await readFile(path.join(EMAIL_OUT_DIR, file), "utf8")))
    )
  );
}

/** Polls until the predicate finds its email, or throws. */
async function waitForEmail(
  code: string,
  predicate: (email: EmailFile) => boolean,
  description: string
): Promise<EmailFile> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const match = (await allEmailsFor(code)).find(predicate);

    if (match !== undefined) {
      return match;
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error(`No ${description} email arrived for ${code}.`);
}

/** Requests a recovery link for the order and reads the token out of the email. */
async function recoveryToken(orderCode: string): Promise<string> {
  await run(
    newShopper(server).client,
    LINK_MUTATION,
    { email: "vevo@example.com", orderCode },
    LinkSchema
  );

  const email = await waitForEmail(
    orderCode,
    (candidate) => candidate.subject.startsWith("A rendelésed megnyitható"),
    "the capability link"
  );
  const match = email.body.match(String.raw`/orders/${orderCode}\?t=([^\s"'<>]+)`);

  if (match === null) {
    throw new Error(`The capability link for ${orderCode} carries no token.`);
  }

  return match[1] ?? "";
}

async function pollGls(): Promise<void> {
  const channel = await server.app.get(ChannelService).getDefaultChannel();
  const ctx = await server.app
    .get(RequestContextService)
    .create({ apiType: "admin", channelOrToken: channel });

  await server.app.get(GlsService).pollStatuses(ctx);
}

/** An unsettled raise modification, as an owner-driven raise leaves behind. */
async function insertRaise(order: Placed, priceChange: number): Promise<void> {
  const connection = server.app.get(TransactionalConnection);

  await connection.rawConnection.getRepository(OrderModification).save(
    new OrderModification({
      order: { id: order.id },
      priceChange,
      note: "",
    })
  );
}

beforeAll(async () => {
  server = await startServer();
  await seedCatalog(server);
  await setSender(server, GLS_SENDER);
  await setChannelBankAccount(server, OWNER_ACCOUNT);

  const client: unknown = server.app.get(GLS_CLIENT);

  if (!(client instanceof FakeGlsClient)) {
    throw new TypeError("expected FakeGlsClient in integration suite");
  }

  gls = client;
});

afterAll(async () => {
  await setChannelBankAccount(server, null);
  await server.stop();
});

describe("the order view's access seam", () => {
  it("serves the placing session and refuses a stranger", async () => {
    const { shopper, order } = await placedOrder(server);

    const view = await run(
      shopper.client,
      ORDER_VIEW,
      { orderCode: order.code, accessToken: null },
      ViewSchema
    );

    expect(view.customerOrder).toMatchObject({
      code: order.code,
      state: "ArrangingPayment",
      currencyCode: "HUF",
      paymentArrangement: "full",
      outstandingAmount: order.totalWithTax,
      codRemainderAmount: null,
    });
    expect(view.customerOrder?.totals).toEqual({
      subTotal: order.subTotalWithTax,
      shipping: order.shippingWithTax,
      totalWithTax: order.totalWithTax,
      depositAmount: null,
    });
    expect(view.customerOrder?.paymentOptions).toEqual([
      { method: "barion", amount: order.totalWithTax },
      { method: "bank-transfer", amount: order.totalWithTax },
    ]);
    expect(view.customerOrder?.delivery?.address).toMatchObject({
      streetLine1: "Fő u.",
      city: "Telkibánya",
      postcode: "3894",
      country: "HU",
    });
    expect(view.customerOrder?.updates.map((update) => update.messageCode)).toEqual([
      "state.AddingItems",
      "state.ArrangingPayment",
    ]);

    const stranger = await run(
      newShopper(server).client,
      ORDER_VIEW,
      { orderCode: order.code, accessToken: null },
      ViewSchema
    );

    expect(stranger.customerOrder).toBeNull();

    const unknown = await run(
      shopper.client,
      ORDER_VIEW,
      { orderCode: "NOSUCHORDER", accessToken: null },
      ViewSchema
    );

    expect(unknown.customerOrder).toBeNull();
  });

  it("keeps the placing session's view working beside a dashboard login", async () => {
    const dashboardCookies = await dashboardLoginCookies();

    // The prod incident (order 4BXYQRNLGBW4XFHG): the dashboard's login
    // cookie shared the shop's `session` name on the same host, so the order
    // page's credentials-included view call arrived with the admin session,
    // which Vendure discards cross-API — the bearer never got read and the
    // view refused its own placing session.
    expect(dashboardCookies.some((cookie) => cookie.startsWith("session="))).toBe(false);

    const { shopper, order } = await placedOrder(server);
    // The client captures the shop session's bearer token from the responses.
    const token = shopper.client.getAuthToken();

    const shadowed = await fetch(shopApiUrl(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Apollo-Require-Preflight": "true",
        Authorization: `Bearer ${token}`,
        "vendure-token": STOREFRONTS.hu.channel.token,
        Cookie: dashboardCookies.join("; "),
      },
      body: JSON.stringify({
        query: ORDER_VIEW,
        variables: { orderCode: order.code, accessToken: null },
      }),
    });

    expect(shadowed.ok).toBe(true);

    const view = z.object({ data: ViewSchema }).parse(await shadowed.json());

    expect(view.data.customerOrder?.code).toBe(order.code);
  });

  it("shows the line's configuration summary in the order's language", async () => {
    const { shopper, order } = await placedOrder(server);

    const view = await run(
      shopper.client,
      ORDER_VIEW,
      { orderCode: order.code, accessToken: null },
      ViewSchema
    );

    expect(view.customerOrder?.lines).toHaveLength(1);
    expect(view.customerOrder?.lines[0]).toMatchObject({
      productName: "Szalag",
      quantity: 1,
      selections: "Hossz: 150 cm",
    });
  });

  it("answers a wrong token with null and the token itself with the view", async () => {
    const { order } = await placedOrder(server);
    const token = await recoveryToken(order.code);

    const stranger = newShopper(server);
    const wrong = await run(
      stranger.client,
      ORDER_VIEW,
      { orderCode: order.code, accessToken: "not-the-token" },
      ViewSchema
    );

    expect(wrong.customerOrder).toBeNull();

    const right = await run(
      stranger.client,
      ORDER_VIEW,
      { orderCode: order.code, accessToken: token },
      ViewSchema
    );

    expect(right.customerOrder?.code).toBe(order.code);
  });

  it("exchanges the token for the order-scoped cookie, which authorizes the view and dies on rotation", async () => {
    const { order } = await placedOrder(server);
    const token = await recoveryToken(order.code);

    const device = newShopper(server);
    const { setCookie, cookie, data } = await rawExchange(device.client, order.code, token);

    expect(data.exchangeCustomerOrderToken?.code).toBe(order.code);
    expect(cookie).not.toBeNull();
    expect(setCookie).toContain("HttpOnly");

    const authorized = device.client;

    authorized.setHeader("Cookie", cookie ?? "");

    const view = await run(
      authorized,
      ORDER_VIEW,
      { orderCode: order.code, accessToken: null },
      ViewSchema
    );

    expect(view.customerOrder?.code).toBe(order.code);

    const anotherCode = (await placedOrder(server)).order.code;

    const foreign = await run(
      authorized,
      ORDER_VIEW,
      { orderCode: anotherCode, accessToken: null },
      ViewSchema
    );

    expect(foreign.customerOrder).toBeNull();

    await run(
      newShopper(server).client,
      LINK_MUTATION,
      { email: "vevo@example.com", orderCode: order.code },
      LinkSchema
    );
    await waitForEmail(
      order.code,
      (email) => email.subject.startsWith("A rendelésed megnyitható"),
      "the rotated capability link"
    );

    const revoked = await run(
      authorized,
      ORDER_VIEW,
      { orderCode: order.code, accessToken: null },
      ViewSchema
    );

    expect(revoked.customerOrder).toBeNull();
  });
});

describe("the recovery flow", () => {
  it("always answers true and emails the matching order only", async () => {
    const { order } = await placedOrder(server);
    const stranger = newShopper(server);

    const wrongEmail = await run(
      stranger.client,
      LINK_MUTATION,
      { email: "masik@example.com", orderCode: order.code },
      LinkSchema
    );

    expect(wrongEmail.requestCustomerOrderLink).toBe(true);

    const wrongCode = await run(
      stranger.client,
      LINK_MUTATION,
      { email: "vevo@example.com", orderCode: "NOSUCHORDER" },
      LinkSchema
    );

    expect(wrongCode.requestCustomerOrderLink).toBe(true);

    const emails = await allEmailsFor(order.code);

    expect(emails.filter((email) => email.subject.startsWith("A rendelésed megnyitható"))).toEqual(
      []
    );

    const matched = await run(
      stranger.client,
      LINK_MUTATION,
      { email: "  Vevo@example.com ", orderCode: order.code },
      LinkSchema
    );

    expect(matched.requestCustomerOrderLink).toBe(true);

    const token = await storedAccessToken(order.code);

    if (token === null) {
      throw new Error("the recovery request must have issued a token");
    }

    const email = await waitForEmail(
      order.code,
      (candidate) => candidate.subject.startsWith("A rendelésed megnyitható"),
      "the capability link"
    );

    expect(email.recipient).toBe("vevo@example.com");
    expect(email.body).toContain(`/orders/${order.code}?t=`);
    expect(email.body).toContain(token);
  });
});

describe("the confirmation email's order link", () => {
  it("links the order page in the order's language with a capability token openable on any browser", async () => {
    const { order } = await placedOrder(server);

    const emails = await emailsFor(order.code, 2);
    const confirmation = emails.find((email) => email.recipient === "vevo@example.com");

    expect(confirmation?.subject).toContain(order.code);

    const text = confirmation?.body ?? "";

    expect(text).toContain(`${env.barion.redirectBase}/hu/orders/${order.code}?t=`);

    const token = text.match(String.raw`/orders/${order.code}\?t=([^\s"'<>]+)`)?.[1];

    expect(token).toBeTruthy();

    const freshBrowser = newShopper(server);
    const view = await run(
      freshBrowser.client,
      ORDER_VIEW,
      { orderCode: order.code, accessToken: token },
      ViewSchema
    );

    expect(view.customerOrder?.code).toBe(order.code);

    const english = await placeOrder(server, "gls-elore-utalas", undefined, "en");
    const enEmails = await emailsFor(english.code, 2);
    const enConfirmation = enEmails.find((email) => email.recipient === "vevo@example.com");

    expect(enConfirmation?.body ?? "").toContain(
      `${env.barion.redirectBase}/orders/${english.code}?t=`
    );
  });
});

describe("the modification emails", () => {
  /** A COD order whose total leaves a real remainder above the 6 000 Ft deposit. */
  async function placedRemainderOrder(): Promise<Placed> {
    return placeOrder(server, "gls-utanvet", [szalag(150, 3)]);
  }

  it("emails the deficit when a raise leaves the order in ArrangingAdditionalPayment, and offers the deficit's methods", async () => {
    const order = await placeOrder(server, "gls-elore-utalas");

    await recordBankTransfer(server, order);
    await transitionOrder(server, order, "Modifying");
    await run(
      server.admin,
      `mutation($input: ModifyOrderInput!) { modifyOrder(input: $input) { __typename } }`,
      {
        input: {
          orderId: order.id,
          dryRun: false,
          surcharges: [{ description: "Extra", price: 1500, priceIncludesTax: true, taxRate: 27 }],
        },
      },
      z.object({ modifyOrder: z.object({ __typename: z.literal("Order") }) })
    );
    await transitionOrder(server, order, "ArrangingAdditionalPayment");

    const email = await waitForEmail(
      order.code,
      (candidate) => candidate.subject.startsWith("Kiegészítő fizetés szükséges"),
      "the additional-payment"
    );

    expect(email.recipient).toBe("vevo@example.com");

    expect(emailText(email.body)).toContain(forintText(1500));
    expect(email.body).toContain(`${env.barion.redirectBase}/hu/orders/${order.code}`);

    const placingShopper = newShopper(server);
    const view = await run(
      placingShopper.client,
      ORDER_VIEW,
      { orderCode: order.code, accessToken: await recoveryToken(order.code) },
      ViewSchema
    );

    expect(view.customerOrder?.state).toBe("ArrangingAdditionalPayment");
    expect(view.customerOrder?.paymentOptions).toEqual([
      { method: "barion", amount: 1500 },
      { method: "bank-transfer", amount: 1500 },
    ]);
  });

  it("emails nothing on the GLS settle-on-delivery machine hop", async () => {
    const order = await placedRemainderOrder();

    await recordDeposit(server, order);

    const fulfillment = await fulfill(server, order);

    if (!("trackingCode" in fulfillment)) {
      throw new Error(`Expected Fulfillment, got ${fulfillment.__typename}`);
    }

    const parcelNumber = Number(fulfillment.trackingCode);

    gls.setStatuses(parcelNumber, [
      { code: "01", date: Date.now() - 1000, description: "Kézbesítésre felvéve" },
    ]);
    await pollGls();
    await waitForFulfillmentState(order.id, fulfillment.id, "Shipped");

    gls.setStatuses(parcelNumber, [
      { code: "01", date: Date.now() - 1000, description: "Kézbesítésre felvéve" },
      { code: "05", date: Date.now(), description: "Kézbesítve" },
    ]);
    await pollGls();
    await waitForFulfillmentState(order.id, fulfillment.id, "Delivered");
    await waitForOrderState(order.code, "Delivered");

    await waitForEmail(
      order.code,
      (candidate) => candidate.subject.startsWith("Rendelésed úton van"),
      "the GLS shipped"
    );

    await new Promise((resolve) => setTimeout(resolve, 2500));

    const emails = await allEmailsFor(order.code);

    expect(
      emails.filter((email) => email.subject.startsWith("Kiegészítő fizetés szükséges"))
    ).toEqual([]);
    expect(emails.filter((email) => email.subject.startsWith("Frissült a kézbesítéskor"))).toEqual(
      []
    );
  });

  it("emails the updated COD remainder when a raise returns the order to DepositPaid", async () => {
    const order = await placedRemainderOrder();

    await recordDeposit(server, order);
    await transitionOrder(server, order, "Modifying");
    await insertRaise(order, 800);
    await transitionOrder(server, order, "DepositPaid");

    const email = await waitForEmail(
      order.code,
      (candidate) => candidate.subject.startsWith("Frissült a kézbesítéskor fizetendő összeg"),
      "the COD-remainder"
    );

    expect(email.recipient).toBe("vevo@example.com");

    expect(emailText(email.body)).toContain(forintText(order.totalWithTax - 6000));
    expect(email.body).toContain(`${env.barion.redirectBase}/hu/orders/${order.code}`);
  });

  it("emails nothing when the stay leaves the remainder unchanged", async () => {
    const order = await placedRemainderOrder();

    await recordDeposit(server, order);
    await transitionOrder(server, order, "Modifying");
    await transitionOrder(server, order, "DepositPaid");

    await new Promise((resolve) => setTimeout(resolve, 2000));

    const emails = await allEmailsFor(order.code);

    expect(emails.filter((email) => email.subject.startsWith("Frissült a kézbesítéskor"))).toEqual(
      []
    );
  });
});

describe("the updates feed and the settled order", () => {
  it("composes payments and public notes, hides private ones, and clears the options once covered", async () => {
    const order = await placeOrder(server, "gls-elore-utalas");
    const token = await recoveryToken(order.code);
    const shopper = newShopper(server);

    const data = await run(
      server.admin,
      `mutation($input: AddNoteToOrderInput!) {
        addNoteToOrder(input: $input) { __typename }
      }`,
      { input: { id: order.id, note: "A csomag hamarosan indul.", isPublic: true } },
      z.object({ addNoteToOrder: z.object({ __typename: z.string() }) })
    );

    expect(data.addNoteToOrder.__typename).toBe("Order");

    await run(
      server.admin,
      `mutation($input: AddNoteToOrderInput!) {
        addNoteToOrder(input: $input) { __typename }
      }`,
      { input: { id: order.id, note: "Belső megjegyzés a vevőnek nem szól.", isPublic: false } },
      z.unknown()
    );

    await recordBankTransfer(server, order);

    await waitFor(
      () => fetchState(order.code),
      (state) => state === "PaymentSettled"
    );

    const view = await run(
      shopper.client,
      ORDER_VIEW,
      { orderCode: order.code, accessToken: token },
      ViewSchema
    );

    expect(view.customerOrder?.state).toBe("PaymentSettled");
    expect(view.customerOrder?.paymentOptions).toEqual([]);
    expect(view.customerOrder?.outstandingAmount).toBe(0);
    expect(view.customerOrder?.payments.map((payment) => payment.method)).toEqual([
      "bank-transfer",
    ]);

    const codes = view.customerOrder?.updates.map((update) => update.messageCode) ?? [];

    expect(codes).toContain("payment.bank-transfer");
    expect(codes).toContain("note.public");
    expect(view.customerOrder?.updates.filter((update) => update.kind === "note")).toHaveLength(1);
  });
});

async function fetchState(code: string): Promise<string> {
  const data = await run(
    server.supersetAdmin,
    `query($code: String!) { orders(options: { filter: { code: { eq: $code } } }) { items { state } } }`,
    { code },
    z.object({ orders: z.object({ items: z.array(z.object({ state: z.string() })) }) })
  );

  return data.orders.items.at(0)?.state ?? "";
}

async function waitForOrderState(code: string, expected: string): Promise<void> {
  await waitFor(
    () => fetchState(code),
    (state) => state === expected
  );
}

async function waitForFulfillmentState(
  orderId: string,
  fulfillmentId: string,
  expected: string
): Promise<void> {
  await waitFor(
    () => fetchFulfillmentState(orderId, fulfillmentId),
    (state) => state === expected
  );
}

async function fetchFulfillmentState(orderId: string, fulfillmentId: string): Promise<string> {
  const data = await run(
    server.supersetAdmin,
    `query($id: ID!) {
      order(id: $id) {
        fulfillments { id state }
      }
    }`,
    { id: orderId },
    z.object({
      order: z
        .object({
          fulfillments: z.array(z.object({ id: z.string(), state: z.string() })),
        })
        .nullable(),
    })
  );

  return (
    data.order?.fulfillments.find((fulfillment) => fulfillment.id === fulfillmentId)?.state ?? ""
  );
}

async function waitFor(
  read: () => Promise<string>,
  predicate: (state: string) => boolean
): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (predicate(await read())) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error("the settled state did not arrive in time");
}
