import { PluginCommonModule, VendurePlugin } from "@vendure/core";
import { env } from "../../env";
import { IssuedDocument } from "./issued-document.entity";
import {
  InvoicingService,
  INVOICING_FIRING,
  SZAMLAZZ_AGENT,
  SZAMLAZZ_CONFIG,
} from "./invoicing.service";
import { szamlazzAgentFor } from "./szamlazz-config";

/**
 * Invoice automation (ADR 0021 §6, slice 3): the Számlázz.hu documents fire
 * as `issue-invoice` jobs on the payment events — the InvoicingService owns
 * the events and the queue, the Agent seam is injected from the environment
 * (the in-process fake serves wherever no key is configured).
 */
@VendurePlugin({
  imports: [PluginCommonModule],
  entities: [IssuedDocument],
  providers: [
    InvoicingService,
    { provide: SZAMLAZZ_AGENT, useFactory: () => szamlazzAgentFor(env.szamlazz) },
    { provide: SZAMLAZZ_CONFIG, useValue: env.szamlazz },
    { provide: INVOICING_FIRING, useValue: env.szamlazz.mode !== "off" || !env.isProduction },
  ],
})
export class InvoicingPlugin {}
