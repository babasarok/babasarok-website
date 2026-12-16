import { z } from "zod";

const FBP_PATTERN = /^fb\.\d+\.\d+\.\d+$/;
const FBC_PATTERN = /^fb\.\d+\.\d+\.[A-Za-z0-9_-]+$/;
const FBCLID_PATTERN = /^[A-Za-z0-9_-]+$/;

export const MetaFbpSchema = z
  .string()
  .trim()
  .max(256)
  .regex(FBP_PATTERN, "Expected _fbp format: fb.<subdomainIndex>.<unixMs>.<random>");

export const MetaFbcSchema = z
  .string()
  .trim()
  .max(512)
  .regex(FBC_PATTERN, "Expected _fbc format: fb.<subdomainIndex>.<unixMs>.<fbclid>");

export const MetaUserAgentSchema = z.string().trim().min(1).max(1024);

export interface MetaHandles {
  fbp?: string;
  fbc?: string;
}

function readCookieValue(cookieHeader: string, name: string): string | undefined {
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");

    if (separator === -1) {
      continue;
    }

    const key = part.slice(0, separator).trim();

    if (key !== name) {
      continue;
    }

    const raw = part.slice(separator + 1).trim();

    if (!raw) {
      return undefined;
    }

    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }

  return undefined;
}

export function buildMetaFbcFromFbclid(
  fbclid: string,
  nowMs: number = Date.now()
): string | undefined {
  const trimmed = fbclid.trim();

  if (!FBCLID_PATTERN.test(trimmed)) {
    return undefined;
  }

  const candidate = `fb.1.${Math.trunc(nowMs)}.${trimmed}`;
  const parsed = MetaFbcSchema.safeParse(candidate);

  return parsed.success ? parsed.data : undefined;
}

export function parseMetaHandlesFromCookie(
  cookieHeader: string,
  fbclid?: string | null,
  nowMs?: number
): MetaHandles {
  const rawFbp = readCookieValue(cookieHeader, "_fbp");
  const rawFbc = readCookieValue(cookieHeader, "_fbc");
  const parsedFbp = MetaFbpSchema.safeParse(rawFbp);
  const parsedFbc = MetaFbcSchema.safeParse(rawFbc);
  const handles: MetaHandles = {};

  if (parsedFbp.success) {
    handles.fbp = parsedFbp.data;
  }

  if (parsedFbc.success) {
    handles.fbc = parsedFbc.data;
  } else if (fbclid) {
    const derived = buildMetaFbcFromFbclid(fbclid, nowMs);

    if (derived) {
      handles.fbc = derived;
    }
  }

  return handles;
}
