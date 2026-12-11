import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { z } from "zod";
import {
  GlsError,
  type GlsAddress,
  type GlsClient,
  type GlsDeliveryPoint,
  type GlsErrorInfo,
  type GlsLabel,
  type GlsParcelRequest,
  type GlsParcelStatuses,
  type GlsStatusError,
} from "./gls-client";

export type MyGlsEnvironment = "live" | "test";

export type MyGlsCountry = "HU";

export const LABEL_FORMATS = ["A4_2x2", "A4_4x1", "Thermo"] as const;

export type LabelFormat = (typeof LABEL_FORMATS)[number];

export interface MyGlsCredentials {
  username: string;
  password: string;
  clientNumber: number;
}

export interface MyGlsClientOptions {
  environment: MyGlsEnvironment;
  country: MyGlsCountry;
  credentials: MyGlsCredentials;
  labelFormat: LabelFormat;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

const WEBSHOP_ENGINE = "Vendure";

/** The MyGLS service code of the pickup-point (csomagpont) delivery. */
const PSD_SERVICE_CODE = "PSD";

const DEFAULT_TIMEOUT_MS = 30_000;

const ErrorInfoSchema = z.object({
  ErrorCode: z.number().int(),
  ErrorDescription: z.string().nullable(),
});

const ErrorListSchema = z
  .array(ErrorInfoSchema)
  .nullish()
  .transform((list) => list ?? []);

const PrintLabelsResponseSchema = z.object({
  Labels: z.array(z.number().int().min(0).max(255)).nullable(),
  PrintLabelsErrorList: ErrorListSchema,
  PrintLabelsInfoList: z
    .array(
      z.object({
        ClientReference: z.string().nullable(),
        ParcelId: z.number().int(),
        ParcelNumber: z.number().int(),
      })
    )
    .nullish()
    .transform((list) => list ?? []),
});

const DeleteLabelsResponseSchema = z.object({
  DeleteLabelsErrorList: ErrorListSchema,
  SuccessfullyDeletedList: z
    .array(z.object({ ParcelId: z.number().int() }))
    .nullish()
    .transform((list) => list ?? []),
});

const ParcelStatusSchema = z.object({
  StatusCode: z.string(),
  StatusDate: z.string(),
  StatusDescription: z
    .string()
    .nullish()
    .transform((value) => value ?? ""),
});

const ParcelStatusesSchema = z.object({
  ParcelNumber: z.number().int(),
  ClientReference: z
    .string()
    .nullish()
    .transform((value) => value ?? null),
  ParcelStatusList: z
    .array(ParcelStatusSchema)
    .nullish()
    .transform((list) => list ?? []),
});

const StatusErrorSchema = z.object({
  ErrorCode: z.number().int(),
  ErrorDescription: z
    .string()
    .nullish()
    .transform((value) => value ?? ""),
  ClientReferenceList: z
    .array(z.string())
    .nullish()
    .transform((list) => list ?? []),
  ParcelIdList: z
    .array(z.number().int())
    .nullish()
    .transform((list) => list ?? []),
});

const GetParcelListStatusesResponseSchema = z.object({
  GetParcelListStatusesErrors: z
    .array(StatusErrorSchema)
    .nullish()
    .transform((list) => list ?? []),
  ParcelList: z
    .array(ParcelStatusesSchema)
    .nullish()
    .transform((list) => list ?? []),
});

const DataBytesSchema = z
  .union([z.string(), z.array(z.number().int().min(0).max(255))])
  .nullish()
  .transform((value) => value ?? null);

const GetDeliveryPointsResponseSchema = z.object({
  ErrorCode: z.number().int(),
  ErrorDescription: z
    .string()
    .nullish()
    .transform((value) => value ?? ""),
  IsChanged: z
    .boolean()
    .nullish()
    .transform((value) => value ?? false),
  LastUpdateTime: z
    .string()
    .nullish()
    .transform((value) => value ?? null),
  Data: DataBytesSchema,
});

const DeliveryPointOpeningSchema = z.object({
  DayOfWeek: z.number().int(),
  Open: z
    .string()
    .nullish()
    .transform((value) => value ?? ""),
  Break: z
    .string()
    .nullish()
    .transform((value) => value ?? null),
});

const DeliveryPointAddressSchema = z.object({
  Name: z
    .string()
    .nullish()
    .transform((value) => value ?? ""),
  Street: z
    .string()
    .nullish()
    .transform((value) => value ?? ""),
  HouseNumber: z
    .string()
    .nullish()
    .transform((value) => value ?? null),
  HouseNumberInfo: z
    .string()
    .nullish()
    .transform((value) => value ?? null),
  City: z
    .string()
    .nullish()
    .transform((value) => value ?? ""),
  ZipCode: z
    .string()
    .nullish()
    .transform((value) => value ?? ""),
  CountryIsoCode: z
    .string()
    .nullish()
    .transform((value) => value ?? ""),
  ContactName: z
    .string()
    .nullish()
    .transform((value) => value ?? null),
  ContactPhone: z
    .string()
    .nullish()
    .transform((value) => value ?? null),
  ContactEmail: z
    .string()
    .nullish()
    .transform((value) => value ?? null),
});

const DecimalSchema = z
  .union([z.number(), z.string()])
  .nullish()
  .transform((value) => parseDecimal(value));

const DeliveryPointSchema = z.object({
  /** The doc types the id as an int; the real API sends a business-key string. */
  Id: z.union([z.string(), z.number()]).transform((value) => value.toString()),
  Address: DeliveryPointAddressSchema,
  Latitude: DecimalSchema,
  Longitude: DecimalSchema,
  DeliveryPointType: z.number().int().nullish(),
  CardPaymentAllowed: z
    .boolean()
    .nullish()
    .transform((value) => value ?? false),
  CodHandler: z
    .boolean()
    .nullish()
    .transform((value) => value ?? false),
  IsActive: z
    .boolean()
    .nullish()
    .transform((value) => value ?? true),
  DeliveryPointOpeningList: z
    .array(DeliveryPointOpeningSchema)
    .nullish()
    .transform((list) => list ?? []),
});

const DeliveryPointListSchema = z
  .array(DeliveryPointSchema)
  .nullish()
  .transform((list) => list ?? []);

const PDF_MAGIC = new TextEncoder().encode("%PDF-");

function myGlsHost(environment: MyGlsEnvironment, country: MyGlsCountry): string {
  const host = environment === "test" ? "api.test.mygls" : "api.mygls";
  return `${host}.${country.toLowerCase()}`;
}

export function myGlsBaseUrl(environment: MyGlsEnvironment, country: MyGlsCountry): string {
  return `https://${myGlsHost(environment, country)}/ParcelService.svc/json/`;
}

export function myGlsMasterDataBaseUrl(
  environment: MyGlsEnvironment,
  country: MyGlsCountry
): string {
  return `https://${myGlsHost(environment, country)}/MasterDataService.svc/json/`;
}

export function passwordDigest(password: string): number[] {
  return Array.from(createHash("sha512").update(password, "utf8").digest());
}

export function createMyGlsClient(options: MyGlsClientOptions): GlsClient {
  const parcelUrl = myGlsBaseUrl(options.environment, options.country);
  const masterDataUrl = myGlsMasterDataBaseUrl(options.environment, options.country);
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const auth = {
    Username: options.credentials.username,
    Password: passwordDigest(options.credentials.password),
  };

  async function post<S extends z.ZodType>(
    operation: GlsError["operation"],
    url: string,
    body: Record<string, unknown>,
    schema: S
  ): Promise<z.output<S>> {
    let response: Response;

    try {
      response = await doFetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...auth, ...body }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new GlsError(operation, { kind: "unreachable", reason: errorText(error) });
    }

    if (!response.ok) {
      throw new GlsError(operation, { kind: "unreachable", reason: `HTTP ${response.status}` });
    }

    let json: unknown;

    try {
      json = await response.json();
    } catch (error) {
      throw new GlsError(operation, { kind: "unreachable", reason: errorText(error) });
    }

    const parsed = schema.safeParse(json);

    if (!parsed.success) {
      throw new GlsError(operation, {
        kind: "unreachable",
        reason: `unexpected ${url} response: ${parsed.error.message}`,
      });
    }

    return parsed.data;
  }

