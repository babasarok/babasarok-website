/**
 * The site config loader — the one remaining Tina client read. The catalog
 * lives in Vendure (see `src/lib/catalog`); this only fetches Tina's global
 * `config.json` (menus, contact details, SEO) and pipes it through
 * `requestWithMetadata()` so the editor overlay flows in when the page renders
 * inside the admin iframe.
 *
 * The brand identity (name, logos, favicons, theme color, copyright) is not
 * config — it lives in `src/lib/brand.ts`, one entry per serving domain.
 */
import { requestWithMetadata } from "@tinacms/astro/data";
import client from "../../tina/__generated__/client";
import {
  AssertTrue,
  type IfEquals,
  type RecursiveDiff,
  type RecursivelyNullableToUndefined,
  type RecursivelyRemoveKeys,
  type RecursiveRequired,
} from "./typeHelpers";

import type { InferEntrySchema } from "astro:content";
import type { Locale } from "./i18n";

type CmsConfig = RecursivelyNullableToUndefined<
  RecursivelyRemoveKeys<
    Awaited<ReturnType<typeof client.queries.config>>["data"]["config"],
    `_${string}`
  >
>;

type AstroConfig = RecursiveRequired<InferEntrySchema<"config">>;
type ConfigDiff = RecursiveDiff<Omit<CmsConfig, "id">, AstroConfig>;
AssertTrue<IfEquals<ConfigDiff, never>>();

export const getConfig = async (
  locale: Locale
): Promise<RecursiveRequired<Omit<CmsConfig, "id">>> => {
  const result = await requestWithMetadata(
    client.queries.config({ relativePath: `${locale}/config.json` })
  );

  return {
    blogPageURL: result.data.config.blogPageURL ?? undefined,
    contactLink: result.data.config.contactLink ?? undefined,
    description: result.data.config.description ?? undefined,
    ogLocale: result.data.config.ogLocale ?? undefined,
    pagination: {
      pagerSize: result.data.config.pagination?.pagerSize ?? undefined,
    },
    fabformURL: result.data.config.fabformURL ?? undefined,
    titleAddition: result.data.config.titleAddition ?? undefined,
    titleSeparator: result.data.config.titleSeparator ?? undefined,
    social: (result.data.config.social ?? []).map((social) => ({
      icon: social?.icon ?? undefined,
      url: social?.url ?? undefined,
      weight: social?.weight ?? undefined,
    })),
    mainMenu: (result.data.config.mainMenu ?? []).map((menu) => ({
      name: menu?.name ?? undefined,
      url: menu?.url ?? undefined,
      weight: menu?.weight ?? undefined,
    })),
    sitemapMenu: (result.data.config.sitemapMenu ?? []).map((menu) => ({
      name: menu?.name ?? undefined,
      url: menu?.url ?? undefined,
      weight: menu?.weight ?? undefined,
    })),
    address: {
      phone: result.data.config.address?.phone ?? undefined,
      email: result.data.config.address?.email ?? undefined,
      address: result.data.config.address?.address ?? undefined,
      openingHours: result.data.config.address?.openingHours ?? undefined,
    },
    footerContact: {
      title: result.data.config.footerContact?.title ?? undefined,
      button: result.data.config.footerContact?.button ?? undefined,
      topTitle: result.data.config.footerContact?.topTitle ?? undefined,
    },
  };
};
