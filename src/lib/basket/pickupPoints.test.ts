import { describe, expect, it, vi } from "vitest";
import type { Result } from "./api";
import type { GlsDeliveryPoint } from "./schemas";
import {
  createPointsCache,
  haversineKm,
  isRoundTheClock,
  pointMatchesSearch,
  sortByDistance,
} from "./pickupPoints";

const roundTheClock: GlsDeliveryPoint["openingHours"] = [1, 2, 3, 4, 5, 6, 7].map((dayOfWeek) => ({
  dayOfWeek,
  open: "00:00-24:00",
  breakTime: null,
}));

const retailHours: GlsDeliveryPoint["openingHours"] = [
  { dayOfWeek: 1, open: "06:00-18:00", breakTime: null },
];

function point(overrides: Partial<GlsDeliveryPoint> = {}): GlsDeliveryPoint {
  return {
    id: "1052-NOGROUPGRP01",
    type: "parcel-shop",
    name: "SPAR",
    street: "Váci utca",
    houseNumber: "10",
    houseNumberInfo: null,
    city: "Budapest",
    zipCode: "1052",
    countryCode: "HU",
    cardPaymentAllowed: false,
    codHandler: true,
    openingHours: retailHours,
    latitude: null,
    longitude: null,
    ...overrides,
  };
}

describe("pointMatchesSearch", () => {
  const budapest = point();
  const debrecen = point({ id: "4025-x", zipCode: "4025", city: "Debrecen" });

  it("matches the postcode and the city, case-insensitively", () => {
    expect(pointMatchesSearch(budapest, "1052")).toBe(true);
    expect(pointMatchesSearch(budapest, "105")).toBe(true);
    expect(pointMatchesSearch(budapest, "bud")).toBe(true);
    expect(pointMatchesSearch(budapest, "Budapest")).toBe(true);
    expect(pointMatchesSearch(budapest, "debrecen")).toBe(false);
    expect(pointMatchesSearch(debrecen, "1052")).toBe(false);
  });

  it("matches everything for an empty or whitespace query", () => {
    expect(pointMatchesSearch(budapest, "")).toBe(true);
    expect(pointMatchesSearch(budapest, "   ")).toBe(true);
    expect(pointMatchesSearch(debrecen, " ")).toBe(true);
  });
});

describe("haversineKm", () => {
  const budapest = { latitude: 47.4979, longitude: 19.0402 };
  const szeged = { latitude: 46.2504, longitude: 20.1521 };

  it("measures zero for the same position", () => {
    expect(haversineKm(budapest, budapest)).toBe(0);
  });

  it("measures the Budapest–Szeged distance in the right ballpark", () => {
    const km = haversineKm(budapest, szeged);

    expect(km).toBeGreaterThan(140);
    expect(km).toBeLessThan(180);
    expect(haversineKm(szeged, budapest)).toBeCloseTo(km, 6);
  });
});

describe("sortByDistance", () => {
  const budapest = point({ latitude: 47.4979, longitude: 19.0402 });
  const debrecen = point({ id: "4025-x", city: "Debrecen", latitude: 47.5297, longitude: 21.6262 });
  const szeged = point({ id: "6724-x", city: "Szeged", latitude: 46.2504, longitude: 20.1521 });
  const noCoordinates = point({ id: "none-x", name: "Névtelen" });
  const atSzeged = { latitude: 46.2504, longitude: 20.1521 };

  it("orders the points by distance from the buyer", () => {
    const sorted = sortByDistance([szeged, budapest, debrecen], {
      latitude: 47.4979,
      longitude: 19.0402,
    });

    expect(sorted.map((entry) => entry.id)).toEqual([budapest.id, szeged.id, debrecen.id]);
  });

  it("puts the points without coordinates last, keeping their given order", () => {
    const secondWithout = point({ id: "none-2" });
    const sorted = sortByDistance([noCoordinates, szeged, secondWithout], atSzeged);

    expect(sorted.map((entry) => entry.id)).toEqual([
      szeged.id,
      noCoordinates.id,
      secondWithout.id,
    ]);
  });

  it("keeps the given order when no point has coordinates", () => {
    const sorted = sortByDistance([szeged, budapest], atSzeged);

    expect(sorted.map((entry) => entry.id)).toEqual([szeged.id, budapest.id]);
  });

  it("returns an empty list for an empty result", () => {
    expect(sortByDistance([], atSzeged)).toEqual([]);
  });
});

describe("isRoundTheClock", () => {
  it("is true when every day opens 00:00-24:00", () => {
    expect(isRoundTheClock(point({ type: "parcel-locker", openingHours: roundTheClock }))).toBe(
      true
    );
  });

  it("is false for retail hours and for a point without hours", () => {
    expect(isRoundTheClock(point())).toBe(false);
    expect(isRoundTheClock(point({ openingHours: [] }))).toBe(false);
  });
});

describe("createPointsCache", () => {
  function source(
    calls: string[],
    result: Result<GlsDeliveryPoint[]>
  ): { glsDeliveryPoints: (countryCode: string) => Promise<Result<GlsDeliveryPoint[]>> } {
    return {
      glsDeliveryPoints: vi.fn((countryCode: string) => {
        calls.push(countryCode);

        return Promise.resolve(result);
      }),
    };
  }

  it("loads each country once and keeps the points", async () => {
    const calls: string[] = [];
    const points = [point()];
    const cache = createPointsCache(source(calls, { ok: true, value: points }));

    await expect(cache.load("HU")).resolves.toEqual({ ok: true, value: points });
    await expect(cache.load("HU")).resolves.toEqual({ ok: true, value: points });
    await expect(cache.load("SK")).resolves.toEqual({ ok: true, value: points });

    expect(calls).toEqual(["HU", "SK"]);
  });

  it("retries a failed country instead of caching the failure", async () => {
    const calls: string[] = [];
    const failing = createPointsCache(
      source(calls, {
        ok: false,
        failure: { reason: "errors.server", detail: "HTTP 500: x" },
      })
    );

    await failing.load("HU");

    const points = [point()];
    const recovered = createPointsCache({
      glsDeliveryPoints: () => Promise.resolve({ ok: true, value: points }),
    });

    await expect(recovered.load("HU")).resolves.toEqual({ ok: true, value: points });
    expect(calls).toEqual(["HU"]);
  });

  it("bypasses the cache on refresh", async () => {
    const calls: string[] = [];
    const cache = createPointsCache(source(calls, { ok: true, value: [point()] }));

    await cache.load("HU");
    await cache.load("HU", true);

    expect(calls).toEqual(["HU", "HU"]);
  });
});
