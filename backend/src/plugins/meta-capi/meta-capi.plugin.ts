import { PluginCommonModule, VendurePlugin } from "@vendure/core";
import { env } from "../../env";
import { META_CAPI_CLIENT, META_CAPI_CONFIG } from "./meta-capi-client";
import { metaCapiClientFor } from "./meta-capi-config";
import { MetaCapiService } from "./meta-capi.service";

@VendurePlugin({
  imports: [PluginCommonModule],
  providers: [
    MetaCapiService,
    { provide: META_CAPI_CLIENT, useFactory: () => metaCapiClientFor(env.metaCapi) },
    { provide: META_CAPI_CONFIG, useValue: env.metaCapi },
  ],
})
export class MetaCapiPlugin {}
