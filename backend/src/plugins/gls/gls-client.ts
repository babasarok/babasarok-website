export interface GlsAddress {
  name: string;
  street: string;
  houseNumber?: string;
  houseNumberInfo?: string;
  city: string;
  zipCode: string;
  countryCode: string;
  contactName?: string;
  contactPhone?: string;
  contactEmail?: string;
}

interface GlsCashOnDelivery {
  amount: number;
  reference: string;
  currency: string;
}

export interface GlsParcelRequest {
  clientReference: string;
  content: string;
  pickupAddress: GlsAddress;
  deliveryAddress: GlsAddress;
  /** GLS's business key of the pickup point the parcel is delivered to (PSD service). */
  dropOffPointId?: string;
  cashOnDelivery?: GlsCashOnDelivery;
}

export interface GlsLabel {
  parcelId: number;
  parcelNumber: number;
  pdf: Uint8Array;
}

export interface GlsErrorInfo {
  code: number;
  description: string;
}

export type GlsOperation =
  "createLabel" | "deleteLabel" | "getParcelStatuses" | "getDeliveryPoints";

export interface GlsDeliveryPointOpening {
  /** GLS's numbering: 1 = Monday … 7 = Sunday. */
  dayOfWeek: number;
  open: string;
  breakTime: string | null;
}

export interface GlsDeliveryPoint {
  /** GLS's business key of the point (observed form: "6200-NOGROUPGRP02"). */
  id: string;
  type: "parcel-shop" | "parcel-locker" | "depot";
  name: string;
  street: string;
  houseNumber?: string;
  houseNumberInfo?: string;
  city: string;
  zipCode: string;
  countryCode: string;
  cardPaymentAllowed: boolean;
  codHandler: boolean;
  openingHours: GlsDeliveryPointOpening[];
  latitude: number | null;
  longitude: number | null;
}

export interface GlsDeliveryPoints {
  points: GlsDeliveryPoint[];
  /** The server's LastUpdateTime; send it back on the next call to fetch only the changes since. */
  lastUpdateTime: string | null;
  changed: boolean;
}

export type GlsFailure =
  { kind: "rejected"; errors: GlsErrorInfo[] } | { kind: "unreachable"; reason: string };

export class GlsError extends Error {
  constructor(
    readonly operation: GlsOperation,
    readonly failure: GlsFailure
  ) {
    super(glsErrorMessage(operation, failure));
    this.name = "GlsError";
  }
}

function glsErrorMessage(operation: GlsError["operation"], failure: GlsFailure): string {
  if (failure.kind === "rejected") {
    const details = failure.errors.map((e) => `${e.code}: ${e.description}`).join("; ");
    return `GLS rejected ${operation} (${details})`;
  }

  if (operation === "createLabel") {
    return `GLS did not answer createLabel (${failure.reason}); the parcel may still have been created — check MyGLS before trying again`;
  }

  return `GLS did not answer ${operation} (${failure.reason})`;
}

export interface GlsParcelStatus {
  /** GLS's status code as a string (e.g. "1" handed over, "5" delivered). */
  code: string;
  /** Epoch milliseconds, or null when GLS's date cannot be parsed. */
  date: number | null;
  description: string;
}

export interface GlsParcelStatuses {
  parcelNumber: number;
  clientReference: string | null;
  statuses: GlsParcelStatus[];
}

/** A per-parcel error of a status call; `parcelIds`/`clientReferences` name the affected parcels. */
export interface GlsStatusError {
  code: number;
  description: string;
  parcelIds: number[];
  clientReferences: string[];
}

/**
 * GLS creates a new parcel on every `createLabel` call, even for a repeated
 * `clientReference`, and hands out the label PDF only in that call's result.
 */
export interface GlsClient {
  createLabel(parcel: GlsParcelRequest): Promise<GlsLabel>;
  deleteLabel(parcelId: number): Promise<void>;
  /** One `GetParcelListStatuses` call: at most 100 parcel numbers. */
  getParcelStatuses(
    parcelNumbers: readonly number[]
  ): Promise<{ parcels: GlsParcelStatuses[]; errors: GlsStatusError[] }>;

  /** One `GetDeliveryPoints` call; without a LastUpdateTime it returns the country's full list. */
  getDeliveryPoints(countryCode: string, lastUpdateTime?: string): Promise<GlsDeliveryPoints>;
}
