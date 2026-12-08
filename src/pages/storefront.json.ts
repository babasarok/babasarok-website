import type { APIRoute } from "astro";
import { resolveStorefrontResponse, STOREFRONT_OVERRIDE_COOKIE } from "@/lib/storefront/policy";

export const prerender = false;

export const GET: APIRoute = ({ cache, request, cookies }) => {
  cache.set(false);

  return Response.json(
    resolveStorefrontResponse(request.cf?.country, cookies.get(STOREFRONT_OVERRIDE_COOKIE)?.value),
    { headers: { "Cache-Control": "private, no-store" } }
  );
};
