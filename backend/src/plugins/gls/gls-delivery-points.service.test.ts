import { describe, expect, it, vi } from "vitest";
import type { GlsClient, GlsDeliveryPoint, GlsDeliveryPoints } from "./gls-client";
import { GlsDeliveryPointsService } from "./gls-delivery-points.service";

function point(id: string): GlsDeliveryPoint {
  return {
    id,
    type: "parcel-shop",
    name: `Pont ${id}`,
    street: "Váci utca",
    houseNumber: "10",
    city: "Budapest",
    zipCode: "1052",
    countryCode: "HU",
    cardPaymentAllowed: true,
    codHandler: true,
    openingHours: [{ dayOfWeek: 1, open: "00:00-24:00", breakTime: null }],
    latitude: null,
    longitude: null,
  };
}

type GetDeliveryPointsFn = (
  countryCode: string,
  lastUpdateTime?: string
) => Promise<GlsDeliveryPoints>;

function clientWith(getDeliveryPoints: ReturnType<typeof vi.fn<GetDeliveryPointsFn>>): GlsClient {
  return {
    createLabel: () => Promise.reject(new Error("unexpected createLabel")),
    deleteLabel: () => Promise.reject(new Error("unexpected deleteLabel")),
    getParcelStatuses: () => Promise.reject(new Error("unexpected getParcelStatuses")),
    getDeliveryPoints,
  } satisfies GlsClient;
}

describe("GlsDeliveryPointsService", () => {
  it("fetches through the client on the first call", async () => {
    const getDeliveryPoints = vi
      .fn<GetDeliveryPointsFn>()
      .mockResolvedValue({
        points: [point("1052-NOGROUPGRP01")],
        lastUpdateTime: "T1",
        changed: true,
      });
    const service = new GlsDeliveryPointsService(clientWith(getDeliveryPoints));

    await expect(service.points("HU")).resolves.toEqual([point("1052-NOGROUPGRP01")]);

    expect(getDeliveryPoints).toHaveBeenCalledTimes(1);
    expect(getDeliveryPoints.mock.calls[0]?.[0]).toBe("HU");
    expect(getDeliveryPoints.mock.calls[0]?.[1]).toBeUndefined();
  });

  it("reuses its cache when the server reports no change", async () => {
    const getDeliveryPoints = vi
      .fn<GetDeliveryPointsFn>()
      .mockResolvedValueOnce({ points: [point("P1")], lastUpdateTime: "T1", changed: true })
      .mockResolvedValue({ points: [], lastUpdateTime: "T1", changed: false });
    const service = new GlsDeliveryPointsService(clientWith(getDeliveryPoints));

    await service.points("HU");

    await expect(service.points("HU")).resolves.toEqual([point("P1")]);

    expect(getDeliveryPoints).toHaveBeenCalledTimes(2);
    expect(getDeliveryPoints).toHaveBeenLastCalledWith("HU", "T1");
  });

  it("replaces its cache when the server reports a change", async () => {
    const getDeliveryPoints = vi
      .fn<GetDeliveryPointsFn>()
      .mockResolvedValueOnce({ points: [point("P1")], lastUpdateTime: "T1", changed: true })
      .mockResolvedValueOnce({ points: [point("P2")], lastUpdateTime: "T2", changed: true })
      .mockResolvedValue({ points: [], lastUpdateTime: "T2", changed: false });
    const service = new GlsDeliveryPointsService(clientWith(getDeliveryPoints));

    await service.points("HU");

    await expect(service.points("HU")).resolves.toEqual([point("P2")]);

    await expect(service.points("HU")).resolves.toEqual([point("P2")]);

    expect(getDeliveryPoints).toHaveBeenCalledTimes(3);
    expect(getDeliveryPoints).toHaveBeenLastCalledWith("HU", "T2");
  });

  it("caches countries independently", async () => {
    const getDeliveryPoints = vi
      .fn<GetDeliveryPointsFn>()
      .mockResolvedValueOnce({ points: [point("P1")], lastUpdateTime: "T1", changed: true })
      .mockResolvedValueOnce({ points: [point("P2")], lastUpdateTime: "T2", changed: true })
      .mockResolvedValue({ points: [], lastUpdateTime: "T2", changed: false });
    const service = new GlsDeliveryPointsService(clientWith(getDeliveryPoints));

    await service.points("HU");

    await expect(service.points("SK")).resolves.toEqual([point("P2")]);

    expect(getDeliveryPoints.mock.calls[1]?.[0]).toBe("SK");
    expect(getDeliveryPoints.mock.calls[1]?.[1]).toBeUndefined();

    await service.points("HU");

    expect(getDeliveryPoints).toHaveBeenLastCalledWith("HU", "T1");
  });

  it("propagates a client error", async () => {
    const getDeliveryPoints = vi
      .fn<GetDeliveryPointsFn>()
      .mockResolvedValueOnce({ points: [point("P1")], lastUpdateTime: "T1", changed: true })
      .mockRejectedValue(new Error("GLS down"));
    const service = new GlsDeliveryPointsService(clientWith(getDeliveryPoints));

    await service.points("HU");

    await expect(service.points("HU")).rejects.toThrow("GLS down");
  });
});
