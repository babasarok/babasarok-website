import { LanguageCode, type CustomFieldConfig } from "@vendure/core";
import type { GlsDeliveryPoint } from "./gls-client";

function hu(value: string): { languageCode: LanguageCode; value: string }[] {
  return [{ languageCode: LanguageCode.hu, value }];
}

export const GLS_PICKUP_POINT_FIELD = {
  name: "pickupPoint",
  type: "struct",
  nullable: true,
  label: hu("GLS csomagpont"),
  description: hu(
    "A vevő által választott GLS átvételi pont (csomagpont vagy csomagautomata) adatai. A GLS CsomagPont szállítási módú rendeléshez a kiszolgáló rögzíti, a rendelés e-mailek és a címke ezt használja."
  ),
  fields: [
    { name: "id", type: "string", label: hu("GLS azonosító") },
    { name: "type", type: "string", label: hu("Típus (parcel-shop, parcel-locker vagy depot)") },
    { name: "name", type: "string", label: hu("Név") },
    { name: "street", type: "string", label: hu("Utca") },
    { name: "houseNumber", type: "string", label: hu("Házszám") },
    { name: "houseNumberInfo", type: "string", label: hu("Házszám kiegészítése") },
    { name: "city", type: "string", label: hu("Település") },
    { name: "zipCode", type: "string", label: hu("Irányítószám") },
    { name: "countryCode", type: "string", label: hu("Országkód (pl. HU)") },
  ],
} satisfies CustomFieldConfig;

export type PickupPointType = "parcel-shop" | "parcel-locker" | "depot";

export interface PickupPointSnapshot {
  id: string;
  type: PickupPointType;
  name: string;
  street: string;
  houseNumber: string | null;
  houseNumberInfo: string | null;
  city: string;
  zipCode: string;
  countryCode: string;
}

export function isSelectablePickupPoint(point: GlsDeliveryPoint): boolean {
  return point.type !== "parcel-locker";
}

export function pickupPointSnapshot(point: GlsDeliveryPoint): PickupPointSnapshot {
  return {
    id: point.id,
    type: point.type,
    name: point.name,
    street: point.street,
    houseNumber: point.houseNumber ?? null,
    houseNumberInfo: point.houseNumberInfo ?? null,
    city: point.city,
    zipCode: point.zipCode,
    countryCode: point.countryCode,
  };
}
