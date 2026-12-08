import { PluginCommonModule, VendurePlugin } from "@vendure/core";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { ProductDefinition } from "./product.entity";
import {
  ProductDefinitionResolver,
  ProductFieldResolver,
  productDefinitionSchema,
  ShopProductFieldResolver,
  ShopVariantFieldResolver,
  shopProductSchema,
} from "./product.resolver";
import { ShopThreadColorResolver } from "./thread-color.resolver";
import { ProductDefinitionService } from "./product-definition.service";
import { StorefrontChannelGuardInterceptor } from "./storefront-channel-guard.interceptor";
import {
  ReadyMadeStorefrontResolver,
  readyMadeStorefrontSdl,
} from "./ready-made-storefront.resolver";
import { ReadyMadeStorefrontService } from "./ready-made-storefront.service";
import { StorefrontAssetService } from "./storefront-assets.service";
import {
  ProductDefinitionStorefrontResolver,
  productDefinitionStorefrontSdl,
} from "./product-definition-storefront.resolver";

@VendurePlugin({
  imports: [PluginCommonModule],
  entities: [ProductDefinition],
  adminApiExtensions: {
    schema: productDefinitionSchema(`${readyMadeStorefrontSdl}\n${productDefinitionStorefrontSdl}`),
    resolvers: [
      ProductDefinitionResolver,
      ProductFieldResolver,
      ReadyMadeStorefrontResolver,
      ProductDefinitionStorefrontResolver,
    ],
  },
  shopApiExtensions: {
    schema: shopProductSchema,
    resolvers: [ShopProductFieldResolver, ShopVariantFieldResolver, ShopThreadColorResolver],
  },
  providers: [
    ProductDefinitionService,
    ReadyMadeStorefrontService,
    StorefrontAssetService,
    { provide: APP_INTERCEPTOR, useClass: StorefrontChannelGuardInterceptor },
  ],
  dashboard: "../../dashboard/product/product-definition.tsx",
})
export class ProductPlugin {}
