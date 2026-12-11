import { z } from "zod";

export const OrderPickupPointEntitySchema = z.object({
  customFields: z
    .object({
      pickupPoint: z
        .object({
          id: z.string().nullish(),
          type: z.string().nullish(),
          name: z.string().nullish(),
          street: z.string().nullish(),
          houseNumber: z.string().nullish(),
          houseNumberInfo: z.string().nullish(),
          city: z.string().nullish(),
          zipCode: z.string().nullish(),
          countryCode: z.string().nullish(),
        })
        .nullish(),
    })
    .nullish(),
});

export interface PickupPointView {
  id: string;
  name: string;
  typeLabel: string | null;
  addressLines: string[];
}

const PICKUP_POINT_TYPE_LABELS: Record<string, string> = {
  "parcel-shop": "GLS CsomagPont",
  "parcel-locker": "GLS Csomagautomata",
  depot: "GLS Depó",
};

function nonEmpty(value: string | null | undefined): string {
  return value?.trim() ?? "";
}

export function buildPickupPointView(entity: unknown): PickupPointView | null {
  const parsed = OrderPickupPointEntitySchema.safeParse(entity);

  if (!parsed.success) {
    return null;
  }

  const point = parsed.data.customFields?.pickupPoint;

  if (!point) {
    return null;
  }

  const id = nonEmpty(point.id);

  if (id === "") {
    return null;
  }

  const typeKey = nonEmpty(point.type);
  const typeLabel = typeKey === "" ? null : (PICKUP_POINT_TYPE_LABELS[typeKey] ?? typeKey);
  const streetParts = [
    nonEmpty(point.street),
    nonEmpty(point.houseNumber),
    nonEmpty(point.houseNumberInfo),
  ].filter((part) => part !== "");
  const cityParts = [nonEmpty(point.zipCode), nonEmpty(point.city)].filter((part) => part !== "");
  const country = nonEmpty(point.countryCode);
  const addressLines = [streetParts.join(" "), cityParts.join(" "), country].filter(
    (line) => line !== ""
  );

  return {
    id,
    name: nonEmpty(point.name) || id,
    typeLabel,
    addressLines,
  };
}
