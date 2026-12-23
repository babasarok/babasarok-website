import { promises as fs } from "node:fs";
import path from "node:path";
import type { Injector, RequestContext } from "@vendure/core";
import type { LoadTemplateInput, Partial, TemplateLoader } from "@vendure/email-plugin";
import { FileBasedTemplateLoader } from "@vendure/email-plugin";
import { messageLanguage, type MessageLanguage } from "../../shared/messages";

export interface LoadedTemplate {
  content: string;
  language: MessageLanguage;
}

export function emailTemplatesPath(): string {
  return path.join(__dirname, "..", "..", "..", "email-templates");
}

function isNotFound(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

/**
 * Per-language order emails (ADR 0015 decision 5): tries the language
 * variant `<templateName>.<lang>.hbs` first and falls back to the base
 * template, which is Hungarian.
 */
export class LocaleTemplateLoader implements TemplateLoader {
  readonly #fallback: FileBasedTemplateLoader;

  constructor(private readonly templatePath: string) {
    this.#fallback = new FileBasedTemplateLoader(templatePath);
  }

  async loadTemplate(
    _injector: Injector,
    ctx: RequestContext,
    input: LoadTemplateInput
  ): Promise<string> {
    return (await this.resolveTemplate(ctx.languageCode, input)).content;
  }

  async resolveTemplate(
    languageCode: string,
    input: Pick<LoadTemplateInput, "type" | "templateName">
  ): Promise<LoadedTemplate> {
    const language = messageLanguage(languageCode);
    const localized = input.templateName.replace(/(\.hbs)$/, `.${language}$1`);
    const localizedPath = path.join(this.templatePath, input.type, localized);

    try {
      return { content: await fs.readFile(localizedPath, "utf8"), language };
    } catch (error) {
      if (!isNotFound(error)) {
        throw error;
      }

      const basePath = path.join(this.templatePath, input.type, input.templateName);
      return { content: await fs.readFile(basePath, "utf8"), language: "hu" };
    }
  }

  loadPartials(): Promise<Partial[]> {
    return this.#fallback.loadPartials();
  }
}
