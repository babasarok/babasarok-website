import { PluginCommonModule, VendurePlugin } from "@vendure/core";
import { env } from "../../env";
import { OrderLifecyclePlugin } from "../order-lifecycle/order-lifecycle.plugin";
import { IssuedDocument } from "./issued-document.entity";
import { invoicingAdminSchema, InvoicingResolver } from "./invoicing.resolver";
import {
  InvoicingService,
  INVOICING_FIRING,
  SZAMLAZZ_AGENT,
  SZAMLAZZ_CONFIG,
} from "./invoicing.service";
import { szamlazzAgentFor } from "./szamlazz-config";
import { SZAMLAZZ_IPN_CONFIG } from "./ipn-config";
import { SzamlazzIpnController } from "./ipn.controller";
import { SzamlazzPaymentsService } from "./szamlazz-payments.service";
import { SzamlazzSweepService } from "./szamlazz-sweep.service";

/**
 * Invoice automation (ADR 0021 §6, slice 3): the Számlázz.hu documents fire
 * as `issue-invoice` jobs on the payment events — the InvoicingService owns
 * the events and the queue, the Agent seam is injected from the environment
 * (the in-process fake serves wherever no key is configured). The money side
 * (ADR 0021 §5, slice 4): the IPN receiver and the reconciliation sweep ride
 * the same plugin and converge on one apply function.
 */
@VendurePlugin({
  imports: [PluginCommonModule, OrderLifecyclePlugin],
  entities: [IssuedDocument],
  adminApiExtensions: { schema: invoicingAdminSchema, resolvers: [InvoicingResolver] },
  dashboard: "../../dashboard/invoicing/invoicing.tsx",
  providers: [
    InvoicingService,
    SzamlazzPaymentsService,
    SzamlazzSweepService,
    { provide: SZAMLAZZ_AGENT, useFactory: () => szamlazzAgentFor(env.szamlazz) },
    { provide: SZAMLAZZ_CONFIG, useValue: env.szamlazz },
    { provide: SZAMLAZZ_IPN_CONFIG, useValue: env.szamlazzIpn },
    { provide: INVOICING_FIRING, useValue: env.szamlazz.mode !== "off" || !env.isProduction },
  ],
  controllers: [SzamlazzIpnController],
})
export class InvoicingPlugin {}
