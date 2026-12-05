import type { APIRoute } from "astro";
import { EUR_STOREFRONT_TOKEN } from "astro:env/server";
import { resolveStorefrontResponse, STOREFRONT_OVERRIDE_COOKIE } from "@/lib/storefront/policy";

export const prerender = false;

export const GET: APIRoute = ({ cache, request, cookies }) => {
  cache.set(false);

  return Response.json(
    resolveStorefrontResponse(
      request.cf?.country,
      cookies.get(STOREFRONT_OVERRIDE_COOKIE)?.value,
      EUR_STOREFRONT_TOKEN
    ),
    { headers: { "Cache-Control": "private, no-store" } }
  );
};
