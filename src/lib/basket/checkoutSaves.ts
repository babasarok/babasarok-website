import {
  PickupPointRefusalReasonSchema,
  type BasketApi,
  type PickupPointRefusalReason,
  type Result,
} from "./api";
import {
  billingAddressInput,
  customerInput,
  hasBillingAddress,
  recipientOf,
  shippingAddressInput,
  valuesFromOrder,
  type AddressValues,
  type BillingValues,
  type ContactValues,
} from "./checkoutValues";
import type { Order, ShippingQuote } from "./schemas";

export type SaveApi = Pick<
  BasketApi,
  | "setCustomer"
  | "setShippingAddress"
  | "setBillingAddress"
  | "unsetBillingAddress"
  | "setShippingMethod"
  | "setOrderPickupPoint"
  | "setOrderCustomFields"
>;

/** How a pickup-point save ended: stored, or refused with the shop API's reason. */
export type PickupPointSave =
  { taken: true; refusal: null } | { taken: false; refusal: PickupPointRefusalReason | null };

const REFUSAL_DETAIL_PREFIX = "SetPickupPointRefusal: ";

/** The refusal reason the shop API folds into the failure detail, null for other failures. */
export function pickupPointRefusal(detail: string): PickupPointRefusalReason | null {
  if (!detail.startsWith(REFUSAL_DETAIL_PREFIX)) {
    return null;
  }

  const parsed = PickupPointRefusalReasonSchema.safeParse(
    detail.slice(REFUSAL_DETAIL_PREFIX.length)
  );

  return parsed.success ? parsed.data : null;
}

/** The live order the saves read and replace — the basket store in the site. */
export interface OrderPort {
  order(): Order | null;
  apply(result: Result<Order>): Result<Order>;
}

export interface CheckoutSaves {
  contact(contact: ContactValues): Promise<void>;
  shipping(address: AddressValues): Promise<void>;
  billing(billing: BillingValues, method: ShippingQuote | undefined): Promise<void>;
  /** Resolves whether the order took the method, so the shown choice can fall back. */
  method(shippingMethodId: string): Promise<boolean>;
  /** Resolves with how the point save ended — it must ride after the method save. */
  pickupPoint(pointId: string): Promise<PickupPointSave>;
  message(message: string): Promise<void>;
  /** Resolves once every queued save has settled. */
  settled(): Promise<void>;
}

/**
 * Saves checkout steps onto the active order one at a time, so each save
 * reads the order the previous one returned. A failed save leaves the order
 * as it was and never rejects: submission re-sends every field.
 */
export function createCheckoutSaves(api: SaveApi, port: OrderPort): CheckoutSaves {
  let queue: Promise<void> = Promise.resolve();

  function enqueue(task: (order: Order) => Promise<void>): Promise<void> {
    queue = queue.then(async () => {
      const order = port.order();

      if (order === null) {
        return;
      }

      await task(order);
    });

    return queue;
  }

  async function apply(call: Promise<Result<Order>>): Promise<boolean> {
    return port.apply(await call).ok;
  }

  return {
    contact: (contact) =>
      enqueue(async () => {
        await apply(api.setCustomer(customerInput(contact)));
      }),
    shipping: (address) =>
      enqueue(async (order) => {
        const values = valuesFromOrder(order);
        const company = order.shippingAddress?.company ?? "";

        await apply(
          api.setShippingAddress(
            shippingAddressInput(address, recipientOf(values.contact), company)
          )
        );
      }),
    billing: (billing, method) =>
      enqueue(async (order) => {
        const billingAddress = billingAddressInput(billing, method);

        if (billingAddress !== null) {
          await apply(api.setBillingAddress(billingAddress));
        } else if (hasBillingAddress(order)) {
          await apply(api.unsetBillingAddress());
        }
      }),
    method: (shippingMethodId) => {
      let taken = false;

      return enqueue(async () => {
        taken = await apply(api.setShippingMethod(shippingMethodId));
      }).then(() => taken);
    },
    pickupPoint: (pointId) => {
      let saved: PickupPointSave = { taken: false, refusal: null };

      return enqueue(async () => {
        const applied = port.apply(await api.setOrderPickupPoint(pointId));

        if (!applied.ok) {
          saved = { taken: false, refusal: pickupPointRefusal(applied.failure.detail) };
          return;
        }

        saved = { taken: true, refusal: null };
      }).then(() => saved);
    },
    message: (message) =>
      enqueue(async () => {
        await apply(api.setOrderCustomFields({ message }));
      }),
    settled: () => queue,
  };
}
