import { VendureEvent } from "@vendure/core";
import type { DemandInstrument } from "../../shared/demand";

/**
 * The moment a buyer's payment-option choice becomes a server-side fact
 * (ADR 0021 §6). Today only the pending-order bank-transfer switch reaches
 * the backend; the event carries the option's own demand instrument, so the
 * invoicing consumer needs no knowledge of which option published it.
 */
export class OrderDemandChosenEvent extends VendureEvent {
  constructor(
    readonly orderCode: string,
    readonly instrument: DemandInstrument
  ) {
    super();
  }
}
