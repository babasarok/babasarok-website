import { PluginCommonModule, VendurePlugin } from "@vendure/core";
import { CheckoutReadinessProcess } from "./checkout-process";
import { LineSummaryService } from "./line-summary";
import { PlacementLanguageProcess } from "./order-language";
import { PlacementDemandService } from "./placement-demand.service";

/**
 * Guards placing an order made through the native shop-API flow (ADR 0013
 * decision 5). The services subscribe to their events in their own
 * `onApplicationBootstrap`, which Nest calls once per provider.
 */
@VendurePlugin({
  imports: [PluginCommonModule],
  providers: [LineSummaryService, PlacementDemandService],
  dashboard: "../../dashboard/order-lines/order-lines.tsx",
  configuration: (appConfig) => {
    appConfig.orderOptions.process.push(
      new CheckoutReadinessProcess(),
      new PlacementLanguageProcess()
    );

    return appConfig;
  },
})
export class CheckoutPlugin {}
