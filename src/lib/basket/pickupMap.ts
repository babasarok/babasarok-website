import { isRoundTheClock, streetLine, type GeoPosition } from "./pickupPoints";
import type { GlsDeliveryPoint, PickupPoint } from "./schemas";

export const DEFAULT_MAP_CENTER: [number, number] = [19.5033, 47.1625];
export const DEFAULT_MAP_ZOOM = 6.5;

export interface UserPositionCamera {
  /** True while the map's camera has not been placed yet — the map just loaded. */
  initialCamera: boolean;
  position: GeoPosition | null;
  /** The position the camera already reacted to. */
  seenPosition: GeoPosition | null;
  /** A pickup point is the draft pick and owns the camera. */
  hasDraftPoint: boolean;
}

/**
 * Whether the buyer's position moves the map camera: a fix taken while the map
 * is open always does (the "use my location" press was just made), the fix the
 * map opens with only does when no point is drafted — a drafted point keeps the
 * initial camera on itself.
 */
export function fliesToUserPosition(input: UserPositionCamera): boolean {
  if (input.position === null) {
    return false;
  }

  if (!input.initialCamera && input.position === input.seenPosition) {
    return false;
  }

  return !(input.initialCamera && input.hasDraftPoint);
}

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