  return {
    async createLabel(parcel: GlsParcelRequest): Promise<GlsLabel> {
      const response = await post(
        "createLabel",
        parcelUrl + "PrintLabels",
        {
          ParcelList: [wireParcel(parcel, options.credentials.clientNumber)],
          TypeOfPrinter: options.labelFormat,
          PrintPosition: 1,
          ShowPrintDialog: false,
          WebshopEngine: WEBSHOP_ENGINE,
        },
        PrintLabelsResponseSchema
      );

      if (response.PrintLabelsErrorList.length > 0) {
        throw new GlsError("createLabel", {
          kind: "rejected",
          errors: response.PrintLabelsErrorList.map(errorInfo),
        });
      }

      const infos = response.PrintLabelsInfoList;

      if (infos.length !== 1) {
        throw new GlsError("createLabel", {
          kind: "unreachable",
          reason: `expected one parcel, got ${infos.length}`,
        });
      }

      const info = infos[0];

      const pdf = Uint8Array.from(response.Labels ?? []);

      if (!isPdf(pdf)) {
        throw new GlsError("createLabel", {
          kind: "unreachable",
          reason: `parcel ${info.ParcelNumber} was created but no PDF label came back`,
        });
      }

      return { parcelId: info.ParcelId, parcelNumber: info.ParcelNumber, pdf };
    },

    async deleteLabel(parcelId: number): Promise<void> {
      const response = await post(
        "deleteLabel",
        parcelUrl + "DeleteLabels",
        { ParcelIdList: [parcelId] },
        DeleteLabelsResponseSchema
      );

      if (response.DeleteLabelsErrorList.length > 0) {
        throw new GlsError("deleteLabel", {
          kind: "rejected",
          errors: response.DeleteLabelsErrorList.map(errorInfo),
        });
      }

      if (!response.SuccessfullyDeletedList.some((d) => d.ParcelId === parcelId)) {
        throw new GlsError("deleteLabel", {
          kind: "unreachable",
          reason: `parcel ${parcelId} missing from the deleted list`,
        });
      }
    },

    async getParcelStatuses(parcelNumbers) {
      const response = await post(
        "getParcelStatuses",
        parcelUrl + "GetParcelListStatuses",
        // The status language is the account's country — "HU" is a valid
        // LanguageIsoCode (MyGLS API doc: HR, CS, HU, RO, SK, SL).
        { ParcelNumberList: [...parcelNumbers], LanguageIsoCode: options.country },
        GetParcelListStatusesResponseSchema
      );

      return {
        parcels: response.ParcelList.map(wireStatuses),
        errors: response.GetParcelListStatusesErrors.map(wireStatusError),
      };
    },

    async getDeliveryPoints(countryCode, lastUpdateTime) {
      const body: Record<string, unknown> = { CountryIsoCode: countryCode };

      if (lastUpdateTime !== undefined) {
        body.LastUpdateTime = lastUpdateTime;
      }

      const response = await post(
        "getDeliveryPoints",
        masterDataUrl + "GetDeliveryPoints",
        body,
        GetDeliveryPointsResponseSchema
      );

      if (response.ErrorCode !== 0) {
        throw new GlsError("getDeliveryPoints", {
          kind: "rejected",
          errors: [{ code: response.ErrorCode, description: response.ErrorDescription }],
        });
      }

      return {
        points: parseDeliveryPoints(response.Data),
        lastUpdateTime: response.LastUpdateTime,
        changed: response.IsChanged,
      };
    },
  };
}

