import { Inject, Injectable } from "@nestjs/common";
import type { GlsClient, GlsDeliveryPoint } from "./gls-client";
import { GLS_CLIENT } from "./gls.service";

interface CachedPoints {
  points: GlsDeliveryPoint[];
  lastUpdateTime: string | null;
}

/**
 * The GLS pick-up points per country, cached in-process: every call checks
 * GLS with the stored LastUpdateTime and reuses its parsed points while the
 * server reports no change, so the full payload transfers only when it did.
 */
@Injectable()
export class GlsDeliveryPointsService {
  private readonly caches = new Map<string, CachedPoints>();

  constructor(@Inject(GLS_CLIENT) private readonly client: GlsClient) {}

  async points(countryCode: string): Promise<GlsDeliveryPoint[]> {
    const cached = this.caches.get(countryCode);
    const result = await this.client.getDeliveryPoints(
      countryCode,
      cached?.lastUpdateTime ?? undefined
    );

    if (cached && !result.changed) {
      return cached.points;
    }

    this.caches.set(countryCode, {
      points: result.points,
      lastUpdateTime: result.lastUpdateTime,
    });

    return result.points;
  }
}
