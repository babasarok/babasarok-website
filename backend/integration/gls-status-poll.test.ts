/**
 * Seam: the GLS status poll (ADR 0020 S3) — GLS's status history versus the
 * fulfillment/order state machine and the owner/buyer emails. The in-process
 * fake GLS receives injected statuses and `GlsService.pollStatuses` runs with
 * the same admin context the scheduled task builds (the task's cron firing is
 * Vendure's; the config wiring itself is asserted at the bottom):
 * hand-over ships and emails the buyer, a delivery closes the order and drops
 * the label (a utánvét delivery first records the remainder the courier
 * collected), a pickup-point arrival emails the buyer once per parcel (a
 * point parcel's 59 closes the order), and problem statuses email the owner
 * once per problem code.
 */
import { ChannelService, DefaultSchedulerPlugin, RequestContextService } from "@vendure/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { seedCatalog } from "./fixtures";
import { emailsFor, emailText, run, startServer, type IntegrationServer } from "./harness";
import { parna, szalag } from "./lines";
import {
  fulfill,
  GLS_SENDER,
  placeOrder,
  recordBankTransfer,
  recordDeposit,
  setSender,
  transitionOrder,
  type Placed,
} from "./gls-flow";
import {
  addLine,
  chooseShipping,
  newShopper,
  setAddress,
  setCustomer,
  setOrderNotes,
  transitionTo,
} from "./shop";
import { FakeGlsClient } from "../dist/plugins/gls/fake-gls-client";
import { glsStatusPollTask } from "../dist/plugins/gls/gls-poll-task";
import { GLS_CLIENT, GlsService } from "../dist/plugins/gls/gls.service";
import { FakeSzamlazzAgent } from "../dist/plugins/invoicing/fake-szamlazz-agent";
import { SZAMLAZZ_AGENT } from "../dist/plugins/invoicing/invoicing.service";
import { config } from "../dist/vendure-config";

let server: IntegrationServer;
let gls: FakeGlsClient;

const SPAR_POINT = "1052-NOGROUPGRP01";

const LOCKER_POINT = "1117-NOGROUPGRP02";

const SET_POINT = `mutation($pointId: String!) {
  setOrderPickupPoint(pointId: $pointId) { order { code } refusal { reason } }
}`;

const SetPointSchema = z.object({
  setOrderPickupPoint: z.object({
    order: z.object({ code: z.string() }).nullable(),
    refusal: z.object({ reason: z.string() }).nullable(),
  }),
});

const PointOrderSchema = z.object({
  id: z.string(),
  code: z.string(),
  totalWithTax: z.number(),
  lines: z.array(z.object({ id: z.string(), quantity: z.number() })),
});

function status(
  code: string,
  date: number,
  description = ""
): { code: string; date: number; description: string } {
  return { code, date, description };
}

/** The same context `ScheduledTask.execute` builds for its execute function. */
async function poll(): Promise<void> {
  const channel = await server.app.get(ChannelService).getDefaultChannel();
  const ctx = await server.app
    .get(RequestContextService)
    .create({ apiType: "admin", channelOrToken: channel });

  await server.app.get(GlsService).pollStatuses(ctx);
}

/** The in-process Számla Agent: every document the invoicing plugin issued. */
function szamlazzAgent(): FakeSzamlazzAgent {
  const agent: unknown = server.app.get(SZAMLAZZ_AGENT);

  if (!(agent instanceof FakeSzamlazzAgent)) {
    throw new TypeError(
      "the integration suite must run against the in-process fake Számlázz Agent"
    );
  }

  return agent;
}