interface WireAddress {
  Name: string;
  Street: string;
  HouseNumber?: string;
  HouseNumberInfo?: string;
  City: string;
  ZipCode: string;
  CountryIsoCode: string;
  ContactName?: string;
  ContactPhone?: string;
  ContactEmail?: string;
}

/** The MyGLS `Service` entry; only the pickup-point (PSD) service is composed today. */
interface WireService {
  Code: string;
  /** The point's GLS business key, e.g. "6200-NOGROUPGRP02". */
  PSDParameter: { StringValue: string };
}

interface WireParcel {
  ClientNumber: number;
  ClientReference: string;
  Count: 1;
  Content: string;
  PickupAddress: WireAddress;
  DeliveryAddress: WireAddress;
  ServiceList?: WireService[];
  CODAmount?: number;
  CODReference?: string;
  CODCurrency?: string;
}

function wireParcel(parcel: GlsParcelRequest, clientNumber: number): WireParcel {
  const wire: WireParcel = {
    ClientNumber: clientNumber,
    ClientReference: parcel.clientReference,
    Count: 1,
    Content: parcel.content,
    PickupAddress: wireAddress(parcel.pickupAddress),
    DeliveryAddress: wireAddress(parcel.deliveryAddress),
    ...pickupPointService(parcel.dropOffPointId),
  };

  if (!parcel.cashOnDelivery) {
    return wire;
  }

  return {
    ...wire,
    CODAmount: parcel.cashOnDelivery.amount,
    CODReference: parcel.cashOnDelivery.reference,
    CODCurrency: parcel.cashOnDelivery.currency,
  };
}

function pickupPointService(dropOffPointId: string | undefined): Pick<WireParcel, "ServiceList"> {
  if (dropOffPointId === undefined) {
    return {};
  }

  return {
    ServiceList: [{ Code: PSD_SERVICE_CODE, PSDParameter: { StringValue: dropOffPointId } }],
  };
}

