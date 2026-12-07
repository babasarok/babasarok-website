import { LanguageCode } from "@vendure/core";
import type { Language } from "./shared/languages";

export const VENDURE_LANGUAGE_CODES = {
  hu: LanguageCode.hu,
  en: LanguageCode.en,
  sk: LanguageCode.sk,
} as const satisfies Record<Language, LanguageCode>;
