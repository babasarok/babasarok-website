import type { APIRoute } from "astro";
import { defaultLocale } from "@/lib/i18n";
import { blogFeed } from "@/lib/rss";

export const prerender = false;

export const GET: APIRoute = (context) => blogFeed(context, defaultLocale);
