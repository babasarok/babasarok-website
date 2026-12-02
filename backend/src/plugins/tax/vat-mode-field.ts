import { LanguageCode } from "@vendure/core";
import type { VatMode } from "./vat-mode";

/** The dashboard's choices for the channel's and the order's `vatMode` custom field. */
export const VAT_MODE_OPTIONS = [
  { value: "aam", label: [{ languageCode: LanguageCode.hu, value: "Alanyi adómentes (AAM)" }] },
  { value: "standard", label: [{ languageCode: LanguageCode.hu, value: "27% ÁFA" }] },
] satisfies { value: VatMode; label: { languageCode: LanguageCode; value: string }[] }[];
