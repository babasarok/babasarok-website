import { PluginCommonModule, VendurePlugin } from "@vendure/core";
import { APP_INTERCEPTOR } from "@nestjs/core";
import gql from "graphql-tag";
import { orderLifecycleSchema, OrderLifecycleResolver } from "./order-lifecycle.resolver";
import { OrderLifecycleService } from "./order-lifecycle.service";
import { ModificationPriceGuardInterceptor } from "./modification-price-guard.interceptor";

@VendurePlugin({
  imports: [PluginCommonModule],
  exports: [OrderLifecycleService],
  adminApiExtensions: { schema: gql(orderLifecycleSchema), resolvers: [OrderLifecycleResolver] },
  providers: [
    OrderLifecycleService,
    { provide: APP_INTERCEPTOR, useClass: ModificationPriceGuardInterceptor },
  ],
  dashboard: "../../dashboard/order-lifecycle/order-lifecycle.tsx",
})
export class OrderLifecyclePlugin {}
