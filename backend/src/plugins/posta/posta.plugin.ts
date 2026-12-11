import { PluginCommonModule, VendurePlugin } from "@vendure/core";

import { postaFulfillmentHandler } from "./posta-fulfillment-handler";
import { PostaPlacementRelayService } from "./posta-placement-relay";

/**
 * The Magyar Posta dummy: the legally required delivery option with no
 * fulfillment of its own. Its method rides the checkout (10 000 Ft, the
 * HU channel, prepaid only); a placed order emails the owner to offer the
 * buyer the GLS switch or cancel, and the fulfillment handler refuses every
 * attempt until the owner changed the order's shipping method to a GLS one.
 */
@VendurePlugin({
  imports: [PluginCommonModule],
  providers: [PostaPlacementRelayService],
  configuration: (config) => {
    config.shippingOptions.fulfillmentHandlers.push(postaFulfillmentHandler);
    return config;
  },
})
export class PostaPlugin {}
