import type { InjectionToken } from "@nestjs/common";
import type { MetaCapiConfig } from "./meta-capi-config";

export interface MetaCapiContentItem {
  id: string;
  quantity: number;
  item_price: number;
}

export interface MetaCapiUserData {
  em?: string[];
  external_id?: string[];
  fbp?: string;
  fbc?: string;
  client_user_agent?: string;
}

export interface MetaCapiCustomData {
  currency: string;
  value: number;
  content_type: "product";
  content_ids: string[];
  contents: MetaCapiContentItem[];
  order_id: string;
}

export interface MetaCapiEvent {
  event_name: "Purchase";
  event_time: number;
  event_id: string;
  event_source_url: string;
  action_source: "website";
  user_data: MetaCapiUserData;
  custom_data: MetaCapiCustomData;
}

export interface MetaCapiSendRequest {
  pixelId: string;
  accessToken: string;
  events: MetaCapiEvent[];
  testEventCode?: string;
}

export interface MetaCapiSendResult {
  eventsReceived: number;
  fbtraceId?: string;
  messages: string[];
}

export type MetaCapiFailure =
  | { kind: "unreachable"; cause: unknown }
  | { kind: "transient"; status: number; code?: number; fbtraceId?: string; message: string }
  | {
      kind: "throttled";
      status: number;
      code: number;
      subcode?: number;
      fbtraceId?: string;
      message: string;
    }
  | {
      kind: "invalidToken";
      status: number;
      code: number;
      subcode?: number;
      fbtraceId?: string;
      message: string;
    }
  | {
      kind: "rejected";
      status: number;
      code?: number;
      subcode?: number;
      fbtraceId?: string;
      message: string;
    };

export class MetaCapiError extends Error {
  constructor(
    public readonly failure: MetaCapiFailure,
    message: string
  ) {
    super(message, failure.kind === "unreachable" ? { cause: failure.cause } : undefined);
    this.name = "MetaCapiError";
  }

  isRetryable(): boolean {
    return (
      this.failure.kind === "unreachable" ||
      this.failure.kind === "transient" ||
      this.failure.kind === "throttled"
    );
  }
}

export interface MetaCapiClient {
  sendEvents(request: MetaCapiSendRequest): Promise<MetaCapiSendResult>;
}

export const META_CAPI_CLIENT: InjectionToken<MetaCapiClient> = Symbol("META_CAPI_CLIENT");
export const META_CAPI_CONFIG: InjectionToken<MetaCapiConfig> = Symbol("META_CAPI_CONFIG");
