import { PluginCommonModule, VendurePlugin } from "@vendure/core";
import { APP_INTERCEPTOR } from "@nestjs/core";
import gql from "graphql-tag";
import { orderLifecycleSchema, OrderLifecycleResolver } from "./order-lifecycle.resolver";
import { OrderLifecycleService } from "./order-lifecycle.service";
import { RefundPolicyGuardInterceptor } from "./refund-policy-guard.interceptor";

/**
 * The deposit's manual recording and the fulfillment-start flag (ADR 0021
 * §4), and the refund-policy gate (ADR 0021 §7) — the owner's dashboard
 * paths into the deposit branch and its refunds.
 */
@VendurePlugin({
  imports: [PluginCommonModule],
  exports: [OrderLifecycleService],
  adminApiExtensions: { schema: gql(orderLifecycleSchema), resolvers: [OrderLifecycleResolver] },
  providers: [
    OrderLifecycleService,
    { provide: APP_INTERCEPTOR, useClass: RefundPolicyGuardInterceptor },
  ],
  dashboard: "../../dashboard/order-lifecycle/order-lifecycle.tsx",
})
export class OrderLifecyclePlugin {}
