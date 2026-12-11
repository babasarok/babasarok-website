import type { Result } from "./api";
import type { GlsDeliveryPoint, PickupPoint } from "./schemas";

/** The buyer's browser position, as the Geolocation API reports it. */
export interface GeoPosition {
  latitude: number;
  longitude: number;
}

/** Case-insensitive postcode/city match: the query may hit either field as a prefix or substring. */
export function pointMatchesSearch(point: GlsDeliveryPoint, query: string): boolean {
  const needle = query.trim().toLowerCase();

  if (needle === "") {
    return true;
  }

  return point.zipCode.toLowerCase().includes(needle) || point.city.toLowerCase().includes(needle);
}

const EARTH_RADIUS_KM = 6371;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** The great-circle distance between two coordinates, in kilometres. */
export function haversineKm(from: GeoPosition, to: GeoPosition): number {
  const dLat = toRadians(to.latitude - from.latitude);
  const dLon = toRadians(to.longitude - from.longitude);
  const middle =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(from.latitude)) * Math.cos(toRadians(to.latitude)) * Math.sin(dLon / 2) ** 2;

  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(middle));
}

function distanceFrom(point: GlsDeliveryPoint, position: GeoPosition): number | null {
  if (point.latitude === null || point.longitude === null) {
    return null;
  }

  return haversineKm(position, { latitude: point.latitude, longitude: point.longitude });
}

/**
 * The points ordered by their distance from the buyer's position. Points
 * without coordinates keep the given order at the end; ties keep the given
 * order too.
 */
export function sortByDistance(
  points: readonly GlsDeliveryPoint[],
  position: GeoPosition
): GlsDeliveryPoint[] {
  return points
    .map((point, index) => ({ point, index, distance: distanceFrom(point, position) }))
    .toSorted((a, b) => {
      if (a.distance === null || b.distance === null) {
        if (a.distance === null && b.distance === null) {
          return a.index - b.index;
        }

        return a.distance === null ? 1 : -1;
      }

      if (a.distance !== b.distance) {
        return a.distance - b.distance;
      }

      return a.index - b.index;
    })
    .map((entry) => entry.point);
}

/** True when the point is open around the clock on every day of the week. */
export function isRoundTheClock(point: GlsDeliveryPoint): boolean {
  return (
    point.openingHours.length > 0 &&
    point.openingHours.every((opening) => opening.open === "00:00-24:00")
  );
}

/** Formats the point's street, house number, and optional house number info into one line. */
export function streetLine(point: GlsDeliveryPoint | PickupPoint): string {
  return [point.street, point.houseNumber, point.houseNumberInfo]
    .filter((part) => part !== null && part !== "")
    .join(" ");
}

/** The API slice the point cache needs. */
export interface PointsSource {
  glsDeliveryPoints(countryCode: string): Promise<Result<GlsDeliveryPoint[]>>;
}

export interface PointsCache {
  /**
   * The country's points, fetched on first ask and kept for the wizard's
   * lifetime. Failures are not cached, so the next load retries.
   */
  load(countryCode: string, refresh?: boolean): Promise<Result<GlsDeliveryPoint[]>>;
}

export function createPointsCache(source: PointsSource): PointsCache {
  const cache = new Map<string, Promise<Result<GlsDeliveryPoint[]>>>();

  return {
    load(countryCode, refresh = false) {
      if (!refresh) {
        const cached = cache.get(countryCode);

        if (cached !== undefined) {
          return cached;
        }
      }

      const pending = source.glsDeliveryPoints(countryCode);

      cache.set(countryCode, pending);
      void pending.then((result) => {
        if (!result.ok) {
          cache.delete(countryCode);
        }
      });

      return pending;
    },
  };
}
