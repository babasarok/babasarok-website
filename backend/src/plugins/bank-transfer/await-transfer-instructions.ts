import { setTimeout as sleep } from "node:timers/promises";
import type { TransferInstructions } from "./transfer-instructions";

const DIJBEKERO_WAIT_MS = 60_000;
const DIJBEKERO_POLL_MS = 500;

/**
 * The loaded instructions once they carry the díjbekérő's number, or the
 * last load when the wait runs out.
 */
export async function awaitTransferInstructions(
  load: () => Promise<TransferInstructions | null>,
  waitMs = DIJBEKERO_WAIT_MS,
  pollMs = DIJBEKERO_POLL_MS
): Promise<TransferInstructions | null> {
  const deadline = Date.now() + waitMs;
  let instructions = await load();

  while (instructions?.reference === null && Date.now() < deadline) {
    await sleep(pollMs);
    instructions = await load();
  }

  return instructions;
}
