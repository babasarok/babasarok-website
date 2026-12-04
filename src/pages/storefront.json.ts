import type { APIRoute } from "astro";
import { EUR_STOREFRONT_TOKEN } from "astro:env/server";
import { resolveStorefrontResponse, STOREFRONT_OVERRIDE_COOKIE } from "@/lib/storefront/policy";

export const prerender = false;

export const GET: APIRoute = ({ cache, request, cookies }) => {
  cache.set(false);

  const selection = resolveStorefrontResponse(
    request.cf?.country,
    cookies.get(STOREFRONT_OVERRIDE_COOKIE)?.value,
    EUR_STOREFRONT_TOKEN
  );

  if (new URL(request.url).searchParams.has("debug-storefront")) {
    return Response.json({
      selection,
      cfType: typeof request.cf,
      cfKeys: request.cf === undefined ? null : Object.keys(request.cf).slice(0, 12),
      country: request.cf?.country ?? null,
      cfIpCountryHeader: request.headers.get("cf-ipcountry"),
    });
  }

  return Response.json(selection, {
    headers: { "Cache-Control": "private, no-store" },
  });
};
