import type { APIRoute } from "astro";

import { brandFromRequest, getBrand } from "@/lib/brand";

export const prerender = false;

export const GET: APIRoute = (context) => {
  const brand = getBrand(brandFromRequest(context.request));
  const manifest = {
    name: brand.name,
    short_name: brand.name,
    icons: [
      { src: brand.favicons.android192, sizes: "192x192", type: "image/png" },
      { src: brand.favicons.android512, sizes: "512x512", type: "image/png" },
    ],
    theme_color: "#ffffff",
    background_color: "#ffffff",
    display: "standalone",
  };

  return Response.json(manifest, {
    headers: { "Content-Type": "application/manifest+json" },
  });
};
