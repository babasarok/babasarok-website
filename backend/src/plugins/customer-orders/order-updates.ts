/**
 * The order page's updates feed (docs/specs/customer-order-page.md): dated
 * entries with a kind, a coded messageCode the site's dictionaries word per
 * locale (ADR 0015), optional message arguments and an optional tracking
 * link. Private owner notes never enter it — the service queries public
 * notes only.
 */
export interface StateTransitionEntry {
  createdAt: Date;
  from: string;
  to: string;
}

export interface PublicNoteEntry {
  createdAt: Date;
  note: string;
}

export interface PaymentEntry {
  createdAt: Date;
  method: string;
  amount: number;
  state: string;
  refunds: { createdAt: Date; total: number; state: string }[];
}

export interface ModificationEntry {
  createdAt: Date;
  priceChange: number;
}

export interface ParcelEntry {
  createdAt: Date;
  parcelNumber: string;
  arrivalNotifiedAt: Date | null;
}

export interface OrderUpdatesInput {
  transitions: StateTransitionEntry[];
  publicNotes: PublicNoteEntry[];
  payments: PaymentEntry[];
  modifications: ModificationEntry[];
  parcels: ParcelEntry[];
}

export interface OrderUpdateView {
  date: string;
  kind: "state" | "payment" | "modification" | "shipping" | "note";
  messageCode: string;
  messageArgs: string | null;
  trackingUrl: string | null;
}

/** The GLS parcel's public tracking page (matches the GLS emails' link). */
export function glsTrackingUrl(parcelNumber: string): string {
  return `https://gls-group.eu/HU/en/parcel-tracking?match=${encodeURIComponent(parcelNumber)}`;
}

export function orderUpdates(input: OrderUpdatesInput, currencyCode: string): OrderUpdateView[] {
  const updates: OrderUpdateView[] = [];

  for (const transition of input.transitions) {
    updates.push({
      date: transition.createdAt.toISOString(),
      kind: "state",
      messageCode: `state.${transition.to}`,
      messageArgs: JSON.stringify({ from: transition.from, to: transition.to }),
      trackingUrl: null,
    });
  }

  for (const payment of input.payments) {
    updates.push({
      date: payment.createdAt.toISOString(),
      kind: "payment",
      messageCode: `payment.${payment.method}`,
      messageArgs: JSON.stringify({
        amount: payment.amount,
        currencyCode,
        paymentState: payment.state,
      }),
      trackingUrl: null,
    });

    for (const refund of payment.refunds) {
      updates.push({
        date: refund.createdAt.toISOString(),
        kind: "payment",
        messageCode: "payment.refund",
        messageArgs: JSON.stringify({
          amount: refund.total,
          currencyCode,
          refundState: refund.state,
        }),
        trackingUrl: null,
      });
    }
  }

  for (const modification of input.modifications) {
    if (modification.priceChange === 0) {
      continue;
    }

    updates.push({
      date: modification.createdAt.toISOString(),
      kind: "modification",
      messageCode: modification.priceChange > 0 ? "modification.increase" : "modification.decrease",
      messageArgs: JSON.stringify({ priceChange: modification.priceChange, currencyCode }),
      trackingUrl: null,
    });
  }

  for (const parcel of input.parcels) {
    updates.push({
      date: parcel.createdAt.toISOString(),
      kind: "shipping",
      messageCode: "shipping.created",
      messageArgs: null,
      trackingUrl: glsTrackingUrl(parcel.parcelNumber),
    });

    if (parcel.arrivalNotifiedAt !== null) {
      updates.push({
        date: parcel.arrivalNotifiedAt.toISOString(),
        kind: "shipping",
        messageCode: "shipping.arrived",
        messageArgs: null,
        trackingUrl: glsTrackingUrl(parcel.parcelNumber),
      });
    }
  }

  for (const note of input.publicNotes) {
    updates.push({
      date: note.createdAt.toISOString(),
      kind: "note",
      messageCode: "note.public",
      messageArgs: JSON.stringify({ note: note.note }),
      trackingUrl: null,
    });
  }

  return updates.toSorted((a, b) => a.date.localeCompare(b.date));
}
