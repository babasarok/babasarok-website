import { PluginCommonModule, VendurePlugin } from "@vendure/core";
import { env } from "../../env";
import { glsClientsFor } from "./gls-config";
import { glsFulfillmentHandler } from "./gls-fulfillment-handler";
import { GlsParcel } from "./gls-parcel.entity";
import { glsAdminSchema, GlsResolver } from "./gls.resolver";
import { GlsShippedRelayService } from "./gls-shipped-relay";
import { GLS_CLIENTS, GLS_MODE, GlsService } from "./gls.service";

@VendurePlugin({
  imports: [PluginCommonModule],
  entities: [GlsParcel],
  providers: [
    GlsService,
    GlsShippedRelayService,
    { provide: GLS_CLIENTS, useFactory: () => glsClientsFor(env.gls) },
    { provide: GLS_MODE, useValue: env.gls.mode },
  ],
  adminApiExtensions: { schema: glsAdminSchema, resolvers: [GlsResolver] },
  dashboard: "../../dashboard/gls/gls.tsx",
  configuration: (config) => {
    config.shippingOptions.fulfillmentHandlers.push(glsFulfillmentHandler);
    return config;
  },
})
export class GlsPlugin {}
