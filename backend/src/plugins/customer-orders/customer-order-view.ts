import type { PaymentOptionView } from "./order-view";
import type { OrderUpdateView } from "./order-updates";

/** The shop API's `CustomerOrder`, assembled by the service. */
export interface CustomerOrderView {
  code: string;
  state: string;
  currencyCode: string;
  createdAt: string;
  paymentArrangement: "full" | "deposit";
  outstandingAmount: number;
  codRemainderAmount: number | null;
  totals: CustomerOrderTotalsView;
  lines: CustomerOrderLineView[];
  payments: CustomerOrderPaymentView[];
  delivery: CustomerOrderDeliveryView | null;
  billing: CustomerOrderAddressView | null;
  updates: OrderUpdateView[];
  paymentOptions: PaymentOptionView[];
}

export interface CustomerOrderTotalsView {
  subTotal: number;
  shipping: number;
  totalWithTax: number;
  depositAmount: number | null;
}

export interface CustomerOrderLineView {
  id: string;
  productName: string;
  productSlug: string | null;
  quantity: number;
  unitPriceWithTax: number;
  linePriceWithTax: number;
  selections: string | null;
}

export interface CustomerOrderPaymentView {
  id: string;
  amount: number;
  method: string;
  state: string;
  createdAt: string;
}

export interface CustomerOrderAddressView {
  fullName: string;
  streetLine1: string;
  streetLine2: string | null;
  city: string;
  postcode: string;
  country: string;
  phoneNumber: string | null;
}

export interface CustomerOrderDeliveryView {
  method: string;
  trackingUrl: string | null;
  address: CustomerOrderAddressView | null;
}
