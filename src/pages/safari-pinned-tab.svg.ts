import type { APIRoute } from "astro";

import { faviconResponse } from "@/lib/brand";

export const prerender = false;

export const GET: APIRoute = (context) => faviconResponse(context.request, "safariPinnedTab");
