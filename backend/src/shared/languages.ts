/**
 * The languages buyers use: the site's locales, the server's message tables
 * and the languages every channel offers derive from this list. Hungarian is
 * the catalog's source language; the others are its translations.
 */
export const LANGUAGES = ["hu", "en", "sk"] as const;

export type Language = (typeof LANGUAGES)[number];

export const SOURCE_LANGUAGE = "hu" satisfies Language;

export type TranslationLanguage = Exclude<Language, typeof SOURCE_LANGUAGE>;

export const TRANSLATION_LANGUAGES = LANGUAGES.filter(
  (language): language is TranslationLanguage => language !== SOURCE_LANGUAGE
);

export function isLanguage(value: string): value is Language {
  const candidates: readonly string[] = LANGUAGES;
  return candidates.includes(value);
}

export function isTranslationLanguage(value: string): value is TranslationLanguage {
  return isLanguage(value) && value !== SOURCE_LANGUAGE;
}
