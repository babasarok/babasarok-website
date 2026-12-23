import { describe, expect, it } from "vitest";
import { emailTemplatesPath, LocaleTemplateLoader } from "./localized-template-loader";

const loader = new LocaleTemplateLoader(emailTemplatesPath());

describe("LocaleTemplateLoader", () => {
  it("loads the requested language variant", async () => {
    const loaded = await loader.resolveTemplate("en", {
      type: "order-confirmation",
      templateName: "body.hbs",
    });

    expect(loaded.language).toBe("en");
    expect(loaded.content).toContain("Dear customer");
  });

  it("uses the base template for Hungarian", async () => {
    const loaded = await loader.resolveTemplate("hu", {
      type: "order-confirmation",
      templateName: "body.hbs",
    });

    expect(loaded.language).toBe("hu");
    expect(loaded.content).toContain("Kedves vásárlónk");
  });

  it("falls back to the Hungarian base template when a translation is missing", async () => {
    const loaded = await loader.resolveTemplate("en", {
      type: "order-notification",
      templateName: "body.hbs",
    });

    expect(loaded.language).toBe("hu");
    expect(loaded.content).toContain("Új rendelés");
  });
});
