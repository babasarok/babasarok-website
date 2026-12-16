import { LanguageCode, type CustomFieldConfig } from "@vendure/core";
import type { z } from "zod";
import { MetaFbcSchema, MetaFbpSchema, MetaUserAgentSchema } from "../../shared/meta-handle";

function validateOptional(schema: z.ZodType<string>, value: unknown): string | undefined {
  if (value === null || value === undefined || value === "") {
    return undefined;
  }

  const parsed = schema.safeParse(value);

  return parsed.success ? undefined : (parsed.error.issues[0]?.message ?? "Invalid value");
}

export const META_ORDER_FIELDS: CustomFieldConfig[] = [
  {
    name: "metaFbp",
    type: "string",
    length: 256,
    nullable: true,
    ui: { dashboard: false },
    validate: (value) => validateOptional(MetaFbpSchema, value),
    label: [{ languageCode: LanguageCode.hu, value: "Meta böngésző azonosító (_fbp)" }],
  },
  {
    name: "metaFbc",
    type: "string",
    length: 512,
    nullable: true,
    ui: { dashboard: false },
    validate: (value) => validateOptional(MetaFbcSchema, value),
    label: [{ languageCode: LanguageCode.hu, value: "Meta kattintás azonosító (_fbc)" }],
  },
  {
    name: "metaUserAgent",
    type: "string",
    length: 1024,
    nullable: true,
    ui: { dashboard: false },
    validate: (value) => validateOptional(MetaUserAgentSchema, value),
    label: [{ languageCode: LanguageCode.hu, value: "Meta böngésző User-Agent" }],
  },
];
