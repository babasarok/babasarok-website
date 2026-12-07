import { describe, expect, it } from "vitest";
import { awaitTransferInstructions } from "./await-transfer-instructions";
import type { TransferInstructions } from "./transfer-instructions";

const BEFORE = instructions(null);
const ISSUED = instructions("D-BABW-46");

function instructions(reference: string | null): TransferInstructions {
  return {
    beneficiary: "Koncsolné Halmi Noémi Mária",
    accountNumber: "10300002-10714839-49010016",
    iban: null,
    swift: null,
    amount: 10_000,
    currencyCode: "HUF",
    reference,
    deadline: "2026-12-10",
  };
}

describe("awaitTransferInstructions", () => {
  it("keeps loading until the díjbekérő's number arrives", async () => {
    const loads = [BEFORE, ISSUED];
    const load = (): Promise<TransferInstructions | null> =>
      Promise.resolve(loads.shift() ?? ISSUED);

    expect(await awaitTransferInstructions(load, 5000, 1)).toEqual(ISSUED);
  });

  it("hands back the instructions without a reference when the wait runs out", async () => {
    const load = (): Promise<TransferInstructions | null> => Promise.resolve(BEFORE);

    expect(await awaitTransferInstructions(load, 30, 1)).toEqual(BEFORE);
  });

  it("hands back a missing channel without polling", async () => {
    let loads = 0;
    const load = (): Promise<null> => {
      loads += 1;

      return Promise.resolve(null);
    };

    expect(await awaitTransferInstructions(load, 5000, 1)).toBeNull();
    expect(loads).toBe(1);
  });
});
