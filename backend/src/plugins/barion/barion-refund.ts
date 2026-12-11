import { z } from "zod";
import { UserInputError } from "@vendure/core";
import { formatMoney } from "../../shared/currency";
import {
  BarionRefundAmountExceedsRemainingError,
  type BarionRefundRequest,
  type BarionRefundResult,
} from "./barion-client";

export interface BarionRefundRow {
  id: number | string;
  paymentId: string;
  orderCode: string;
  amount: number;
  refundedMinorUnits: number;
  currencyCode: string;
}

export interface BarionRefundDeps {
  readRow: (paymentId: string) => Promise<BarionRefundRow | null>;
  callGateway: (request: BarionRefundRequest) => Promise<BarionRefundResult>;
  recordInTransaction: (
    paymentId: string,
    work: (
      lockedRow: BarionRefundRow | null,
      updateRefunded: (nextRefundedMinorUnits: number) => Promise<void>,
      alertOwner: (detail: string) => Promise<void>
    ) => Promise<void>
  ) => Promise<void>;
}

export function barionRemainingRefundMinorUnits(
  paymentAmountMinorUnits: number,
  previouslyRefundedMinorUnits: number
): number {
  return Math.max(0, paymentAmountMinorUnits - previouslyRefundedMinorUnits);
}

export function barionRefundLimitMessage(
  requestedMinorUnits: number,
  remainingMinorUnits: number,
  currencyCode: string
): string {
  return (
    `A kért visszatérítés összege (${formatMoney(requestedMinorUnits, currencyCode, "hu-HU")}) ` +
    `meghaladja a még visszatéríthető összeget (${formatMoney(remainingMinorUnits, currencyCode, "hu-HU")}).`
  );
}

export function unconfirmedBarionRefundDetail(
  row: Pick<BarionRefundRow, "orderCode" | "paymentId" | "currencyCode">,
  requestedMinorUnits: number,
  reportedRefundedMinorUnits: number
): string {
  return (
    `A(z) ${row.orderCode} rendelés ${formatMoney(requestedMinorUnits, row.currencyCode, "hu-HU")} ` +
    `összegű Barion-visszatérítése elküldve (Barion azonosító: ${row.paymentId}), de a Barion ` +
    `állapotlekérdezése még nem igazolta vissza (a Barion által jelentett visszatérített összeg: ` +
    `${formatMoney(reportedRefundedMinorUnits, row.currencyCode, "hu-HU")}). ` +
    `Ellenőrizd a Barion felületén, mielőtt újra próbálkoznál.`
  );
}

export async function executeBarionRefund(
  deps: BarionRefundDeps,
  paymentId: string,
  totalMinorUnits: number
): Promise<void> {
  const row = await deps.readRow(paymentId);

  if (row === null) {
    throw new UserInputError("A Barion-fizetés visszatérítési adatai nem találhatók.");
  }

  const previouslyRefundedMinorUnits = z.number().int().nonnegative().parse(row.refundedMinorUnits);
  const remainingMinorUnits = barionRemainingRefundMinorUnits(
    row.amount,
    previouslyRefundedMinorUnits
  );

  if (totalMinorUnits > remainingMinorUnits) {
    throw new UserInputError(
      barionRefundLimitMessage(totalMinorUnits, remainingMinorUnits, row.currencyCode)
    );
  }

  let result: BarionRefundResult;

  try {
    result = await deps.callGateway({
      paymentId,
      totalMinorUnits,
      currencyCode: row.currencyCode,
    });
  } catch (error) {
    if (error instanceof BarionRefundAmountExceedsRemainingError) {
      throw new UserInputError(
        barionRefundLimitMessage(
          error.requestedMinorUnits,
          error.remainingMinorUnits,
          row.currencyCode
        )
      );
    }

    throw error;
  }

  const reportedRefundedMinorUnits = z
    .number()
    .int()
    .nonnegative()
    .parse(result.refundedMinorUnits);

  await deps.recordInTransaction(paymentId, async (lockedRow, updateRefunded, alertOwner) => {
    if (lockedRow !== null) {
      const nextRefundedMinorUnits = Math.max(
        lockedRow.refundedMinorUnits,
        reportedRefundedMinorUnits
      );

      await updateRefunded(nextRefundedMinorUnits);
    }

    if (!result.confirmed) {
      await alertOwner(
        unconfirmedBarionRefundDetail(row, totalMinorUnits, reportedRefundedMinorUnits)
      );
    }
  });
}
