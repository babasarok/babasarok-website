import { Args, Query, Resolver } from "@nestjs/graphql";
import { Allow, Permission, UserInputError } from "@vendure/core";
import gql from "graphql-tag";
import { z } from "zod";
import { LANGUAGES, type Language } from "../../shared/languages";
import { EMAIL_TEMPLATE_CATALOG } from "./email-template-catalog";
import { renderEmailTemplatePreview } from "./email-template-preview";
import { emailTemplatesPath, LocaleTemplateLoader } from "./localized-template-loader";

export const emailTemplatePreviewSchema = gql`
  type EmailTemplateScenario {
    id: String!
    label: String!
  }

  type EmailTemplateCatalogEntry {
    name: String!
    title: String!
    scenarios: [EmailTemplateScenario!]!
  }

  type EmailTemplatePreview {
    template: String!
    scenario: String!
    languageCode: String!
    renderedLanguageCode: String!
    subject: String!
    body: String!
  }

  extend type Query {
    emailTemplateCatalog: [EmailTemplateCatalogEntry!]!
    emailTemplatePreview(
      template: String!
      scenario: String!
      languageCode: String!
    ): EmailTemplatePreview!
  }
`;

export interface EmailTemplateCatalogEntryView {
  name: string;
  title: string;
  scenarios: Array<{ id: string; label: string }>;
}

export interface EmailTemplatePreviewView {
  template: string;
  scenario: string;
  languageCode: Language;
  renderedLanguageCode: Language;
  subject: string;
  body: string;
}

const PreviewArgsSchema = z.object({
  template: z.string().min(1),
  scenario: z.string().min(1),
  languageCode: z.enum(LANGUAGES),
});

@Resolver()
export class EmailTemplatePreviewResolver {
  readonly #loader = new LocaleTemplateLoader(emailTemplatesPath());

  @Query()
  @Allow(Permission.ReadSettings)
  emailTemplateCatalog(): EmailTemplateCatalogEntryView[] {
    return EMAIL_TEMPLATE_CATALOG.map((definition) => ({
      name: definition.name,
      title: definition.title,
      scenarios: definition.scenarios.map((scenario) => ({
        id: scenario.id,
        label: scenario.label,
      })),
    }));
  }

  @Query()
  @Allow(Permission.ReadSettings)
  async emailTemplatePreview(
    @Args("template") template: string,
    @Args("scenario") scenario: string,
    @Args("languageCode") languageCode: string
  ): Promise<EmailTemplatePreviewView> {
    const parsed = PreviewArgsSchema.safeParse({ template, scenario, languageCode });

    if (!parsed.success) {
      throw new UserInputError("Érvénytelen e-mail előnézeti kérés.");
    }

    const definition = EMAIL_TEMPLATE_CATALOG.find((entry) => entry.name === parsed.data.template);

    if (definition === undefined) {
      throw new UserInputError(`Ismeretlen e-mail sablon: ${parsed.data.template}`);
    }

    const selectedScenario = definition.scenarios.find(
      (entry) => entry.id === parsed.data.scenario
    );

    if (selectedScenario === undefined) {
      throw new UserInputError(`Ismeretlen e-mail változat: ${parsed.data.scenario}`);
    }

    const rendered = await renderEmailTemplatePreview(
      this.#loader,
      definition,
      selectedScenario,
      parsed.data.languageCode
    );

    return {
      template: definition.name,
      scenario: selectedScenario.id,
      languageCode: parsed.data.languageCode,
      renderedLanguageCode: rendered.renderedLanguageCode,
      subject: rendered.subject,
      body: rendered.body,
    };
  }
}
