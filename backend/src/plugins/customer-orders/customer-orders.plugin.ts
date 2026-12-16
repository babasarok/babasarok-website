import { PluginCommonModule, VendurePlugin } from "@vendure/core";
import { CustomerOrdersResolver, customerOrdersShopSchema } from "./customer-orders.resolver";
import { CustomerOrdersService } from "./customer-orders.service";
import { CustomerOrderUpdateRelay } from "./order-update-relay";

/**
 * The customer order page's backend (docs/specs/customer-order-page.md): the
 * shop-API view and access seam, the recovery flow, and the relay that
 * publishes the buyer's modification emails' events.
 */
@VendurePlugin({
  imports: [PluginCommonModule],
  providers: [CustomerOrdersService, CustomerOrderUpdateRelay],
  shopApiExtensions: { schema: customerOrdersShopSchema, resolvers: [CustomerOrdersResolver] },
})
export class CustomerOrdersPlugin {}
