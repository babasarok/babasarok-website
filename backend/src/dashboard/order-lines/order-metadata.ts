import { z } from "zod";

export const OrderMetadataEntitySchema = z.object({
  customFields: z
    .object({
      message: z.string().nullish(),
      paymentChoice: z.string().nullish(),
      languageCode: z.string().nullish(),
      originDomain: z.string().nullish(),
      vatMode: z.string().nullish(),
    })
    .nullish(),
});

export interface OrderMetadataItem {
  label: string;
  value: string;
}

export interface OrderMetadataView {
  message: string | null;
  items: OrderMetadataItem[];
}

const PAYMENT_CHOICE_LABELS: Record<string, string> = {
  barion: "Barion",
  "bank-transfer": "Banki átutalás",
};

const LANGUAGE_LABELS: Record<string, string> = {
  hu: "Magyar (hu)",
  en: "Angol (en)",
  sk: "Szlovák (sk)",
};

const VAT_MODE_LABELS: Record<string, string> = {
  aam: "Alanyi adómentes (AAM)",
  standard: "ÁFA-s (27%)",
};

function labelFromMap(raw: string | null | undefined, map: Record<string, string>): string | null {
  const trimmed = raw?.trim() ?? "";

  if (trimmed === "") {
    return null;
  }

  return map[trimmed] ?? trimmed;
}

export function buildOrderMetadataView(entity: unknown): OrderMetadataView | null {
  const parsed = OrderMetadataEntitySchema.safeParse(entity);

  if (!parsed.success || !parsed.data.customFields) {
    return null;
  }

  const { message, paymentChoice, languageCode, originDomain, vatMode } = parsed.data.customFields;
  const trimmedMessage = message?.trim() ?? "";
  const items: OrderMetadataItem[] = [];
  const paymentLabel = labelFromMap(paymentChoice, PAYMENT_CHOICE_LABELS);

  if (paymentLabel !== null) {
    items.push({ label: "Fizetési mód", value: paymentLabel });
  }

  const languageLabel = labelFromMap(languageCode, LANGUAGE_LABELS);

  if (languageLabel !== null) {
    items.push({ label: "Rendelés nyelve", value: languageLabel });
  }

  const domain = originDomain?.trim() ?? "";

  if (domain !== "") {
    items.push({ label: "Rendelés domainje", value: domain });
  }

  const vatLabel = labelFromMap(vatMode, VAT_MODE_LABELS);

  if (vatLabel !== null) {
    items.push({ label: "ÁFA mód (leadáskor)", value: vatLabel });
  }

  if (trimmedMessage === "" && items.length === 0) {
    return null;
  }

  return {
    message: trimmedMessage === "" ? null : trimmedMessage,
    items,
  };
}
