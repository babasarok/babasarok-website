import {
  GlsError,
  type GlsClient,
  type GlsDeliveryPoint,
  type GlsDeliveryPointOpening,
  type GlsDeliveryPoints,
  type GlsLabel,
  type GlsParcelRequest,
  type GlsParcelStatus,
  type GlsParcelStatuses,
  type GlsStatusError,
} from "./gls-client";

export interface FakeParcel {
  parcelId: number;
  parcelNumber: number;
  request: GlsParcelRequest;
}

const PARCEL_ID_BASE = 1_000_000_000;

const PARCEL_NUMBER_BASE = 90_000_000_000;

const BOOT_OFFSET_RANGE = 1_000_000_000;

const FAKE_LAST_UPDATE_TIME = "2026-01-01T00:00:00Z";

const roundTheClock: GlsDeliveryPointOpening[] = [1, 2, 3, 4, 5, 6, 7].map(
  (dayOfWeek): GlsDeliveryPointOpening => ({
    dayOfWeek,
    open: "00:00-24:00",
    breakTime: null,
  })
);

const retailHours = (
  weekday: string,
  saturday: string,
  sunday: string,
  breakTime: string | null
): GlsDeliveryPointOpening[] => [
  { dayOfWeek: 1, open: weekday, breakTime },
  { dayOfWeek: 2, open: weekday, breakTime },
  { dayOfWeek: 3, open: weekday, breakTime },
  { dayOfWeek: 4, open: weekday, breakTime },
  { dayOfWeek: 5, open: weekday, breakTime },
  { dayOfWeek: 6, open: saturday, breakTime: null },
  { dayOfWeek: 7, open: sunday, breakTime: null },
];

const FAKE_DELIVERY_POINTS: GlsDeliveryPoint[] = [
  {
    id: "1052-NOGROUPGRP01",
    type: "parcel-shop",
    name: "SPAR",
    street: "Váci utca",
    houseNumber: "10",
    city: "Budapest",
    zipCode: "1052",
    countryCode: "HU",
    cardPaymentAllowed: true,
    codHandler: true,
    openingHours: retailHours("06:00-18:00", "08:00-14:00", "10:00-12:00", "12:00-12:30"),
    latitude: 47.4979,
    longitude: 19.0402,
  },
  {
    id: "1117-NOGROUPGRP02",
    type: "parcel-locker",
    name: "Körvasút sor csomagautomata",
    street: "Körvasút sor",
    houseNumber: "25",
    city: "Budapest",
    zipCode: "1117",
    countryCode: "HU",
    cardPaymentAllowed: true,
    codHandler: true,
    openingHours: roundTheClock,
    latitude: 47.4712,
    longitude: 19.0283,
  },
  {
    id: "4025-NOGROUPGRP03",
    type: "parcel-shop",
    name: "Coop",
    street: "Kossuth utca",
    houseNumber: "12",
    city: "Debrecen",
    zipCode: "4025",
    countryCode: "HU",
    cardPaymentAllowed: false,
    codHandler: true,
    openingHours: retailHours("08:00-17:00", "08:00-14:00", "10:00-12:00", null),
    latitude: 47.5297,
    longitude: 21.6262,
  },
  {
    id: "6724-NOGROUPGRP04",
    type: "parcel-locker",
    name: "Árkád csomagautomata",
    street: "Londoni körút",
    houseNumber: "3",
    city: "Szeged",
    zipCode: "6724",
    countryCode: "HU",
    cardPaymentAllowed: true,
    codHandler: false,
    openingHours: roundTheClock,
    latitude: 46.2504,
    longitude: 20.1521,
  },
  {
    id: "9011-NOGROUPGRP05",
    type: "parcel-shop",
    name: "CBA",
    street: "Baross utca",
    houseNumber: "8",
    city: "Győr",
    zipCode: "9011",
    countryCode: "HU",
    cardPaymentAllowed: false,
    codHandler: true,
    openingHours: retailHours("07:00-17:00", "08:00-14:00", "10:00-12:00", null),
    latitude: 47.6875,
    longitude: 17.6504,
  },
  {
    id: "3525-NOGROUPGRP06",
    type: "parcel-shop",
    name: "Foxy",
    street: "Széchenyi utca",
    houseNumber: "3",
    city: "Miskolc",
    zipCode: "3525",
    countryCode: "HU",
    cardPaymentAllowed: true,
    codHandler: true,
    openingHours: retailHours("08:00-18:00", "08:00-14:00", "10:00-12:00", "12:00-13:00"),
    latitude: 48.1035,
    longitude: 20.7784,
  },
];

