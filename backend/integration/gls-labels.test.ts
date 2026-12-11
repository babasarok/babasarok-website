/**
 * Seam: the `gls` fulfillment handler inside Vendure's fulfillment flow
 * (ADR 0020), against the in-process fake GLS. The owner records the bank
 * transfer, fulfills with the handler the shipping method preselects, and
 * gets the parcel number as the native tracking code plus a private label
 * PDF; cancelling deletes the parcel and drops the PDF, after which a new
 * label can be made. Refusals (no sender address, not a GLS delivery, a
 * partial fulfillment) surface as the handler error the dashboard shows.
 * Utánvét orders collect the outstanding total. A csomagpont order labels
 * at the buyer's recorded pickup point (the PSD service), never at the
 * buyer's own — for point orders empty — shipping address.
 */
import { ChannelService, OrderService, RequestContextService } from "@vendure/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { seedCatalog } from "./fixtures";
import { run, startServer, type IntegrationServer } from "./harness";
import { parna, szalag } from "./lines";
import {
  fulfill,
  GLS_SENDER as SENDER,
  handlerError,
  placeOrder,
  recordBankTransfer,
  recordDeposit,
  setSender,
  type Placed,
} from "./gls-flow";
import {
  addLine,
  BUYER,
  chooseShipping,
  newShopper,
  setOrderNotes,
  transitionTo,
  type Shopper,
} from "./shop";
import { FakeGlsClient } from "../dist/plugins/gls/fake-gls-client";
import { GLS_CLIENT } from "../dist/plugins/gls/gls.service";

let server: IntegrationServer;
let gls: FakeGlsClient;

async function labelText(fulfillmentId: string): Promise<string | null> {
  const data = await run(
    server.admin,
    `query($id: ID!) { glsLabel(fulfillmentId: $id) { fileName base64 } }`,
    { id: fulfillmentId },
    z.object({ glsLabel: z.object({ fileName: z.string(), base64: z.string() }).nullable() })
  );

  if (!data.glsLabel) {
    return null;
  }

  return Buffer.from(data.glsLabel.base64, "base64").toString("latin1");
}

beforeAll(async () => {
  server = await startServer();
  await seedCatalog(server);

  const client = server.app.get(GLS_CLIENT);

  if (!(client instanceof FakeGlsClient)) {
    throw new TypeError("the integration suite must run against the in-process fake GLS");
  }

  gls = client;
});

afterAll(async () => {
  await server.stop();
});

const PAMUT = { material: "int-pamut" } as const;

const SPAR = {
  id: "1052-NOGROUPGRP01",
  type: "parcel-shop",
  name: "SPAR",
  street: "Váci utca",
  houseNumber: "10",
  city: "Budapest",
  zipCode: "1052",
  countryCode: "HU",
} as const;

const SET_POINT = `mutation($pointId: String!) {
  setOrderPickupPoint(pointId: $pointId) { order { code } refusal { reason } }
}`;

const SetPointSchema = z.object({
  setOrderPickupPoint: z.object({
    order: z.object({ code: z.string() }).nullable(),
    refusal: z.object({ reason: z.string() }).nullable(),
  }),
});

const PlacedSchema = z.object({
  id: z.string(),
  code: z.string(),
  totalWithTax: z.number(),
  lines: z.array(z.object({ id: z.string(), quantity: z.number() })),
});

const SET_CUSTOMER = `mutation($input: CreateCustomerInput!) {
  setCustomerForOrder(input: $input) {
    __typename ... on Order { code } ... on ErrorResult { errorCode message }
  }
}`;

const SetCustomerSchema = z.object({
  setCustomerForOrder: z.union([
    z.object({ __typename: z.literal("Order"), code: z.string() }),
    z.object({ __typename: z.string(), errorCode: z.string(), message: z.string() }),
  ]),
});

async function setBuyer(shopper: Shopper, buyer: typeof BUYER): Promise<void> {
  const data = await run(shopper.client, SET_CUSTOMER, { input: buyer }, SetCustomerSchema);

  if ("errorCode" in data.setCustomerForOrder) {
    throw new Error(`setCustomerForOrder refused: ${data.setCustomerForOrder.message}`);
  }
}

/**
 * A csomagpont order through the checkout the readiness gate guards: the
 * customer is in, no shipping address — the point is what it delivers to.
 */
async function placePointOrder(
  server: IntegrationServer,
  pointId: string,
  buyer: typeof BUYER = BUYER
): Promise<Placed> {
  const shopper = newShopper(server);

  await addLine(shopper, parna(PAMUT));
  await setBuyer(shopper, buyer);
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
    z.object({ orders: z.object({ items: z.tuple([PlacedSchema]) }) })
  );

  return data.orders.items[0];
}

