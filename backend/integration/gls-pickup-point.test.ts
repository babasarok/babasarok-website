/**
 * The GLS CsomagPont checkout: the buyer's chosen pickup point becomes part of
 * the order (S2) and the readiness gate refuses to place a point order without
 * one. The fake GLS client's fixed Hungarian point list is the source of the
 * point ids; the shop session runs in the HU storefront channel.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { seedCatalog } from "./fixtures";
import { run, startServer, type IntegrationServer } from "./harness";
import { parna } from "./lines";
import {
  addLine,
  chooseShipping,
  newShopper,
  setCustomer,
  setOrderNotes,
  transitionTo,
  type Shopper,
} from "./shop";

const PAMUT = { material: "int-pamut" } as const;

const SPAR = {
  id: "1052-NOGROUPGRP01",
  type: "parcel-shop",
  name: "SPAR",
  street: "Váci utca",
  houseNumber: "10",
  houseNumberInfo: null,
  city: "Budapest",
  zipCode: "1052",
  countryCode: "HU",
} as const;

const SET_POINT = `mutation($pointId: String!) {
  setOrderPickupPoint(pointId: $pointId) {
    order {
      code
      customFields {
        pickupPoint { id type name street houseNumber houseNumberInfo city zipCode countryCode }
      }
    }
    refusal { reason }
  }
}`;

const PointSchema = z.object({
  id: z.string(),
  type: z.string(),
  name: z.string(),
  street: z.string(),
  houseNumber: z.string().nullable(),
  houseNumberInfo: z.string().nullable(),
  city: z.string(),
  zipCode: z.string(),
  countryCode: z.string(),
});

const SetPointSchema = z.object({
  setOrderPickupPoint: z.object({
    order: z
      .object({
        code: z.string(),
        customFields: z.object({ pickupPoint: PointSchema.nullable() }),
      })
      .nullable(),
    refusal: z.object({ reason: z.string() }).nullable(),
  }),
});

let server: IntegrationServer;

beforeAll(async () => {
  server = await startServer();
  await seedCatalog(server);
});

afterAll(async () => {
  await server.stop();
});

type SetPointResult =
  | {
      ok: true;
      order: { code: string; customFields: { pickupPoint: z.output<typeof PointSchema> | null } };
    }
  | { ok: false; reason: string };

async function setPickupPoint(shopper: Shopper, pointId: string): Promise<SetPointResult> {
  const data = await run(shopper.client, SET_POINT, { pointId }, SetPointSchema);
  const result = data.setOrderPickupPoint;

  if (result.refusal !== null) {
    return { ok: false, reason: result.refusal.reason };
  }

  if (result.order === null) {
    throw new Error("setOrderPickupPoint returned neither an order nor a refusal.");
  }

  return { ok: true, order: result.order };
}

/** A basket with the point method selected: customer and terms in, no address. */
async function pointOrder(): Promise<Shopper> {
  const shopper = newShopper(server);

  await addLine(shopper, parna(PAMUT));
  await setCustomer(shopper);
  await chooseShipping(shopper, "gls-csomagpont");
  await setOrderNotes(shopper, { message: "", termsAccepted: true });

  return shopper;
}

describe("setOrderPickupPoint", () => {
  it("stores the chosen fake point's snapshot on the order", async () => {
    const shopper = await pointOrder();
    const stored = await setPickupPoint(shopper, SPAR.id);

    if (!stored.ok) {
      throw new Error(`Refused with ${stored.reason}.`);
    }

    expect(stored.order.customFields.pickupPoint).toEqual(SPAR);
  });

  it("refuses a point id outside the delivery country's list", async () => {
    const shopper = await pointOrder();

    expect(await setPickupPoint(shopper, "1052-NOGROUPGRP99")).toEqual({
      ok: false,
      reason: "UNKNOWN_POINT",
    });
  });

  it("omits parcel lockers from glsDeliveryPoints and refuses selecting a locker id", async () => {
    const shopper = await pointOrder();
    const { glsDeliveryPoints } = await run(
      shopper.client,
      `query DeliveryPoints($countryCode: String!) {
        glsDeliveryPoints(countryCode: $countryCode) {
          id
          type
        }
      }`,
      { countryCode: "HU" },
      z.object({
        glsDeliveryPoints: z.array(z.object({ id: z.string(), type: z.string() })),
      })
    );

    expect(glsDeliveryPoints.length).toBeGreaterThan(0);
    expect(glsDeliveryPoints.every((point) => point.type !== "parcel-locker")).toBe(true);
    expect(await setPickupPoint(shopper, "1117-NOGROUPGRP02")).toEqual({
      ok: false,
      reason: "UNKNOWN_POINT",
    });
  });

  it("refuses a point for an order whose method needs no point", async () => {
    const shopper = await pointOrder();
    await chooseShipping(shopper, "gls-elore-utalas");

    expect(await setPickupPoint(shopper, SPAR.id)).toEqual({
      ok: false,
      reason: "NO_PICKUP_POINT_METHOD",
    });
  });

  it("passes the readiness gate once the point is stored", async () => {
    const shopper = await pointOrder();

    expect(await transitionTo(shopper, "ArrangingPayment")).toEqual({
      refusal: { code: "CHECKOUT_INCOMPLETE", missing: ["PICKUP_POINT"], addressParts: [] },
    });

    const stored = await setPickupPoint(shopper, SPAR.id);

    if (!stored.ok) {
      throw new Error(`Refused with ${stored.reason}.`);
    }

    expect(await transitionTo(shopper, "ArrangingPayment")).toMatchObject({
      order: { state: "ArrangingPayment" },
    });
  });
});
