import { createHash } from "node:crypto";
import { toMajorUnits } from "../../shared/currency";
import { MetaFbcSchema, MetaFbpSchema, MetaUserAgentSchema } from "../../shared/meta-handle";
import type { MetaCapiContentItem, MetaCapiEvent, MetaCapiUserData } from "./meta-capi-client";
import { BABASAROK_DOMAIN, normalizeOriginDomain } from "./meta-capi-config";

const MAX_EVENT_AGE_SECONDS = 7 * 24 * 60 * 60;

export interface PurchaseOrderLineInput {
  productVariantId: string;
  quantity: number;
  proratedUnitPriceWithTax: number;
}

export interface PurchaseOrderInput {
  orderCode: string;
  currencyCode: string;
  totalWithTax: number;
  eventTimeSeconds: number;
  originDomain: string | null | undefined;
  customerEmail: string | null | undefined;
  metaFbp: string | null | undefined;
  metaFbc: string | null | undefined;
  metaUserAgent: string | null | undefined;
  lines: PurchaseOrderLineInput[];
}

export type PurchaseEvaluation =
  { send: true; event: MetaCapiEvent } | { send: false; reason: "no-handle" | "stale-event" };

function sha256Hex(normalized: string): string {
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

export function normalizeAndHashEmail(email: string): string {
  return sha256Hex(email.trim().toLowerCase());
}

export function hashExternalId(id: string): string {
  return sha256Hex(id.trim().toLowerCase());
}

export function evaluatePurchaseSend(
  input: PurchaseOrderInput,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): PurchaseEvaluation {
  const parsedFbp = MetaFbpSchema.safeParse(input.metaFbp);
  const parsedFbc = MetaFbcSchema.safeParse(input.metaFbc);

  if (!parsedFbp.success && !parsedFbc.success) {
    return { send: false, reason: "no-handle" };
  }

  if (nowSeconds - input.eventTimeSeconds > MAX_EVENT_AGE_SECONDS) {
    return { send: false, reason: "stale-event" };
  }

  const domain = normalizeOriginDomain(input.originDomain) ?? BABASAROK_DOMAIN;
  const userData: MetaCapiUserData = {
    external_id: [hashExternalId(input.orderCode)],
  };

  if (input.customerEmail?.trim()) {
    userData.em = [normalizeAndHashEmail(input.customerEmail)];
  }

  if (parsedFbp.success) {
    userData.fbp = parsedFbp.data;
  }

  if (parsedFbc.success) {
    userData.fbc = parsedFbc.data;
  }

  const parsedUa = MetaUserAgentSchema.safeParse(input.metaUserAgent);

  if (parsedUa.success) {
    userData.client_user_agent = parsedUa.data;
  }

  const contents: MetaCapiContentItem[] = input.lines.map((line) => ({
    id: line.productVariantId,
    quantity: line.quantity,
    item_price: toMajorUnits(line.proratedUnitPriceWithTax, input.currencyCode),
  }));

  const contentIds = [...new Set(contents.map((item) => item.id))];

  return {
    send: true,
    event: {
      event_name: "Purchase",
      event_time: Math.trunc(input.eventTimeSeconds),
      event_id: input.orderCode,
      event_source_url: `https://${domain}/`,
      action_source: "website",
      user_data: userData,
      custom_data: {
        currency: input.currencyCode,
        value: toMajorUnits(input.totalWithTax, input.currencyCode),
        content_type: "product",
        content_ids: contentIds,
        contents,
        order_id: input.orderCode,
      },
    },
  };
}