function wireAddress(address: GlsAddress): WireAddress {
  return {
    Name: address.name,
    Street: address.street,
    HouseNumber: address.houseNumber,
    HouseNumberInfo: address.houseNumberInfo,
    City: address.city,
    ZipCode: address.zipCode,
    CountryIsoCode: address.countryCode,
    ContactName: address.contactName,
    ContactPhone: address.contactPhone,
    ContactEmail: address.contactEmail,
  };
}

function errorInfo(error: z.output<typeof ErrorInfoSchema>): GlsErrorInfo {
  return { code: error.ErrorCode, description: error.ErrorDescription ?? "" };
}

function wireStatuses(parcel: z.output<typeof ParcelStatusesSchema>): GlsParcelStatuses {
  return {
    parcelNumber: parcel.ParcelNumber,
    clientReference: parcel.ClientReference,
    statuses: parcel.ParcelStatusList.map((status) => ({
      code: status.StatusCode,
      date: parseStatusDate(status.StatusDate),
      description: status.StatusDescription,
    })),
  };
}

function wireStatusError(error: z.output<typeof StatusErrorSchema>): GlsStatusError {
  return {
    code: error.ErrorCode,
    description: error.ErrorDescription,
    parcelIds: error.ParcelIdList,
    clientReferences: error.ClientReferenceList,
  };
}

/** WCF serializes a Decimal as a JSON number or a string; an unparseable value is no coordinate. */
function parseDecimal(value: number | string | null | undefined): number | null {
  if (typeof value === "number") {
    return value;
  }

  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);

    if (!Number.isNaN(parsed)) {
      return parsed;
    }
  }

  return null;
}

function deliveryPointType(code: number | null | undefined): GlsDeliveryPoint["type"] | null {
  if (code === 1) {
    return "parcel-shop";
  }

  if (code === 2) {
    return "parcel-locker";
  }

  if (code === 3) {
    return "depot";
  }

  return null;
}

function wireDeliveryPoint(point: z.output<typeof DeliveryPointSchema>): GlsDeliveryPoint | null {
  const type = deliveryPointType(point.DeliveryPointType);

  if (!point.IsActive || type === null) {
    return null;
  }

  return {
    id: point.Id,
    type,
    name: point.Address.Name,
    street: point.Address.Street,
    houseNumber: point.Address.HouseNumber ?? undefined,
    houseNumberInfo: point.Address.HouseNumberInfo ?? undefined,
    city: point.Address.City,
    zipCode: point.Address.ZipCode,
    countryCode: point.Address.CountryIsoCode,
    cardPaymentAllowed: point.CardPaymentAllowed,
    codHandler: point.CodHandler,
    openingHours: point.DeliveryPointOpeningList.map((opening) => ({
      dayOfWeek: opening.DayOfWeek,
      open: opening.Open,
      breakTime: opening.Break,
    })),
    latitude: point.Latitude,
    longitude: point.Longitude,
  };
}

/** The Data byte list (WCF's base64 string or number array) gunzips to the point-list JSON. */
function deliveryPointJson(data: string | number[]): unknown {
  const bytes = typeof data === "string" ? Buffer.from(data, "base64") : Buffer.from(data);

  try {
    return JSON.parse(gunzipSync(bytes).toString("utf8"));
  } catch (error) {
    throw new GlsError("getDeliveryPoints", {
      kind: "unreachable",
      reason: `unreadable GetDeliveryPoints payload: ${errorText(error)}`,
    });
  }
}

function parseDeliveryPoints(data: string | number[] | null): GlsDeliveryPoint[] {
  if (data === null) {
    return [];
  }

  const parsed = DeliveryPointListSchema.safeParse(deliveryPointJson(data));

  if (!parsed.success) {
    throw new GlsError("getDeliveryPoints", {
      kind: "unreachable",
      reason: `unexpected GetDeliveryPoints payload: ${parsed.error.message}`,
    });
  }

  return parsed.data.map(wireDeliveryPoint).filter((point) => point !== null);
}

/** WCF JSON dates (`/Date(1585663200000+0100)/`) and ISO strings both occur in GLS APIs. */
function parseStatusDate(value: string): number | null {
  const wcf = /^\/Date\((-?\d+)/.exec(value);

  if (wcf) {
    return Number(wcf[1]);
  }

  const iso = Date.parse(value);
  return Number.isNaN(iso) ? null : iso;
}

function isPdf(bytes: Uint8Array): boolean {
  return PDF_MAGIC.every((byte, i) => bytes[i] === byte);
}

function errorText(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}
