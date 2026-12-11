import { Args, Query, Resolver } from "@nestjs/graphql";
import gql from "graphql-tag";
import { STOREFRONT_DELIVERY_COUNTRIES } from "../../shared/storefront";
import type { GlsDeliveryPoint } from "./gls-client";
import { GlsDeliveryPointsService } from "./gls-delivery-points.service";
import { isSelectablePickupPoint } from "./gls-pickup-point";

export const glsDeliveryPointsShopSchema = gql`
  type GlsDeliveryPointOpening {
    dayOfWeek: Int!
    open: String!
    breakTime: String
  }

  type GlsDeliveryPoint {
    id: ID!
    type: String!
    name: String!
    street: String!
    houseNumber: String
    houseNumberInfo: String
    city: String!
    zipCode: String!
    countryCode: String!
    cardPaymentAllowed: Boolean!
    codHandler: Boolean!
    openingHours: [GlsDeliveryPointOpening!]!
    latitude: Float
    longitude: Float
  }

  extend type Query {
    "The GLS pick-up points (ParcelShops, ParcelLockers, Depots) of a shop delivery country."
    glsDeliveryPoints(countryCode: String!): [GlsDeliveryPoint!]!
  }
`;

@Resolver()
export class GlsDeliveryPointsResolver {
  constructor(private readonly deliveryPoints: GlsDeliveryPointsService) {}

  @Query()
  async glsDeliveryPoints(@Args("countryCode") countryCode: string): Promise<GlsDeliveryPoint[]> {
    const code = countryCode.toUpperCase();

    if (!STOREFRONT_DELIVERY_COUNTRIES.includes(code)) {
      throw new Error(unsupportedCountryText(code));
    }

    const points = await this.deliveryPoints.points(code);

    return points.filter(isSelectablePickupPoint);
  }
}

function unsupportedCountryText(code: string): string {
  return `A GLS átvételi pontok csak a kézbesített országokra kérdezhetők le (${STOREFRONT_DELIVERY_COUNTRIES.join(", ")}); a(z) ${code} nem tartozik közéjük.`;
}
