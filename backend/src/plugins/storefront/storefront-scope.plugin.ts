import { APP_INTERCEPTOR } from "@nestjs/core";
import { PluginCommonModule, VendurePlugin } from "@vendure/core";
import { StorefrontScopeInterceptor } from "./storefront-scope.interceptor";
import { StorefrontScopeService } from "./storefront-scope.service";

@VendurePlugin({
  imports: [PluginCommonModule],
  providers: [
    StorefrontScopeService,
    { provide: APP_INTERCEPTOR, useClass: StorefrontScopeInterceptor },
  ],
})
export class StorefrontScopePlugin {}