async function fulfilledOrder(
  shippingCode: string,
  pay = true,
  languageCode?: string
): Promise<{ order: Placed; fulfillmentId: string; trackingCode: string }> {
  // A basket above the 6 000 Ft deposit for the deferred variant (kendo would
  // complete the Olcsó szett and zero the lines with its discount).
  const order = await placeOrder(
    server,
    shippingCode,
    shippingCode === "gls-utanvet" ? [szalag(120), szalag(150)] : undefined,
    languageCode
  );

  if (shippingCode === "gls-utanvet") {
    // The deferred variant's promise: the deposit first, then the label
    // collects the remainder only.
    await recordDeposit(server, order);

    if (pay) {
      // The owner recorded the remainder early: the settle-on-delivery leg
      // entered from DepositPaid.
      await transitionOrder(server, order, "ArrangingAdditionalPayment");
      await recordBankTransfer(server, order);
    }
  } else if (pay) {
    await recordBankTransfer(server, order);
  }

  const result = await fulfill(server, order);

  if (!("trackingCode" in result)) {
    throw new Error(`fulfillment refused: ${JSON.stringify(result)}`);
  }

  return { order, fulfillmentId: result.id, trackingCode: result.trackingCode };
}

const OrderStateSchema = z.object({
  order: z
    .object({
      state: z.string(),
      fulfillments: z.array(
        z.object({ id: z.string(), state: z.string(), trackingCode: z.string() })
      ),
    })
    .loose(),
});

/**
 * A fulfilled csomagpont order through the checkout the readiness gate
 * guards: the customer is in, no shipping address — the point is what the
 * parcel delivers to.
 */
async function fulfilledPointOrder(
  pointId: string,
  languageCode?: string
): Promise<{ order: Placed; fulfillmentId: string; trackingCode: string }> {
  const shopper = newShopper(server, languageCode);

  await addLine(shopper, parna({ material: "int-pamut" }));
  await setCustomer(shopper);
  await chooseShipping(shopper, "gls-csomagpont");
  await setOrderNotes(shopper, { message: "", termsAccepted: true });

  const stored = await run(shopper.client, SET_POINT, { pointId }, SetPointSchema);

  if (stored.setOrderPickupPoint.refusal !== null || stored.setOrderPickupPoint.order === null) {
    throw new Error(`setOrderPickupPoint refused: ${JSON.stringify(stored.setOrderPickupPoint)}`);
  }

  const placed = await transitionTo(shopper, "ArrangingPayment");

  if ("refusal" in placed) {
    throw new Error(JSON.stringify(placed.refusal));
  }

  const data = await run(
    server.admin,
    `query($code: String!) {
      orders(options: { filter: { code: { eq: $code } } }) { items { id code totalWithTax lines { id quantity } } }
    }`,
    { code: placed.order.code },
    z.object({ orders: z.object({ items: z.tuple([PointOrderSchema]) }) })
  );

  const order = data.orders.items[0];
  await recordBankTransfer(server, order);

  const result = await fulfill(server, order);

  if (!("trackingCode" in result)) {
    throw new Error(`fulfillment refused: ${JSON.stringify(result)}`);
  }

  return { order, fulfillmentId: result.id, trackingCode: result.trackingCode };
}

async function orderState(order: Placed): Promise<z.output<typeof OrderStateSchema>["order"]> {
  const data = await run(
    server.admin,
    `query($id: ID!) { order(id: $id) { state fulfillments { id state trackingCode } } }`,
    { id: order.id },
    OrderStateSchema
  );

  return data.order;
}

const LabelSchema = z.object({ glsLabel: z.object({ fileName: z.string() }).nullable() });

async function hasLabel(fulfillmentId: string): Promise<boolean> {
  const data = await run(
    server.admin,
    `query($id: ID!) { glsLabel(fulfillmentId: $id) { fileName } }`,
    { id: fulfillmentId },
    LabelSchema
  );

  return data.glsLabel !== null;
}

/** The private notes the poll (and the owner) left on the order. */
async function privateNotes(order: Placed): Promise<string[]> {
  const notes = await run(
    server.admin,
    `query($id: ID!) {
      order(id: $id) { history { items { type isPublic data } } }
    }`,
    { id: order.id },
    z.object({
      order: z.object({
        history: z.object({
          items: z.array(
            z.object({
              type: z.string(),
              isPublic: z.boolean(),
              data: z.record(z.string(), z.unknown()),
            })
          ),
        }),
      }),
    })
  );

  return notes.order.history.items
    .filter((item) => item.type === "ORDER_NOTE" && !item.isPublic)
    .map((item) => String(item.data.note));
}

