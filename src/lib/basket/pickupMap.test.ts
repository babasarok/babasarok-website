import { describe, expect, it } from "vitest";
import type { GlsDeliveryPoint } from "./schemas";
import { boundsOf, fliesToUserPosition, pointsToGeoJson } from "./pickupMap";

const ROUND_THE_CLOCK: GlsDeliveryPoint["openingHours"] = [1, 2, 3, 4, 5, 6, 7].map(
  (dayOfWeek) => ({ dayOfWeek, open: "00:00-24:00", breakTime: null })
);

const RETAIL: GlsDeliveryPoint["openingHours"] = [
  { dayOfWeek: 1, open: "08:00-18:00", breakTime: null },
];

function makePoint(overrides: Partial<GlsDeliveryPoint>): GlsDeliveryPoint {
  return {
    id: "point-1",
    type: "parcel-shop",
    name: "SPAR",
    street: "Váci utca",
    houseNumber: "10",
    houseNumberInfo: null,
    city: "Budapest",
    zipCode: "1052",
    countryCode: "HU",
    cardPaymentAllowed: true,
    codHandler: true,
    openingHours: RETAIL,
    latitude: 47.4979,
    longitude: 19.0402,
    ...overrides,
  };
}

describe("pointsToGeoJson", () => {
  it("skips points with missing coordinates and populates properties on valid ones", () => {
    const validLocker = makePoint({
      id: "locker-1",
      type: "parcel-locker",
      name: "Körvasút sor automata",
      street: "Körvasút sor",
      houseNumber: "25",
      houseNumberInfo: "A",
      city: "Budapest",
      zipCode: "1117",
      openingHours: ROUND_THE_CLOCK,
      latitude: 47.4712,
      longitude: 19.0283,
    });
    const noLat = makePoint({ id: "no-lat", latitude: null, longitude: 19.04 });
    const noLng = makePoint({ id: "no-lng", latitude: 47.49, longitude: null });

    const collection = pointsToGeoJson([validLocker, noLat, noLng]);

    expect(collection.type).toBe("FeatureCollection");
    expect(collection.features).toHaveLength(1);
    expect(collection.features[0]).toEqual({
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: [19.0283, 47.4712],
      },
      properties: {
        id: "locker-1",
        name: "Körvasút sor automata",
        type: "parcel-locker",
        streetLine: "Körvasút sor 25 A",
        zipCode: "1117",
        city: "Budapest",
        is24h: true,
      },
    });
  });

  it("marks non-24h points with is24h false", () => {
    const shop = makePoint({ id: "shop-1", openingHours: RETAIL });
    const collection = pointsToGeoJson([shop]);

    expect(collection.features[0]?.properties.is24h).toBe(false);
  });
});

describe("fliesToUserPosition", () => {
  const position = { latitude: 47.4979, longitude: 19.0402 };

  it("does not move the map opened with a fix when a point is already drafted", () => {
    expect(
      fliesToUserPosition({
        initialCamera: true,
        position,
        seenPosition: position,
        hasDraftPoint: true,
      })
    ).toBe(false);
  });

  it("centers a fix the map opens with when nothing is drafted yet", () => {
    expect(
      fliesToUserPosition({
        initialCamera: true,
        position,
        seenPosition: position,
        hasDraftPoint: false,
      })
    ).toBe(true);
  });

  it("always follows a fresh fix taken while the map is open", () => {
    const seen = { latitude: 47, longitude: 19 };

    expect(
      fliesToUserPosition({
        initialCamera: false,
        position,
        seenPosition: seen,
        hasDraftPoint: true,
      })
    ).toBe(true);
  });

  it("ignores a re-run over an already-seen position", () => {
    expect(
      fliesToUserPosition({
        initialCamera: false,
        position,
        seenPosition: position,
        hasDraftPoint: false,
      })
    ).toBe(false);
  });

  it("never flies without a position", () => {
    expect(
      fliesToUserPosition({
        initialCamera: true,
        position: null,
        seenPosition: null,
        hasDraftPoint: false,
      })
    ).toBe(false);
  });
});

describe("boundsOf", () => {
  it("returns null for an empty list or points without coordinates", () => {
    expect(boundsOf([])).toBeNull();
    expect(boundsOf([makePoint({ latitude: null, longitude: null })])).toBeNull();
  });

  it("returns degenerate bounds for a single point", () => {
    const point = makePoint({ latitude: 47.5, longitude: 19.05 });

    expect(boundsOf([point])).toEqual([
      [19.05, 47.5],
      [19.05, 47.5],
    ]);
  });

  it("computes southwest and northeast corners across multiple points", () => {
    const budapest = makePoint({ id: "bp", latitude: 47.4979, longitude: 19.0402 });
    const debrecen = makePoint({ id: "deb", latitude: 47.5297, longitude: 21.6262 });
    const szeged = makePoint({ id: "szg", latitude: 46.253, longitude: 20.1414 });
    const missing = makePoint({ id: "none", latitude: null, longitude: null });

    expect(boundsOf([budapest, debrecen, szeged, missing])).toEqual([
      [19.0402, 46.253],
      [21.6262, 47.5297],
    ]);
  });
});
