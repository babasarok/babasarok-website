import { describe, expect, it } from "vitest";
import { glsTrackingUrl, orderUpdates, type OrderUpdatesInput } from "./order-updates";

const T0 = new Date("2026-12-01T08:00:00Z");
const T1 = new Date("2026-12-02T09:00:00Z");
const T2 = new Date("2026-12-03T10:00:00Z");

function input(overrides: Partial<OrderUpdatesInput> = {}): OrderUpdatesInput {
  return {
    transitions: [],
    publicNotes: [],
    payments: [],
    modifications: [],
    parcels: [],
    ...overrides,
  };
}

describe("the order's updates feed", () => {
  it("codes the state timeline with its transition arguments", () => {
    const updates = orderUpdates(
      input({ transitions: [{ createdAt: T1, from: "ArrangingPayment", to: "DepositPaid" }] }),
      "HUF"
    );

    expect(updates).toEqual([
      {
        date: T1.toISOString(),
        kind: "state",
        messageCode: "state.DepositPaid",
        messageArgs: JSON.stringify({ from: "ArrangingPayment", to: "DepositPaid" }),
        trackingUrl: null,
      },
    ]);
  });

  it("codes payments by method and refunds separately", () => {
    const updates = orderUpdates(
      input({
        payments: [
          {
            createdAt: T1,
            method: "barion",
            amount: 9000,
            state: "Settled",
            refunds: [{ createdAt: T2, total: 1500, state: "Settled" }],
          },
        ],
      }),
      "HUF"
    );

    expect(updates.map((update) => update.messageCode)).toEqual([
      "payment.barion",
      "payment.refund",
    ]);
    expect(JSON.parse(updates[0]?.messageArgs ?? "{}")).toEqual({
      amount: 9000,
      currencyCode: "HUF",
      paymentState: "Settled",
    });
    expect(JSON.parse(updates[1]?.messageArgs ?? "{}")).toEqual({
      amount: 1500,
      currencyCode: "HUF",
      refundState: "Settled",
    });
  });

  it("codes modifications by direction and skips a no-op one", () => {
    const updates = orderUpdates(
      input({
        modifications: [
          { createdAt: T1, priceChange: 1200 },
          { createdAt: T1, priceChange: -800 },
          { createdAt: T1, priceChange: 0 },
        ],
      }),
      "HUF"
    );

    expect(updates.map((update) => update.messageCode)).toEqual([
      "modification.increase",
      "modification.decrease",
    ]);
    expect(JSON.parse(updates[0]?.messageArgs ?? "{}")).toEqual({
      priceChange: 1200,
      currencyCode: "HUF",
    });
  });

  it("carries the tracking link on the shipping entries, arrival included once notified", () => {
    const updates = orderUpdates(
      input({ parcels: [{ createdAt: T1, parcelNumber: "GLS123", arrivalNotifiedAt: T2 }] }),
      "HUF"
    );

    expect(updates).toHaveLength(2);
    expect(updates[0]).toMatchObject({
      kind: "shipping",
      messageCode: "shipping.created",
      messageArgs: null,
      trackingUrl: glsTrackingUrl("GLS123"),
    });
    expect(updates[1]).toMatchObject({
      kind: "shipping",
      messageCode: "shipping.arrived",
      trackingUrl: glsTrackingUrl("GLS123"),
    });
  });

  it("carries public notes only, as arguments", () => {
    const updates = orderUpdates(
      input({ publicNotes: [{ createdAt: T1, note: "Csomag futóban" }] }),
      "HUF"
    );

    expect(updates).toEqual([
      {
        date: T1.toISOString(),
        kind: "note",
        messageCode: "note.public",
        messageArgs: JSON.stringify({ note: "Csomag futóban" }),
        trackingUrl: null,
      },
    ]);
  });

  it("sorts the mixed feed by date, oldest first", () => {
    const updates = orderUpdates(
      input({
        transitions: [{ createdAt: T1, from: "DepositPaid", to: "Shipped" }],
        parcels: [{ createdAt: T0, parcelNumber: "GLS9", arrivalNotifiedAt: null }],
        publicNotes: [{ createdAt: T2, note: "kész" }],
      }),
      "HUF"
    );

    expect(updates.map((update) => update.kind)).toEqual(["shipping", "state", "note"]);
    const dates = updates.map((update) => update.date);

    expect(dates).toEqual(dates.toSorted());
  });
});