/** The owner's problem emails for the order, once at least `total` emails of any kind exist. */
async function problemEmails(
  code: string,
  total: number
): Promise<{ recipient: string; body: string }[]> {
  const emails = await emailsFor(code, total);

  return emails
    .filter((e) => e.subject.includes("GLS-probléma"))
    .map((e) => ({ recipient: e.recipient, body: emailText(e.body) }));
}

beforeAll(async () => {
  server = await startServer();
  await seedCatalog(server);
  await setSender(server, GLS_SENDER);

  const client = server.app.get(GLS_CLIENT);

  if (!(client instanceof FakeGlsClient)) {
    throw new TypeError("the integration suite must run against the in-process fake GLS");
  }

  gls = client;
});

afterAll(async () => {
  await server.stop();
});

describe("GLS status poll", () => {
  it("ships the parcel on hand-over and emails the buyer the tracking link", async () => {
    const { order, fulfillmentId, trackingCode } = await fulfilledOrder("gls-elore-utalas");

    gls.setStatuses(trackingCode, [status("1", 100, "A csomagot átadtuk a GLS-nek.")]);
    await poll();

    const state = await orderState(order);

    expect(state.fulfillments.find((f) => f.id === fulfillmentId)).toMatchObject({
      state: "Shipped",
    });
    expect(state.state).toBe("Shipped");

    const shipped = await emailsFor(order.code, 3);
    const buyer = shipped.find((e) => e.subject.startsWith("Rendelésed úton van"));

    expect(buyer).toBeDefined();

    if (!buyer) {
      return;
    }

    expect(buyer.recipient).toBe("vevo@example.com");
    expect(buyer.body).toContain(trackingCode);
    expect(buyer.body).toContain(`parcel-tracking?match=${trackingCode}`);
    expect(buyer.body).toContain("A csomag tartalma:");
    expect(buyer.body).toContain("Kendő");
    expect(buyer.body).toContain("(2 db)");
  });

  it("emails an English order's buyer the English shipped email", async () => {
    const { order, trackingCode } = await fulfilledOrder("gls-elore-utalas", true, "en");

    gls.setStatuses(trackingCode, [status("1", 100, "A csomagot átadtuk a GLS-nek.")]);
    await poll();

    const shipped = await emailsFor(order.code, 3);
    const buyer = shipped.find((e) => e.subject.startsWith("Your order is on its way"));

    expect(buyer).toBeDefined();

    if (!buyer) {
      return;
    }

    expect(buyer.recipient).toBe("vevo@example.com");
    expect(buyer.body).toContain(trackingCode);
    expect(buyer.body).toContain(`parcel-tracking?match=${trackingCode}`);
    expect(buyer.body).toContain("The parcel contains:");
    expect(buyer.body).not.toContain("A csomag tartalma:");
  });

  it("delivers a paid order, drops the label, and closes the order", async () => {
    const { order, fulfillmentId, trackingCode } = await fulfilledOrder("gls-elore-utalas");

    gls.setStatuses(trackingCode, [
      status("1", 100),
      status("31", 150, "Szállítás alatt."),
      status("5", 200, "A csomagot kézbesítettük."),
    ]);
    await poll();

    const state = await orderState(order);

    expect(state.state).toBe("Delivered");
    expect(state.fulfillments.find((f) => f.id === fulfillmentId)).toMatchObject({
      state: "Delivered",
    });
    expect(await hasLabel(fulfillmentId)).toBe(false);
  });

  async function orderMoney(order: Placed): Promise<{
    totalWithTax: number;
    payments: {
      method: string;
      amount: number;
      state: string;
      transactionId: string | null;
      metadata: Record<string, unknown>;
    }[];
  }> {
    const data = await run(
      server.admin,
      `query($id: ID!) { order(id: $id) { totalWithTax payments { method amount state transactionId metadata } } }`,
      { id: order.id },
      z.object({
        order: z.object({
          totalWithTax: z.number(),
          payments: z.array(
            z.object({
              method: z.string(),
              amount: z.number(),
              state: z.string(),
              transactionId: z.string().nullable(),
              metadata: z.record(z.string(), z.unknown()),
            })
          ),
        }),
      })
    );

    return data.order;
  }

  /** GLS delivers a COD parcel only against the courier's collection: the delivery is the payment. */
  async function expectRemainderRecordedAndClosed(
    order: Placed,
    fulfillmentId: string,
    trackingCode: string
  ): Promise<void> {
    const closed = await orderState(order);

    expect(closed.state).toBe("Delivered");
    expect(closed.fulfillments.find((f) => f.id === fulfillmentId)).toMatchObject({
      state: "Delivered",
    });
    expect(await hasLabel(fulfillmentId)).toBe(false);

    const money = await orderMoney(order);
    const remainder = money.payments.find((payment) => payment.method === "cod-remainder");

    expect(remainder).toMatchObject({
      state: "Settled",
      amount: money.totalWithTax - 6000,
      transactionId: trackingCode,
      metadata: { role: "remainder" },
    });

    // The settle fires the végszámla, paired to the deposit's előlegszámla.
    await expect
      .poll(() =>
        szamlazzAgent().requests.some(
          (request) =>
            request.xml.includes(`<rendelesSzam>${order.code}</rendelesSzam>`) &&
            request.xml.includes("<vegszamla>true</vegszamla>")
        )
      )
      .toBe(true);
  }

  it("records the utánvét remainder when GLS delivers the shipped parcel, and closes the order", async () => {
    const { order, fulfillmentId, trackingCode } = await fulfilledOrder("gls-utanvet", false);

    gls.setStatuses(trackingCode, [status("1", 100)]);
    await poll();

    expect((await orderState(order)).state).toBe("Shipped");

    gls.setStatuses(trackingCode, [status("1", 100), status("5", 200, "Kézbesítve.")]);
    await poll();

    await expectRemainderRecordedAndClosed(order, fulfillmentId, trackingCode);
  });

  it("records the remainder when the first poll already sees the delivery", async () => {
    const { order, fulfillmentId, trackingCode } = await fulfilledOrder("gls-utanvet", false);

    gls.setStatuses(trackingCode, [status("1", 100), status("5", 200, "Kézbesítve.")]);
    await poll();

    await expectRemainderRecordedAndClosed(order, fulfillmentId, trackingCode);
  });

  it("emails the owner once per problem code and notes it on the order", async () => {
    const { order, trackingCode } = await fulfilledOrder("gls-elore-utalas");

    gls.setStatuses(trackingCode, [
      status("1", 100),
      status("17", 200, "A címzett elutasította a csomagot."),
    ]);
    await poll();

    // confirmation + owner notification + the buyer's shipped email + the problem email
    const first = await problemEmails(order.code, 4);
    const firstProblem = first.at(0);

    expect(first).toHaveLength(1);
    expect(firstProblem?.recipient).toBe("rendeles@babasarok.test");
    expect(firstProblem?.body).toContain("17");
    expect(firstProblem?.body).toContain("A címzett elutasította a csomagot.");

    const notes = await privateNotes(order);

    expect(notes.some((note) => note.includes("GLS 17"))).toBe(true);

    await poll();

    expect(await problemEmails(order.code, 4)).toHaveLength(1);

    gls.setStatuses(trackingCode, [
      status("1", 100),
      status("17", 200, "A címzett elutasította a csomagot."),
      status("23", 300, "Visszaküldve a feladónak."),
    ]);
    await poll();

    const returned = await problemEmails(order.code, 5);

    expect(returned).toHaveLength(2);
    expect(returned.at(1)?.body).toContain("23");
  });

  it("flags a returned-to-sender parcel by moving the order to Returned", async () => {
    const { order, trackingCode } = await fulfilledOrder("gls-elore-utalas");

    gls.setStatuses(trackingCode, [
      status("1", 100),
      status("23", 200, "Visszaküldve a feladónak."),
    ]);
    await poll();

    const state = await orderState(order);

    expect(state.state).toBe("Returned");
  });

  it("does not include a stale pickup point in a home-delivery order's shipped email", async () => {
    const shopper = newShopper(server);

    await addLine(shopper, parna({ material: "int-pamut" }));
    await setCustomer(shopper);
    await chooseShipping(shopper, "gls-csomagpont");

    const stored = await run(shopper.client, SET_POINT, { pointId: SPAR_POINT }, SetPointSchema);

    if (stored.setOrderPickupPoint.refusal !== null || stored.setOrderPickupPoint.order === null) {
      throw new Error(`setOrderPickupPoint refused: ${JSON.stringify(stored.setOrderPickupPoint)}`);
    }

    await chooseShipping(shopper, "gls-elore-utalas");
    await setAddress(shopper, { fullName: "Kovács Béla", phoneNumber: "+36301234567" });
    await setOrderNotes(shopper, { message: "", termsAccepted: true });

    const placed = await transitionTo(shopper, "ArrangingPayment");

    if ("refusal" in placed) {
      throw new Error(JSON.stringify(placed.refusal));
    }

    const data = await run(
      server.admin,
      `query($code: String!) {
        orders(options: { filter: { code: { eq: $code } } }) { items { id code totalWithTax lines { id quantity } } }
      }`,
      { code: placed.order.code },
      z.object({ orders: z.object({ items: z.tuple([PointOrderSchema]) }) })
    );
    const order = data.orders.items[0];

    await recordBankTransfer(server, order);

    const result = await fulfill(server, order);

    if (!("trackingCode" in result)) {
      throw new Error(`fulfillment refused: ${JSON.stringify(result)}`);
    }

    gls.setStatuses(result.trackingCode, [status("1", 100, "A csomagot átadtuk a GLS-nek.")]);
    await poll();

    const emails = await emailsFor(order.code, 3);
    const shipped = emails.find((e) => e.subject.startsWith("Rendelésed úton van"));

    expect(shipped).toBeDefined();

    if (!shipped) {
      return;
    }

    const body = emailText(shipped.body);

    expect(body).not.toContain("SPAR");
    expect(body).not.toContain("Váci utca 10");
  });

  it("emails the point parcel's buyer the ready-for-pickup email once, and 59 closes the order", async () => {
    const { order, fulfillmentId, trackingCode } = await fulfilledPointOrder(SPAR_POINT);

    gls.setStatuses(trackingCode, [
      status("1", 100, "A csomagot átadtuk a GLS-nek."),
      status("55", 200, "A csomag elérhető a ParcelShopban."),
    ]);
    await poll();

    // confirmation + owner notification + the buyer's shipped email + the ready-for-pickup email
    const emails = await emailsFor(order.code, 4);
    const arrived = emails.find((e) => e.subject.startsWith("Csomagod átvehető"));

    expect(arrived).toBeDefined();

    if (!arrived) {
      return;
    }

    expect(arrived.recipient).toBe("vevo@example.com");

    const body = emailText(arrived.body);

    expect(body).toContain("SPAR, Váci utca 10, Budapest");
    expect(body).not.toContain("0–24");

    const shipped = emails.find((e) => e.subject.startsWith("Rendelésed úton van"));

    expect(emailText(shipped?.body ?? "")).toContain("SPAR, Váci utca 10, Budapest");

    expect(await privateNotes(order)).toEqual([expect.stringContaining("átvehető a csomagponton")]);

    gls.setStatuses(trackingCode, [
      status("1", 100),
      status("55", 200),
      status("56", 300, "A csomag a ParcelShopban tárolva."),
    ]);
    await poll();

    const again = (await emailsFor(order.code, 4)).filter((e) =>
      e.subject.startsWith("Csomagod átvehető")
    );

    expect(again).toHaveLength(1);

    gls.setStatuses(trackingCode, [
      status("1", 100),
      status("55", 200),
      status("56", 300),
      status("59", 400, "Parcelshop pickup."),
    ]);
    await poll();

    const closed = await orderState(order);

    expect(closed.state).toBe("Delivered");
    expect(closed.fulfillments.find((f) => f.id === fulfillmentId)).toMatchObject({
      state: "Delivered",
    });
    expect(await hasLabel(fulfillmentId)).toBe(false);
  });

  it("emails an English order's buyer the English ready-for-pickup email", async () => {
    const { order, trackingCode } = await fulfilledPointOrder(SPAR_POINT, "en");

    gls.setStatuses(trackingCode, [status("1", 100), status("55", 200)]);
    await poll();

    const emails = await emailsFor(order.code, 4);
    const arrived = emails.find((e) => e.subject.startsWith("Your parcel is ready for pickup"));

    expect(arrived).toBeDefined();
    expect(emailText(arrived?.body ?? "")).toContain(
      "You can pick the parcel up at: SPAR, Váci utca 10, Budapest"
    );
    expect(emailText(arrived?.body ?? "")).not.toContain("A csomag átvehető itt:");
  });

  it("names the locker's 0–24 availability in the ready-for-pickup email", async () => {
    const { order, trackingCode } = await fulfilledPointOrder(LOCKER_POINT);

    gls.setStatuses(trackingCode, [
      status("1", 100),
      status("401", 200, "A csomagautomata telített."),
      status("97", 300, "A csomag elhelyezve a csomagautomatában."),
    ]);
    await poll();

    const emails = await emailsFor(order.code, 4);
    const arrived = emails.find((e) => e.subject.startsWith("Csomagod átvehető"));

    expect(emailText(arrived?.body ?? "")).toContain(
      "Körvasút sor csomagautomata, Körvasút sor 25, Budapest"
    );
    expect(emailText(arrived?.body ?? "")).toContain("0–24");
  });

  it("emails the owner once per problem code on storage-time exceeded and 23 returns the order", async () => {
    const { order, trackingCode } = await fulfilledPointOrder(SPAR_POINT);

    gls.setStatuses(trackingCode, [
      status("1", 100),
      status("55", 200),
      status("57", 300, "A csomag elérte a maximális tárolási időt a ParcelShopban."),
    ]);
    await poll();

    // confirmation + owner notification + the buyer's shipped email + the problem email
    const first = await problemEmails(order.code, 4);

    expect(first).toHaveLength(1);
    expect(first.at(0)?.body).toContain("57");

    await poll();

    expect(await problemEmails(order.code, 4)).toHaveLength(1);

    gls.setStatuses(trackingCode, [
      status("1", 100),
      status("55", 200),
      status("57", 300),
      status("23", 400, "Visszaküldve a feladónak."),
    ]);
    await poll();

    const returned = await problemEmails(order.code, 5);

    expect(returned).toHaveLength(2);
    expect(returned.at(1)?.body).toContain("23");
    expect((await orderState(order)).state).toBe("Returned");
  });

  it("polls through a run with no GLS parcels at all", async () => {
    await expect(poll()).resolves.toBeUndefined();
  });

  it("alerts owner and maintainer on unexpected status codes, deduplicated per code set", async () => {
    await run(
      server.admin,
      `mutation($input: UpdateGlobalSettingsInput!) {
        updateGlobalSettings(input: $input) {
          ... on GlobalSettings { id }
        }
      }`,
      { input: { customFields: { maintainerEmail: "dev@babasarok.test" } } },
      z.object({ updateGlobalSettings: z.object({ id: z.string() }) })
    );

    const { order, trackingCode } = await fulfilledOrder("gls-elore-utalas");

    gls.setStatuses(trackingCode, [status("99", 100, "Ismeretlen új kód")]);
    await poll();

    const firstEmails = await emailsFor(order.code, 3);
    const failureEmail = firstEmails.find((e) =>
      e.subject.includes("GLS státusz-lekérdezési hiba")
    );

    expect(failureEmail).toBeDefined();
    expect(failureEmail?.recipient).toBe("rendeles@babasarok.test");
    expect(failureEmail?.cc).toBe("dev@babasarok.test");
    expect(emailText(failureEmail?.body ?? "")).toContain("99 (Ismeretlen új kód)");

    await poll();

    const repeatEmails = (await emailsFor(order.code, 3)).filter((e) =>
      e.subject.includes("GLS státusz-lekérdezési hiba")
    );

    expect(repeatEmails).toHaveLength(1);

    gls.setStatuses(trackingCode, [status("01", 100), status("05", 200, "Kiszállítva")]);
    await poll();
    expect((await orderState(order)).state).toBe("Delivered");
  });

  it("alerts owner and maintainer on per-parcel non-26 GLS errors, deduplicated per error code", async () => {
    const { order, trackingCode } = await fulfilledOrder("gls-elore-utalas");

    gls.setParcelStatusError(trackingCode, 9, "Invalid parcel");
    await poll();

    const firstEmails = await emailsFor(order.code, 3);
    const failureEmail = firstEmails.find((e) =>
      e.subject.includes("GLS státusz-lekérdezési hiba")
    );

    expect(failureEmail).toBeDefined();
    expect(failureEmail?.cc).toBe("dev@babasarok.test");
    expect(emailText(failureEmail?.body ?? "")).toContain("9: Invalid parcel");

    await poll();

    const repeatEmails = (await emailsFor(order.code, 3)).filter((e) =>
      e.subject.includes("GLS státusz-lekérdezési hiba")
    );

    expect(repeatEmails).toHaveLength(1);

    gls.clearParcelStatusError(trackingCode);
    gls.setStatuses(trackingCode, [status("01", 100), status("05", 200)]);
    await poll();
    expect((await orderState(order)).state).toBe("Delivered");
  });

  it("alerts once after 3 consecutive batch poll failures and resets after recovery", async () => {
    const { order, trackingCode } = await fulfilledOrder("gls-elore-utalas");
    const marker = `timeout-${Date.now()}`;

    gls.setStatusCallError(new Error(`GLS did not answer getParcelStatuses (${marker})`));

    await poll();
    await poll();
    await poll();
    await poll();

    let batchOnly: Awaited<ReturnType<typeof emailsFor>> = [];

    await expect
      .poll(async () => {
        const all = await emailsFor("gls_statusz-lekerdezesi_hiba", 1);

        batchOnly = all.filter(
          (e) => e.subject === "GLS státusz-lekérdezési hiba" && e.body.includes(marker)
        );
        return batchOnly.length;
      })
      .toBe(1);

    expect(batchOnly[0]?.recipient).toBe("rendeles@babasarok.test");
    expect(batchOnly[0]?.cc).toBe("dev@babasarok.test");
    expect(emailText(batchOnly[0]?.body ?? "")).toContain("3 egymást követő alkalommal");

    gls.setStatusCallError(null);
    gls.setStatuses(trackingCode, [status("01", 100), status("05", 200)]);
    await poll();
    expect((await orderState(order)).state).toBe("Delivered");
  });
});

describe("glsStatusPollTask wiring", () => {
  it("is registered on the scheduler, which runs tasks in the worker, every 10 minutes", () => {
    expect(config.schedulerOptions?.tasks).toContain(glsStatusPollTask);
    expect(config.plugins).toContain(DefaultSchedulerPlugin);
    expect(glsStatusPollTask.options.schedule).toBe("*/10 * * * *");
  });
});
