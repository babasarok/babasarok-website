import { useEffect, useState, type ReactElement } from "react";
import {
  api,
  BUILT_IN_NAV_SECTION_IDS,
  Button,
  defineDashboardExtension,
  Page,
  PageActionBar,
  PageBlock,
  PageLayout,
  PageTitle,
} from "@vendure/dashboard";
import { graphql } from "@/gql";
import { isLanguage, LANGUAGES, type Language } from "../../shared/languages";
import { ErrorNotice, FilterSelect } from "../shared";

const emailTemplateCatalogQuery = graphql(`
  query EmailTemplateCatalog {
    emailTemplateCatalog {
      name
      title
      scenarios {
        id
        label
      }
    }
  }
`);

const emailTemplatePreviewQuery = graphql(`
  query EmailTemplatePreview($template: String!, $scenario: String!, $languageCode: String!) {
    emailTemplatePreview(template: $template, scenario: $scenario, languageCode: $languageCode) {
      template
      scenario
      languageCode
      renderedLanguageCode
      subject
      body
    }
  }
`);

const LANGUAGE_LABELS: Record<Language, string> = {
  hu: "Magyar",
  en: "Angol",
  sk: "Szlovák",
};

const LANGUAGE_NAMES: Record<Language, string> = {
  hu: "magyar",
  en: "angol",
  sk: "szlovák",
};

const LANGUAGE_PHRASES: Record<Language, string> = {
  hu: "a magyar",
  en: "az angol",
  sk: "a szlovák",
};

interface ScenarioOption {
  id: string;
  label: string;
}

interface TemplateOption {
  name: string;
  title: string;
  scenarios: ScenarioOption[];
}

interface Selection {
  templateName: string;
  scenarioId: string;
}

interface Preview {
  template: string;
  scenario: string;
  languageCode: string;
  renderedLanguageCode: string;
  subject: string;
  body: string;
}

function languageName(code: string): string {
  return isLanguage(code) ? LANGUAGE_NAMES[code] : code;
}

function languagePhrase(code: string): string {
  return isLanguage(code) ? LANGUAGE_PHRASES[code] : code;
}

function languageItems(): Record<string, string> {
  return Object.fromEntries(LANGUAGES.map((code) => [code, LANGUAGE_LABELS[code]]));
}

function scenarioItems(scenarios: readonly ScenarioOption[]): Record<string, string> {
  return Object.fromEntries(scenarios.map((scenario) => [scenario.id, scenario.label]));
}

function FallbackNotice({ preview }: { preview: Preview }): ReactElement | null {
  if (preview.renderedLanguageCode === preview.languageCode) {
    return null;
  }

  return (
    <p className="text-muted-foreground text-sm" role="status">
      Ehhez a sablonhoz nincs {languageName(preview.languageCode)} változat, ezért{" "}
      {languagePhrase(preview.renderedLanguageCode)} (alap) sablon látható.
    </p>
  );
}

defineDashboardExtension({
  routes: [
    {
      path: "/email-templates",
      component: () => <EmailTemplatesPage />,
      navMenuItem: {
        sectionId: BUILT_IN_NAV_SECTION_IDS.Settings,
        id: "email-templates",
        title: "E-mail sablonok",
      },
    },
  ],
});

function EmailTemplatesPage(): ReactElement {
  const [templates, setTemplates] = useState<TemplateOption[] | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [language, setLanguage] = useState<Language>("hu");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  useEffect(() => {
    let cancelled = false;

    api
      .query(emailTemplateCatalogQuery, {})
      .then((result) => {
        if (cancelled) {
          return;
        }

        const options: TemplateOption[] = result.emailTemplateCatalog.map((template) => ({
          name: template.name,
          title: template.title,
          scenarios: template.scenarios.map((scenario) => ({
            id: scenario.id,
            label: scenario.label,
          })),
        }));

        setTemplates(options);
        setCatalogError(null);

        const firstTemplate = options.at(0);
        const firstScenario = firstTemplate?.scenarios.at(0);

        if (firstTemplate !== undefined && firstScenario !== undefined) {
          setSelection({ templateName: firstTemplate.name, scenarioId: firstScenario.id });
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setCatalogError(String(error));
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (selection === null) {
      return;
    }

    let cancelled = false;
    setLoadingPreview(true);

    api
      .query(emailTemplatePreviewQuery, {
        template: selection.templateName,
        scenario: selection.scenarioId,
        languageCode: language,
      })
      .then((result) => {
        if (cancelled) {
          return;
        }

        setPreview({ ...result.emailTemplatePreview });
        setPreviewError(null);
      })
      .catch((error: unknown) => {
        if (cancelled) {
          return;
        }

        setPreview(null);
        setPreviewError(String(error));
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingPreview(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selection, language]);

  const selectedTemplate = templates?.find((template) => template.name === selection?.templateName);
  const scenarios = selectedTemplate?.scenarios ?? [];

  return (
    <Page pageId="email-templates">
      <PageTitle>E-mail sablonok</PageTitle>
      <PageActionBar>
        <FilterSelect
          value={language}
          items={languageItems()}
          onChange={(value) => {
            if (isLanguage(value)) {
              setLanguage(value);
            }
          }}
        />
        {scenarios.length > 1 && (
          <FilterSelect
            value={selection?.scenarioId ?? ""}
            items={scenarioItems(scenarios)}
            onChange={(value) => {
              setSelection((current) =>
                current === null ? null : { ...current, scenarioId: value }
              );
            }}
          />
        )}
      </PageActionBar>
      <PageLayout>
        <PageBlock column="main" blockId="email-template-preview" title="Előnézet">
          {previewError !== null && <ErrorNotice message={previewError} />}
          {preview === null && previewError === null && (
            <p className="text-muted-foreground text-sm">
              {loadingPreview ? "Betöltés…" : "Válassz sablont."}
            </p>
          )}
          {preview !== null && (
            <div className="flex flex-col gap-3">
              <FallbackNotice preview={preview} />
              <div className="rounded border px-3 py-2 text-sm">
                <span className="text-muted-foreground">Tárgy: </span>
                <span className="font-medium">{preview.subject}</span>
              </div>
              <iframe
                title={`${selectedTemplate?.title ?? preview.template} — ${languageName(
                  preview.renderedLanguageCode
                )}`}
                srcDoc={preview.body}
                sandbox=""
                className="h-[70vh] min-h-100 w-full rounded border bg-white"
              />
              {loadingPreview && <p className="text-muted-foreground text-xs">Betöltés…</p>}
            </div>
          )}
        </PageBlock>
        <PageBlock column="side" blockId="email-template-list" title="Sablonok">
          {catalogError !== null && <ErrorNotice message={catalogError} />}
          {templates === null && catalogError === null && (
            <p className="text-muted-foreground text-sm">Betöltés…</p>
          )}
          {templates !== null && (
            <div className="flex flex-col gap-1">
              {templates.map((template) => (
                <Button
                  key={template.name}
                  type="button"
                  variant={selection?.templateName === template.name ? "secondary" : "ghost"}
                  aria-pressed={selection?.templateName === template.name}
                  className="w-full justify-start"
                  onClick={() => {
                    const firstScenario = template.scenarios.at(0);

                    if (firstScenario !== undefined) {
                      setSelection({
                        templateName: template.name,
                        scenarioId: firstScenario.id,
                      });
                    }
                  }}
                >
                  {template.title}
                </Button>
              ))}
            </div>
          )}
        </PageBlock>
      </PageLayout>
    </Page>
  );
}
