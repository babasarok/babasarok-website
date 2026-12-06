import rss from "@astrojs/rss";
import type { APIRoute } from "astro";
import { getCollection } from "astro:content";
import { brandFromRequest, getBrand } from "@/lib/brand";
import { defaultLocale, entrySlugFromId, localeFromEntryId, localizedPath } from "@/lib/i18n";

export const prerender = false;

export const GET: APIRoute = async (context) => {
  const blog = (await getCollection("blog")).filter(
    (post) => localeFromEntryId(post.id) === defaultLocale
  );
  return rss({
    title: getBrand(brandFromRequest(context.request)).name,
    description: "Unique, handmade baby gear",
    site: context.site ?? new URL("https://babasarok.net"),
    items: blog.map((post) => ({
      title: post.data.title,
      link: localizedPath(`/blog/${entrySlugFromId(post.id)}/`, defaultLocale),
    })),
    customData: `<language>${defaultLocale}</language>`,
  });
};
