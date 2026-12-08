import rss from "@astrojs/rss";
import type { APIContext } from "astro";
import { getCollection } from "astro:content";
import { brandFromRequest, getBrand } from "@/lib/brand";
import { entrySlugFromId, localeFromEntryId, localizedPath, type Locale } from "@/lib/i18n";
import { createI18n } from "@/lib/i18next";

/** The locale's blog as an RSS feed. */
export async function blogFeed(context: APIContext, locale: Locale): Promise<Response> {
  const blog = (await getCollection("blog")).filter(
    (post) => localeFromEntryId(post.id) === locale
  );

  return rss({
    title: getBrand(brandFromRequest(context.request)).name,
    description: createI18n(locale).t("rss.description"),
    site: context.site ?? new URL("https://babasarok.net"),
    items: blog.map((post) => ({
      title: post.data.title,
      link: localizedPath(`/blog/${entrySlugFromId(post.id)}/`, locale),
    })),
    customData: `<language>${locale}</language>`,
  });
}
