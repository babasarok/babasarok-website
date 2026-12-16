/**
 * Seam: Meta CAPI server-side Purchase on AddingItems -> ArrangingPayment,
 * plus shop-API validation and clearing of metaFbp/metaFbc/metaUserAgent
 * custom fields. Proves the plugin wiring, OrderStateTransitionEvent listener,
 * job queue, and FakeMetaCapiClient seam against real Vendure + Postgres.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { META_CAPI_CLIENT } from "../dist/plugins/meta-capi/meta-capi-client";
import { FakeMetaCapiClient } from "../dist/plugins/meta-capi/fake-meta-capi-client";
import { hashExternalId, normalizeAndHashEmail } from "../dist/plugins/meta-capi/purchase-payload";
import { seedCatalog } from "./fixtures";
import { run, startServer, type IntegrationServer } from "./harness";
import { parna } from "./lines";
import {
  addLine,
  BUYER,
  chooseShipping,
  newShopper,
  setAddress,
  setCustomer,
  setOrderNotes,
  transitionTo,
  type Shopper,
} from "./shop";

const SET_META_CUSTOM_FIELDS = /* GraphQL */ `
  mutation SetMetaCustomFields($input: UpdateOrderInput!) {
    setOrderCustomFields(input: $input) {
      __typename
      ... on Order {
        code
        customFields {
          metaFbp
          metaFbc
          metaUserAgent
        }
      }
      ... on ErrorResult {
        errorCode
        message
      }
    }
  }
`;

const SetMetaFieldsResponseSchema = z.object({
  setOrderCustomFields: z.union([
    z.object({
      __typename: z.literal("Order"),
      code: z.string(),
      customFields: z.object({
        metaFbp: z.string().nullable(),
        metaFbc: z.string().nullable(),
        metaUserAgent: z.string().nullable(),
      }),
    }),
    z.object({
      __typename: z.string(),
      errorCode: z.string(),
      message: z.string(),
    }),
  ]),
});

let server: IntegrationServer;

beforeAll(async () => {
  server = await startServer();
  await seedCatalog(server);
});

afterAll(async () => {
  await server.stop();
});

function fakeClient(): FakeMetaCapiClient {
  const client: unknown = server.app.get(META_CAPI_CLIENT);

  if (!(client instanceof FakeMetaCapiClient)) {
    throw new TypeError("Expected FakeMetaCapiClient in integration test");
  }

  return client;
}

async function waitForEventCount(
  client: FakeMetaCapiClient,
  orderCode: string,
  expected: number,
  timeoutMs = 5000
): Promise<void> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (client.eventsFor(orderCode).length >= expected) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function prepareShopper(shopper: Shopper): Promise<void> {
  await addLine(
    shopper,
    parna({ material: "int-pamut", color: "kek" }, { quantity: 2, szegely: true, meret: "nagy" })
  );
  await setCustomer(shopper);
  await setAddress(shopper);
  await chooseShipping(shopper, "gls-elore-utalas");
  await setOrderNotes(shopper, {
    message: "",
    termsAccepted: true,
    paymentChoice: "bank-transfer",
  });
}

describe("Meta CAPI Purchase integration", () => {
  it("sends a Purchase event when an order with Meta handles transitions to ArrangingPayment", async () => {
    const client = fakeClient();
    client.reset();

    const shopper = newShopper(server);

    await prepareShopper(shopper);

    const fbp = "fb.1.1596403881668.1116446470";
    const fbc = "fb.1.1554763741205.IwAR0_TestClick";
    const ua = "Mozilla/5.0 (IntegrationTest)";

    const saved = await run(
      shopper.client,
      SET_META_CUSTOM_FIELDS,
      {
        input: {
          customFields: {
            metaFbp: fbp,
            metaFbc: fbc,
            metaUserAgent: ua,
          },
        },
      },
      SetMetaFieldsResponseSchema
    );

    expect(saved.setOrderCustomFields.__typename).toBe("Order");

    const transitioned = await transitionTo(shopper, "ArrangingPayment");

    if (!("order" in transitioned)) {
      throw new Error(`Unexpected transition refusal: ${JSON.stringify(transitioned.refusal)}`);
    }

    const { order } = transitioned;

    await waitForEventCount(client, order.code, 1);

    const events = client.eventsFor(order.code);

    expect(events).toHaveLength(1);

    const [event] = events;

    if (!event) {
      throw new Error("Expected one Purchase event");
    }

    expect(event.event_name).toBe("Purchase");
    expect(event.event_id).toBe(order.code);
    expect(event.action_source).toBe("website");
    expect(event.user_data).toEqual({
      em: [normalizeAndHashEmail(BUYER.emailAddress)],
      external_id: [hashExternalId(order.code)],
      fbp,
      fbc,
      client_user_agent: ua,
    });
    expect(event.custom_data.currency).toBe("HUF");
    expect(event.custom_data.value).toBe(order.totalWithTax);
    expect(event.custom_data.order_id).toBe(order.code);
    expect(event.custom_data.content_type).toBe("product");
    expect(event.custom_data.contents).toHaveLength(1);
    expect(event.custom_data.contents[0]?.quantity).toBe(2);
  });

  it("skips sending when the order has no Meta handle", async () => {
    const client = fakeClient();
    client.reset();

    const shopper = newShopper(server);

    await prepareShopper(shopper);

    const transitioned = await transitionTo(shopper, "ArrangingPayment");

    if (!("order" in transitioned)) {
      throw new Error(`Unexpected transition refusal: ${JSON.stringify(transitioned.refusal)}`);
    }

    await new Promise((resolve) => setTimeout(resolve, 400));

    expect(client.eventsFor(transitioned.order.code)).toHaveLength(0);
  });

  it("rejects malformed metaFbp values and allows clearing handles to null", async () => {
    const client = fakeClient();
    client.reset();

    const shopper = newShopper(server);

    await prepareShopper(shopper);

    await expect(
      run(
        shopper.client,
        SET_META_CUSTOM_FIELDS,
        { input: { customFields: { metaFbp: "not-a-valid-fbp" } } },
        SetMetaFieldsResponseSchema
      )
    ).rejects.toThrow(/Expected _fbp format/);

    await run(
      shopper.client,
      SET_META_CUSTOM_FIELDS,
      {
        input: {
          customFields: {
            metaFbp: "fb.1.1596403881668.1116446470",
            metaUserAgent: "Mozilla/5.0",
          },
        },
      },
      SetMetaFieldsResponseSchema
    );

    const cleared = await run(
      shopper.client,
      SET_META_CUSTOM_FIELDS,
      {
        input: {
          customFields: {
            metaFbp: null,
            metaFbc: null,
            metaUserAgent: null,
          },
        },
      },
      SetMetaFieldsResponseSchema
    );

    expect(cleared.setOrderCustomFields.__typename).toBe("Order");

    if ("customFields" in cleared.setOrderCustomFields) {
      expect(cleared.setOrderCustomFields.customFields).toEqual({
        metaFbp: null,
        metaFbc: null,
        metaUserAgent: null,
      });
    }

    const transitioned = await transitionTo(shopper, "ArrangingPayment");

    if (!("order" in transitioned)) {
      throw new Error(`Unexpected transition refusal: ${JSON.stringify(transitioned.refusal)}`);
    }

    await new Promise((resolve) => setTimeout(resolve, 400));

    expect(client.eventsFor(transitioned.order.code)).toHaveLength(0);
  });
});
