import { OnApplicationBootstrap } from "@nestjs/common";
import { I18nService, PluginCommonModule, VendurePlugin } from "@vendure/core";
import { env } from "../../env";
import gql from "graphql-tag";
import { glsClientFor } from "./gls-config";
import { GlsDeliveryPointsService } from "./gls-delivery-points.service";
import {
  glsDeliveryPointsShopSchema,
  GlsDeliveryPointsResolver,
} from "./gls-delivery-points.resolver";
import { glsPickupPointShopSchema, GlsPickupPointResolver } from "./gls-pickup-point.resolver";
import { glsFulfillmentHandler } from "./gls-fulfillment-handler";
import { GlsParcel } from "./gls-parcel.entity";
import { glsAdminSchema, GlsResolver } from "./gls.resolver";
import { GlsShippedRelayService } from "./gls-shipped-relay";
import { GLS_CLIENT, GLS_MODE, GlsService } from "./gls.service";

@VendurePlugin({
  imports: [PluginCommonModule],
  entities: [GlsParcel],
  providers: [
    GlsService,
    GlsShippedRelayService,
    GlsDeliveryPointsService,
    { provide: GLS_CLIENT, useFactory: () => glsClientFor(env.gls) },
    { provide: GLS_MODE, useValue: env.gls.mode },
  ],
  adminApiExtensions: { schema: glsAdminSchema, resolvers: [GlsResolver] },
  shopApiExtensions: {
    schema: gql`
      ${glsDeliveryPointsShopSchema}
      ${glsPickupPointShopSchema}
    `,
    resolvers: [GlsDeliveryPointsResolver, GlsPickupPointResolver],
  },
  dashboard: "../../dashboard/gls/gls.tsx",
  configuration: (config) => {
    config.shippingOptions.fulfillmentHandlers.push(glsFulfillmentHandler);
    return config;
  },
})
export class GlsPlugin implements OnApplicationBootstrap {
  constructor(private readonly i18nService: I18nService) {}

  /** A refused label's reason replaces Vendure's generic fulfillment error
   * text, which is all the dashboard shows. */
  onApplicationBootstrap(): void {
    for (const languageCode of ["en", "hu"]) {
      this.i18nService.addTranslation(languageCode, {
        errorResult: { CREATE_FULFILLMENT_ERROR: "{fulfillmentHandlerError}" },
      });
    }
  }
}
