/**
 * The site's brands — the asset-bearing view of `@babasarok/brand` (ADR 0022,
 * decision 12): both domains serve the same build, and every brand-owned
 * string and asset switches on the visitor's hostname — server-side on
 * on-demand routes and endpoints, client-side on prerendered pages (the
 * inline script in `Base.astro`, driven by `HOST_TO_BRAND`).
 *
 * The brand data itself (name, domain, theme color, copyright) lives in
 * `backend/src/shared/brand.ts` so the backend's emails and payment item
 * names switch on the same map; only the repo-file assets live here.
 */
import type { ImageMetadata } from "astro";

import {
  HOST_TO_BRAND,
  brandFromHost as brandFromHostShared,
  getDefaultBrandId,
  getBrandIdentity,
  traderName,
  type BrandId,
} from "@babasarok/brand";

import babasarokLogo from "@/assets/images/site-navigation/logo.webp";
import babasarokFooterLogo from "@/assets/images/site-navigation/logo-dark.webp";
import bellacotLogo from "@/assets/images/site-navigation/bellacot-logo.svg";
import bellacotFooterLogo from "@/assets/images/site-navigation/bellacot-logo-light.svg";

import babasarokIco from "@/assets/favicons/favicon.ico?no-inline";
import babasarokIcon16 from "@/assets/favicons/favicon-16x16.png?no-inline";
import babasarokIcon32 from "@/assets/favicons/favicon-32x32.png?no-inline";
import babasarokAppleTouchIcon from "@/assets/favicons/apple-touch-icon.png?no-inline";
import babasarokAndroid192 from "@/assets/favicons/android-chrome-192x192.png?no-inline";
import babasarokAndroid512 from "@/assets/favicons/android-chrome-512x512.png?no-inline";
import babasarokSafariPinnedTab from "@/assets/favicons/safari-pinned-tab.svg?no-inline";

import bellacotIco from "@/assets/favicons/bellacot/favicon.ico?no-inline";
import bellacotIcon16 from "@/assets/favicons/bellacot/favicon-16x16.png?no-inline";
import bellacotIcon32 from "@/assets/favicons/bellacot/favicon-32x32.png?no-inline";
import bellacotAppleTouchIcon from "@/assets/favicons/bellacot/apple-touch-icon.png?no-inline";
import bellacotAndroid192 from "@/assets/favicons/bellacot/android-chrome-192x192.png?no-inline";
import bellacotAndroid512 from "@/assets/favicons/bellacot/android-chrome-512x512.png?no-inline";
import bellacotSafariPinnedTab from "@/assets/favicons/bellacot/safari-pinned-tab.svg?no-inline";

interface BrandFavicons {
  ico: string;
  icon16: string;
  icon32: string;
  appleTouchIcon: string;
  android192: string;
  android512: string;
  safariPinnedTab: string;
}

interface BrandAssets {
  logo: ImageMetadata;
  footerLogo: ImageMetadata;
  favicons: BrandFavicons;
}

const brandAssets: Record<BrandId, BrandAssets> = {
  babasarok: {
    logo: babasarokLogo,
    footerLogo: babasarokFooterLogo,
    favicons: {
      ico: babasarokIco,
      icon16: babasarokIcon16,
      icon32: babasarokIcon32,
      appleTouchIcon: babasarokAppleTouchIcon,
      android192: babasarokAndroid192,
      android512: babasarokAndroid512,
      safariPinnedTab: babasarokSafariPinnedTab,
    },
  },
  bellacot: {
    logo: bellacotLogo,
    footerLogo: bellacotFooterLogo,
    favicons: {
      ico: bellacotIco,
      icon16: bellacotIcon16,
      icon32: bellacotIcon32,
      appleTouchIcon: bellacotAppleTouchIcon,
      android192: bellacotAndroid192,
      android512: bellacotAndroid512,
      safariPinnedTab: bellacotSafariPinnedTab,
    },
  },
};

export type { BrandId };
export { HOST_TO_BRAND, traderName };

export interface Brand extends BrandAssets {
  id: BrandId;
  name: string;
  domain: string;
  url: string;
  themeColor: string;
  copyright: string;
}

export function brandFromHost(host: string | null | undefined): BrandId {
  return brandFromHostShared(host);
}

export function brandFromRequest(request: Request): BrandId {
  return brandFromHostShared(request.headers.get("host"));
}

/** Redirects a stable favicon URL to the serving brand's hashed asset. A
 * temporary redirect on purpose: the target URL changes with every build, so
 * it must never be cached past the deployment that served it. */
export function faviconResponse(request: Request, icon: keyof BrandFavicons): Response {
  const brand = getBrand(brandFromRequest(request));
  return new Response(null, {
    status: 302,
    headers: { Location: brand.favicons[icon] },
  });
}

export function getBrand(id: BrandId): Brand {
  return { ...getBrandIdentity(id), ...brandAssets[id] };
}

export function getDefaultBrand(): Brand {
  return getBrand(getDefaultBrandId());
}