/** The owner's edit dropping the recorded point (the state the guards must catch). */
async function clearPickupPoint(server: IntegrationServer, order: Placed): Promise<void> {
  // The readiness gate refuses to place a point order without a point, so the
  // guard's state is constructed through the service — the admin API's
  // setOrderCustomFields cannot null a struct field (Vendure core TypeError).
  const channel = await server.app.get(ChannelService).getDefaultChannel();
  const ctx = await server.app
    .get(RequestContextService)
    .create({ apiType: "admin", channelOrToken: channel });

  await server.app.get(OrderService).updateCustomFields(ctx, order.id, { pickupPoint: null });
}

describe("GLS labels", () => {
  it("preselects the gls handler on the GLS delivery methods", async () => {
    const data = await run(
      server.admin,
      `query { shippingMethods { items { code fulfillmentHandlerCode } } }`,
      {},
      z.object({
        shippingMethods: z.object({
          items: z.array(z.object({ code: z.string(), fulfillmentHandlerCode: z.string() })),
        }),
      })
    );

    expect(
      Object.fromEntries(data.shippingMethods.items.map((m) => [m.code, m.fulfillmentHandlerCode]))
    ).toEqual({
      "gls-csomagpont": "gls",
      "gls-elore-utalas": "gls",
      "gls-utanvet": "gls",
      posta: "posta",
      szemelyes: "manual-fulfillment",
    });
  });

  it("refuses while the channel's GLS sender address is incomplete, naming what is missing", async () => {
    await setSender(server, { ...SENDER, street: "", phone: " " });

    const order = await placeOrder(server, "gls-elore-utalas");

    await recordBankTransfer(server, order);

    const result = await fulfill(server, order);

    expect(handlerError(result)).toContain("Hiányos a GLS feladó címe (utca, telefonszám)");
    // The dashboard's fulfill dialog shows only the message.
    expect(result).toMatchObject({ message: handlerError(result) });
  });

  it("labels a paid prepaid order: tracking code, private PDF, no cash on delivery", async () => {
    await setSender(server, SENDER);

    const order = await placeOrder(server, "gls-elore-utalas");

    expect(await recordBankTransfer(server, order)).toBe("PaymentSettled");

    const fulfillment = await fulfill(server, order);

    expect(fulfillment).toMatchObject({
      __typename: "Fulfillment",
      method: "GLS",
      state: "Pending",
    });

    if (fulfillment.__typename !== "Fulfillment" || !("trackingCode" in fulfillment)) {
      return;
    }

    expect(fulfillment.trackingCode).toMatch(/^9\d{10}$/);

    const pdf = await labelText(fulfillment.id);

    expect(pdf).toContain(`FAKE GLS LABEL ${fulfillment.trackingCode}`);
    expect(pdf).not.toContain("COD");
  });

  it("deletes the parcel on cancel, drops the PDF, and allows a new label", async () => {
    await setSender(server, SENDER);

    const order = await placeOrder(server, "gls-elore-utalas");

    await recordBankTransfer(server, order);

    const first = await fulfill(server, order);

    if (first.__typename !== "Fulfillment" || !("id" in first)) {
      throw new Error(`fulfillment refused: ${JSON.stringify(first)}`);
    }

    const cancelled = await run(
      server.admin,
      `mutation($id: ID!) {
        transitionFulfillmentToState(id: $id, state: "Cancelled") {
          __typename ... on Fulfillment { state } ... on ErrorResult { errorCode message }
        }
      }`,
      { id: first.id },
      z.object({ transitionFulfillmentToState: z.object({ __typename: z.string() }).loose() })
    );

    expect(cancelled.transitionFulfillmentToState).toMatchObject({ state: "Cancelled" });
    expect(await labelText(first.id)).toBeNull();

    const second = await fulfill(server, order);

    expect(second).toMatchObject({ __typename: "Fulfillment", method: "GLS" });
    expect("trackingCode" in second && second.trackingCode).not.toBe(first.trackingCode);
  });

  it("drops the PDF when the owner marks the fulfillment delivered", async () => {
    await setSender(server, SENDER);

    const order = await placeOrder(server, "gls-elore-utalas");
    await recordBankTransfer(server, order);
    const fulfillment = await fulfill(server, order);

    if (fulfillment.__typename !== "Fulfillment" || !("id" in fulfillment)) {
      throw new Error(`fulfillment refused: ${JSON.stringify(fulfillment)}`);
    }

    expect(await labelText(fulfillment.id)).not.toBeNull();

    const delivered = await run(
      server.admin,
      `mutation($id: ID!) {
        transitionFulfillmentToState(id: $id, state: "Delivered") {
          __typename ... on Fulfillment { state } ... on ErrorResult { errorCode message }
        }
      }`,
      { id: fulfillment.id },
      z.object({ transitionFulfillmentToState: z.object({ __typename: z.string() }).loose() })
    );

    expect(delivered.transitionFulfillmentToState).toMatchObject({ state: "Delivered" });
    expect(await labelText(fulfillment.id)).toBeNull();
  });

  it("refuses a deposit-bearing utánvét order before its deposit is recorded", async () => {
    await setSender(server, SENDER);

    // A basket above the 6 000 Ft deposit (kendo would complete the Olcsó
    // szett and zero the lines with its discount).
    const order = await placeOrder(server, "gls-utanvet", [szalag(120), szalag(150)]);

    // Without the deposit the label would collect the deposit too — the
    // handler refuses instead (the deposit's own dashboard action records it).
    expect(
      handlerError(
        await fulfill(
          server,
          order,
          order.lines.map((l) => ({ orderLineId: l.id, quantity: l.quantity }))
        )
      )
    ).toContain("előlege még nincs rögzítve");
  });

  it("collects the remainder on a utánvét order after its deposit is recorded", async () => {
    await setSender(server, SENDER);

    // A basket above the 6 000 Ft deposit (kendo would complete the Olcsó
    // szett and zero the lines with its discount).
    const order = await placeOrder(server, "gls-utanvet", [szalag(120), szalag(150)]);
    await recordDeposit(server, order);
    const fulfillment = await fulfill(server, order);

    if (fulfillment.__typename !== "Fulfillment" || !("id" in fulfillment)) {
      throw new Error(`fulfillment refused: ${JSON.stringify(fulfillment)}`);
    }

    expect(await labelText(fulfillment.id)).toContain(`COD ${order.totalWithTax - 6000} HUF`);
  });

  it("refuses a partial fulfillment and an order not delivered by GLS", async () => {
    await setSender(server, SENDER);

    const prepaid = await placeOrder(server, "gls-elore-utalas");

    await recordBankTransfer(server, prepaid);

    const firstLine = prepaid.lines.at(0);

    if (!firstLine) {
      throw new Error("the order has no lines");
    }

    expect(
      handlerError(
        await fulfill(server, prepaid, [
          { orderLineId: firstLine.id, quantity: firstLine.quantity },
        ])
      )
    ).toContain("összes tételét");

    const pickup = await placeOrder(server, "szemelyes");

    await recordBankTransfer(server, pickup);

    expect(handlerError(await fulfill(server, pickup))).toContain("nem GLS-szállítású");
  });

  it("labels a csomagpont order at the buyer's recorded pickup point", async () => {
    await setSender(server, SENDER);

    const order = await placePointOrder(server, SPAR.id);

    expect(await recordBankTransfer(server, order)).toBe("PaymentSettled");

    const fulfillment = await fulfill(server, order);

    if (fulfillment.__typename !== "Fulfillment" || !("id" in fulfillment)) {
      throw new Error(`fulfillment refused: ${JSON.stringify(fulfillment)}`);
    }

    expect(await labelText(fulfillment.id)).toContain(`PSD ${SPAR.id}`);
    expect(await labelText(fulfillment.id)).not.toContain("COD");

    const parcel = gls.parcels.find((p) => p.request.clientReference === order.code);

    expect(parcel?.request.dropOffPointId).toBe(SPAR.id);
    expect(parcel?.request.deliveryAddress).toMatchObject({
      name: SPAR.name,
      street: SPAR.street,
      houseNumber: SPAR.houseNumber,
      city: SPAR.city,
      zipCode: SPAR.zipCode,
      countryCode: SPAR.countryCode,
      // The point checkout records no shipping address: the buyer's contact
      // rides the customer, name composed surname first as the site does.
      contactName: "Kovács Béla",
      contactPhone: "+36301234567",
      contactEmail: "vevo@example.com",
    });
  });

  it("refuses a csomagpont order whose buyer has no phone", async () => {
    await setSender(server, SENDER);

    const order = await placePointOrder(server, SPAR.id, { ...BUYER, phoneNumber: "" });

    const result = await fulfill(server, order);

    expect(handlerError(result)).toContain(
      `A(z) ${order.code} rendelés csomagponti kézbesítéséhez a vevő adataiból hiányzik: telefonszám.`
    );
    expect(gls.parcels.some((p) => p.request.clientReference === order.code)).toBe(false);
  });

  it("refuses a csomagpont order whose recorded point is gone", async () => {
    await setSender(server, SENDER);

    const order = await placePointOrder(server, SPAR.id);

    await clearPickupPoint(server, order);

    const result = await fulfill(server, order);

    expect(handlerError(result)).toContain(
      `A(z) ${order.code} rendeléshez nincs rögzítve csomagpont`
    );
    expect(gls.parcels.some((p) => p.request.clientReference === order.code)).toBe(false);
  });
});
