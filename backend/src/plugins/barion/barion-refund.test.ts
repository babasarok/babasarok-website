import { describe, expect, it } from "vitest";
import { BarionRefundAmountExceedsRemainingError, type BarionRefundResult } from "./barion-client";
import {
  barionRefundLimitMessage,
  barionRemainingRefundMinorUnits,
  executeBarionRefund,
  type BarionRefundDeps,
  type BarionRefundRow,
} from "./barion-refund";

function row(overrides: Partial<BarionRefundRow> = {}): BarionRefundRow {
  return {
    id: 42,
    paymentId: "barion-guid-1",
    orderCode: "ORD-123",
    amount: 20_000,
    refundedMinorUnits: 0,
    currencyCode: "HUF",
    ...overrides,
  };
}

function harness(options: {
  initialRow: BarionRefundRow | null;
  gatewayResult?: BarionRefundResult;
  gatewayError?: Error;
}): {
  events: string[];
  updatedValues: number[];
  alerts: string[];
  gatewayInsideTransaction: () => boolean;
  deps: BarionRefundDeps;
} {
  const events: string[] = [];
  const updatedValues: number[] = [];
  const alerts: string[] = [];
  let inTransaction = false;
  let gatewayInsideTransaction = false;

  return {
    events,
    updatedValues,
    alerts,
    gatewayInsideTransaction: () => gatewayInsideTransaction,
    deps: {
      readRow: async () => {
        events.push("db:read");
        return options.initialRow;
      },
      callGateway: async () => {
        gatewayInsideTransaction = inTransaction;
        events.push("gateway:refund");

        if (options.gatewayError !== undefined) {
          throw options.gatewayError;
        }

        return options.gatewayResult ?? { refundedMinorUnits: 0, confirmed: true };
      },
      recordInTransaction: async (
        _paymentId: string,
        work: (
          lockedRow: BarionRefundRow | null,
          updateRefunded: (nextRefundedMinorUnits: number) => Promise<void>,
          alertOwner: (detail: string) => Promise<void>
        ) => Promise<void>
      ) => {
        inTransaction = true;
        events.push("tx:start");

        try {
          await work(
            options.initialRow,
            async (nextRefundedMinorUnits) => {
              updatedValues.push(nextRefundedMinorUnits);
              events.push("db:update");
            },
            async (detail) => {
              alerts.push(detail);
              events.push("owner:alert");
            }
          );
        } finally {
          events.push("tx:end");
          inTransaction = false;
        }
      },
    },
  };
}

describe("barionRefundLimitMessage", () => {
  it("explains the chosen and remaining amounts in Hungarian", () => {
    expect(barionRefundLimitMessage(1500, 1499, "EUR")).toBe(
      "A kért visszatérítés összege (15,00\u00A0EUR) meghaladja a még visszatéríthető összeget (14,99\u00A0EUR)."
    );
  });

  it("clamps the remaining refundable amount at zero", () => {
    expect(barionRemainingRefundMinorUnits(1999, 500)).toBe(1499);
    expect(barionRemainingRefundMinorUnits(1999, 2500)).toBe(0);
  });
});

describe("executeBarionRefund", () => {
  it("calls the gateway outside the write transaction and records confirmed refunds", async () => {
    const run = harness({
      initialRow: row({ amount: 20_000, refundedMinorUnits: 0 }),
      gatewayResult: { refundedMinorUnits: 12_000, confirmed: true },
    });

    await executeBarionRefund(run.deps, "barion-guid-1", 12_000);

    expect(run.gatewayInsideTransaction()).toBe(false);
    expect(run.events).toEqual(["db:read", "gateway:refund", "tx:start", "db:update", "tx:end"]);
    expect(run.updatedValues).toEqual([12_000]);
    expect(run.alerts).toHaveLength(0);
  });

  it("records what Barion reports and alerts the owner without throwing when unconfirmed", async () => {
    const run = harness({
      initialRow: row({ amount: 20_000, refundedMinorUnits: 5000 }),
      gatewayResult: { refundedMinorUnits: 8000, confirmed: false },
    });

    await executeBarionRefund(run.deps, "barion-guid-1", 10_000);

    expect(run.gatewayInsideTransaction()).toBe(false);
    expect(run.updatedValues).toEqual([8000]);
    expect(run.alerts).toHaveLength(1);
    expect(run.alerts[0]).toContain("ORD-123");
    expect(run.alerts[0]).toContain("barion-guid-1");
  });

  it("does not regress refundedMinorUnits when an unconfirmed refund reports zero", async () => {
    const run = harness({
      initialRow: row({ amount: 20_000, refundedMinorUnits: 5000 }),
      gatewayResult: { refundedMinorUnits: 0, confirmed: false },
    });

    await executeBarionRefund(run.deps, "barion-guid-1", 10_000);

    expect(run.updatedValues).toEqual([5000]);
    expect(run.alerts).toHaveLength(1);
  });

  it("rejects before calling the gateway when the requested amount exceeds remaining", async () => {
    const run = harness({
      initialRow: row({ amount: 20_000, refundedMinorUnits: 15_000 }),
      gatewayResult: { refundedMinorUnits: 20_000, confirmed: true },
    });

    await expect(executeBarionRefund(run.deps, "barion-guid-1", 6000)).rejects.toThrow(
      "meghaladja a még visszatéríthető összeget"
    );
    expect(run.events).toEqual(["db:read"]);
  });

  it("maps gateway remaining-amount rejections to a Hungarian UserInputError", async () => {
    const run = harness({
      initialRow: row({ amount: 20_000, refundedMinorUnits: 0 }),
      gatewayError: new BarionRefundAmountExceedsRemainingError(10_000, 5000),
    });

    await expect(executeBarionRefund(run.deps, "barion-guid-1", 10_000)).rejects.toThrow(
      "meghaladja a még visszatéríthető összeget"
    );
    expect(run.updatedValues).toHaveLength(0);
  });
});
