import { APP_INTERCEPTOR } from "@nestjs/core";
import { PluginCommonModule, VendurePlugin } from "@vendure/core";
import { DefaultChannelGuardInterceptor } from "./default-channel-guard.interceptor";
import { OrderPricingChannelInterceptor } from "./order-pricing-channel.interceptor";
import {
  StorefrontChannelActiveResolver,
  storefrontChannelActiveSdl,
} from "./storefront-channel-active.resolver";
import { StorefrontScopeInterceptor } from "./storefront-scope.interceptor";

@VendurePlugin({
  imports: [PluginCommonModule],
  providers: [
    { provide: APP_INTERCEPTOR, useClass: DefaultChannelGuardInterceptor },
    { provide: APP_INTERCEPTOR, useClass: StorefrontScopeInterceptor },
    { provide: APP_INTERCEPTOR, useClass: OrderPricingChannelInterceptor },
  ],
  dashboard: "../../dashboard/storefront/storefront.tsx",
  adminApiExtensions: {
    schema: storefrontChannelActiveSdl,
    resolvers: [StorefrontChannelActiveResolver],
  },
})
export class StorefrontScopePlugin {}
