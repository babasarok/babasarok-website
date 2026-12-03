import { PluginCommonModule, VendurePlugin } from "@vendure/core";
import { APP_INTERCEPTOR } from "@nestjs/core";
import gql from "graphql-tag";
import { orderLifecycleSchema, OrderLifecycleResolver } from "./order-lifecycle.resolver";
import { OrderLifecycleService } from "./order-lifecycle.service";
import { ModificationPriceGuardInterceptor } from "./modification-price-guard.interceptor";
import { RefundPolicyGuardInterceptor } from "./refund-policy-guard.interceptor";

/**
 * The deposit's manual recording and the fulfillment-start flag (ADR 0021
 * §4), the refund-policy gate (ADR 0021 §7) and the refusal of order
 * modifications that raise the total — the owner's dashboard paths into the
 * deposit branch, its refunds and its modifications.
 */
@VendurePlugin({
  imports: [PluginCommonModule],
  exports: [OrderLifecycleService],
  adminApiExtensions: { schema: gql(orderLifecycleSchema), resolvers: [OrderLifecycleResolver] },
  providers: [
    OrderLifecycleService,
    { provide: APP_INTERCEPTOR, useClass: RefundPolicyGuardInterceptor },
    { provide: APP_INTERCEPTOR, useClass: ModificationPriceGuardInterceptor },
  ],
  dashboard: "../../dashboard/order-lifecycle/order-lifecycle.tsx",
})
export class OrderLifecyclePlugin {}