export class FakeGlsClient implements GlsClient {
  private readonly created = new Map<number, FakeParcel>();
  private readonly statuses = new Map<number, GlsParcelStatus[]>();
  private readonly parcelErrors = new Map<number, { code: number; description: string }>();
  private statusCallError: Error | null = null;
  private nextIndex = 0;

  constructor(private readonly bootOffset = Date.now() % BOOT_OFFSET_RANGE) {}

  get parcels(): readonly FakeParcel[] {
    return [...this.created.values()];
  }

  /** The polling tests' seam: GLS's own network is what reports these in production. */
  setStatuses(parcelNumber: number | string, statuses: readonly GlsParcelStatus[]): void {
    this.parcelErrors.delete(Number(parcelNumber));
    this.statuses.set(Number(parcelNumber), [...statuses]);
  }

  setParcelStatusError(parcelNumber: number | string, code: number, description: string): void {
    this.parcelErrors.set(Number(parcelNumber), { code, description });
  }

  clearParcelStatusError(parcelNumber: number | string): void {
    this.parcelErrors.delete(Number(parcelNumber));
  }

  setStatusCallError(error: Error | null): void {
    this.statusCallError = error;
  }

  async createLabel(parcel: GlsParcelRequest): Promise<GlsLabel> {
    const index = this.bootOffset + this.nextIndex++;
    const parcelId = PARCEL_ID_BASE + index;
    const parcelNumber = PARCEL_NUMBER_BASE + index;

    this.created.set(parcelId, { parcelId, parcelNumber, request: parcel });

    return { parcelId, parcelNumber, pdf: placeholderLabelPdf(labelText(parcelNumber, parcel)) };
  }

  async deleteLabel(parcelId: number): Promise<void> {
    const parcel = this.created.get(parcelId);

    if (!parcel || !this.created.delete(parcelId)) {
      throw new GlsError("deleteLabel", {
        kind: "rejected",
        errors: [{ code: 4, description: "Parcel ID not exists" }],
      });
    }

    this.statuses.delete(parcel.parcelNumber);
  }

  async getParcelStatuses(
    parcelNumbers: readonly number[]
  ): Promise<{ parcels: GlsParcelStatuses[]; errors: GlsStatusError[] }> {
    if (this.statusCallError) {
      throw this.statusCallError;
    }

    const errors: GlsStatusError[] = [];
    const parcels: GlsParcelStatuses[] = [];

    for (const parcelNumber of parcelNumbers) {
      const parcel = [...this.created.values()].find((p) => p.parcelNumber === parcelNumber);

      if (!parcel) {
        continue;
      }

      const parcelError = this.parcelErrors.get(parcelNumber);

      if (parcelError) {
        errors.push({
          code: parcelError.code,
          description: parcelError.description,
          parcelIds: [parcel.parcelId],
          clientReferences: [parcel.request.clientReference],
        });
        continue;
      }

      const statuses = this.statuses.get(parcelNumber) ?? [];

      if (statuses.length === 0) {
        continue;
      }

      parcels.push({
        parcelNumber: parcel.parcelNumber,
        clientReference: parcel.request.clientReference,
        statuses: [...statuses],
      });
    }

    return { parcels, errors };
  }

  /** Emulates the incremental protocol: the stored timestamp answers "no change". */
  async getDeliveryPoints(
    countryCode: string,
    lastUpdateTime?: string
  ): Promise<GlsDeliveryPoints> {
    if (lastUpdateTime === FAKE_LAST_UPDATE_TIME) {
      return { points: [], lastUpdateTime: FAKE_LAST_UPDATE_TIME, changed: false };
    }

    return {
      points: FAKE_DELIVERY_POINTS.filter((point) => point.countryCode === countryCode),
      lastUpdateTime: FAKE_LAST_UPDATE_TIME,
      changed: true,
    };
  }
}

function labelText(parcelNumber: number, parcel: GlsParcelRequest): string {
  const parts = [`FAKE GLS LABEL ${parcelNumber}`];

  if (parcel.dropOffPointId !== undefined) {
    parts.push(`PSD ${parcel.dropOffPointId}`);
  }

  if (parcel.cashOnDelivery) {
    parts.push(`COD ${parcel.cashOnDelivery.amount} ${parcel.cashOnDelivery.currency}`);
  }

  return parts.join(" ");
}

export function placeholderLabelPdf(text: string): Uint8Array {
  const stream = `BT /F1 18 Tf 40 760 Td (${text}) Tj ET`;

  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];

  let body = "%PDF-1.4\n";
  const offsets: number[] = [];

  for (const [i, object] of objects.entries()) {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
  }

  const xrefOffset = body.length;
  const xrefRows = offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`);

  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${xrefRows.join("")}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return new TextEncoder().encode(body);
}
