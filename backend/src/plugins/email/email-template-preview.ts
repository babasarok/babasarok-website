import type { MessageLanguage } from "../../shared/messages";
import { HandlebarsHtmlGenerator, registerTemplatePartials } from "./handlebars-html-generator";
import type {
  EmailTemplateDefinition,
  EmailTemplateScenarioDefinition,
} from "./email-template-catalog";
import type { LocaleTemplateLoader } from "./localized-template-loader";

export interface RenderedEmailTemplatePreview {
  subject: string;
  body: string;
  renderedLanguageCode: MessageLanguage;
}

export async function renderEmailTemplatePreview(
  loader: LocaleTemplateLoader,
  template: EmailTemplateDefinition,
  scenario: EmailTemplateScenarioDefinition,
  languageCode: MessageLanguage
): Promise<RenderedEmailTemplatePreview> {
  const loaded = await loader.resolveTemplate(languageCode, {
    type: template.name,
    templateName: "body.hbs",
  });
  const partials = await loader.loadPartials();
  registerTemplatePartials(partials);

  const subject = scenario.subject(languageCode);
  const templateVars = { ...scenario.templateVars(languageCode), subject };
  const generated = new HandlebarsHtmlGenerator().generate(
    "",
    "{{ subject }}",
    loaded.content,
    templateVars
  );

  return {
    subject: generated.subject,
    body: generated.body,
    renderedLanguageCode: loaded.language,
  };
}
