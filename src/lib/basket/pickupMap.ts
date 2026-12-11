import { isRoundTheClock, streetLine } from "./pickupPoints";
import type { GlsDeliveryPoint, PickupPoint } from "./schemas";

export const DEFAULT_MAP_CENTER: [number, number] = [19.5033, 47.1625];
export const DEFAULT_MAP_ZOOM = 6.5;

export interface PickupPointFeatureProperties {
  id: string;
  name: string;
  type: PickupPoint["type"];
  streetLine: string;
  zipCode: string;
  city: string;
  is24h: boolean;
}

export interface PickupPointFeature {
  type: "Feature";
  geometry: {
    type: "Point";
    coordinates: [number, number];
  };
  properties: PickupPointFeatureProperties;
}

export interface PickupPointFeatureCollection {
  type: "FeatureCollection";
  features: PickupPointFeature[];
}

export function pointsToGeoJson(points: readonly GlsDeliveryPoint[]): PickupPointFeatureCollection {
  const features: PickupPointFeature[] = [];

  for (const point of points) {
    if (point.latitude === null || point.longitude === null) {
      continue;
    }

    features.push({
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: [point.longitude, point.latitude],
      },
      properties: {
        id: point.id,
        name: point.name,
        type: point.type,
        streetLine: streetLine(point),
        zipCode: point.zipCode,
        city: point.city,
        is24h: isRoundTheClock(point),
      },
    });
  }

  return {
    type: "FeatureCollection",
    features,
  };
}

export function boundsOf(
  points: readonly GlsDeliveryPoint[]
): [[number, number], [number, number]] | null {
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  let found = false;

  for (const point of points) {
    if (point.latitude === null || point.longitude === null) {
      continue;
    }

    found = true;

    if (point.longitude < minLng) {
      minLng = point.longitude;
    }

    if (point.longitude > maxLng) {
      maxLng = point.longitude;
    }

    if (point.latitude < minLat) {
      minLat = point.latitude;
    }

    if (point.latitude > maxLat) {
      maxLat = point.latitude;
    }
  }

  if (!found) {
    return null;
  }

  return [
    [minLng, minLat],
    [maxLng, maxLat],
  ];
}
