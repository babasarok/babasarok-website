import { readdir } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { LANGUAGES, type Language } from "../../shared/languages";
import { formatMoney } from "./order-email-view";
import {
  EMAIL_TEMPLATE_CATALOG,
  type EmailTemplateDefinition,
  type EmailTemplateScenarioDefinition,
} from "./email-template-catalog";
import { renderEmailTemplatePreview } from "./email-template-preview";
import type { RenderedEmailTemplatePreview } from "./email-template-preview";
import { emailTemplatesPath, LocaleTemplateLoader } from "./localized-template-loader";

const loader = new LocaleTemplateLoader(emailTemplatesPath());

function templateDefinition(name: string): EmailTemplateDefinition {
  const definition = EMAIL_TEMPLATE_CATALOG.find((entry) => entry.name === name);

  if (definition === undefined) {
    throw new Error(`No catalog entry: ${name}`);
  }

  return definition;
}

function scenarioDefinition(
  template: EmailTemplateDefinition,
  id: string
): EmailTemplateScenarioDefinition {
  const scenario = template.scenarios.find((entry) => entry.id === id);

  if (scenario === undefined) {
    throw new Error(`No scenario ${id} on ${template.name}`);
  }

  return scenario;
}

async function render(
  templateName: string,
  scenarioId: string,
  language: Language = "hu"
): Promise<RenderedEmailTemplatePreview> {
  const template = templateDefinition(templateName);

  return renderEmailTemplatePreview(
    loader,
    template,
    scenarioDefinition(template, scenarioId),
    language
  );
}

describe("email template catalog", () => {
  it("lists every template directory once, with unique scenarios", async () => {
    const entries = await readdir(emailTemplatesPath(), { withFileTypes: true });
    const directories = entries
      .filter((entry) => entry.isDirectory() && entry.name !== "partials")
      .map((entry) => entry.name)
      .toSorted();
    const names = EMAIL_TEMPLATE_CATALOG.map((template) => template.name);

    expect(names.toSorted()).toEqual(directories);
    expect(new Set(names).size).toBe(names.length);

    for (const template of EMAIL_TEMPLATE_CATALOG) {
      expect(template.scenarios.length).toBeGreaterThan(0);
      expect(new Set(template.scenarios.map((scenario) => scenario.id)).size).toBe(
        template.scenarios.length
      );
    }
  });

  it("renders every scenario in every language without unresolved handlebars", async () => {
    for (const template of EMAIL_TEMPLATE_CATALOG) {
      for (const scenario of template.scenarios) {
        for (const language of LANGUAGES) {
          const preview = await renderEmailTemplatePreview(loader, template, scenario, language);

          expect(preview.subject, `${template.name}/${scenario.id}/${language}`).not.toBe("");
          expect(preview.subject, `${template.name}/${scenario.id}/${language}`).not.toContain(
            "{{"
          );
          expect(preview.body, `${template.name}/${scenario.id}/${language}`).not.toContain("{{");
          expect(preview.body, `${template.name}/${scenario.id}/${language}`).toMatch(/^\s*<html/);
        }
      }
    }
  });
});

describe("email template previews", () => {
  it("reports a missing translation and renders the Hungarian fallback", async () => {
    const preview = await render("order-notification", "full", "en");

    expect(preview.renderedLanguageCode).toBe("hu");
    expect(preview.subject).toContain("Új rendelés");
    expect(preview.body).toMatch(/Új rendelés\s+érkezett:/);
  });

  it("uses translated template bodies and subjects when they exist", async () => {
    const english = await render("order-confirmation", "barion", "en");

    expect(english.renderedLanguageCode).toBe("en");
    expect(english.subject).toBe("Thank you for your order: A7K2M9Q4R8T3X6VP");
    expect(english.body).toContain("Dear customer");

    const slovak = await render("gls-shipped", "home", "sk");

    expect(slovak.renderedLanguageCode).toBe("sk");
  });

  it("covers the order confirmation payment and delivery branches", async () => {
    const bankTransfer = await render("order-confirmation", "bank-transfer", "hu");

    expect(bankTransfer.body).toContain("Utalási adatok");
    expect(bankTransfer.body).toContain("11700000-00000000-00000000");
    expect(bankTransfer.body).toContain("DÍJ-2026-0042");
    expect(bankTransfer.body).toContain("Számlázási adatok");
    expect(bankTransfer.body).toContain("Kézműves Kft.");
    expect(bankTransfer.body).toContain("Adószám:");
    expect(bankTransfer.body).toContain("Szett kedvezmény");
    expect(bankTransfer.body).toContain("KOSAR10");
    expect(bankTransfer.body).toContain("ajándékcsomagolással");
    expect(bankTransfer.body).toContain("Bébi ágynemű szett");
    expect(bankTransfer.body).toContain("Bébi takaró");

    const englishTransfer = await render("order-confirmation", "bank-transfer", "en");

    expect(englishTransfer.body).toContain("IBAN");
    expect(englishTransfer.body).toContain("SWIFT/BIC");
    expect(englishTransfer.body).toContain("HU42 1170");

    const unissued = await render("order-confirmation", "bank-transfer-unissued", "hu");

    expect(unissued.body).toContain("a díjbekérő száma");
    expect(unissued.body).toContain("Azonos a szállítási címmel");
    expect(unissued.body).not.toContain("DÍJ-2026");

    const unissuedEnglish = await render("order-confirmation", "bank-transfer-unissued", "en");

    expect(unissuedEnglish.body).not.toContain("IBAN");
    expect(unissuedEnglish.body).toContain("the pro forma's number");

    const barion = await render("order-confirmation", "barion", "hu");

    expect(barion.body).toContain("Barion biztonságos");
    expect(barion.body).toContain("Fizetés folytatása");
    expect(barion.body).toContain("token=sample-payment-token");
    expect(barion.body).not.toContain("Utalási adatok");
    expect(barion.body).not.toContain("előleg tartozik");

    const readyMadePickup = await render("order-confirmation", "barion-pickup-ready-made", "hu");

    expect(readyMadePickup.body).toContain("Szerencs Csomagautomata");
    expect(readyMadePickup.body).toContain("Megrendelésed megérkezett hozzánk.");
    expect(readyMadePickup.body).not.toContain("nekilátunk");
    expect(readyMadePickup.body).not.toContain("Számlázási adatok");

    const codBarion = await render("order-confirmation", "cod-barion", "hu");
    const deposit = formatMoney(6000, { currencyCode: "HUF" }, "hu");

    expect(codBarion.body).toContain("előleg tartozik");
    expect(codBarion.body).toContain(deposit);
    expect(codBarion.body).toContain("Fizetés folytatása");

    const codTransfer = await render("order-confirmation", "cod-bank-transfer", "hu");

    expect(codTransfer.body).toContain("előleg tartozik");
    expect(codTransfer.body).toContain("Utalási adatok");
    expect(codTransfer.body).toContain("DÍJ-2026-0043");
    expect(codTransfer.body).toContain(deposit);

    const codPaymentPage = await render("order-confirmation", "cod-payment-page", "hu");

    expect(codPaymentPage.body).toContain("előleg tartozik");
    expect(codPaymentPage.body).toContain("megnyíló fizetési oldalon");
    expect(codPaymentPage.body).not.toContain("Fizetés folytatása");
    expect(codPaymentPage.body).not.toContain("Utalási adatok");

    const paymentPage = await render("order-confirmation", "payment-page", "hu");

    expect(paymentPage.body).toContain("A rendelés teljes összegét a rendelés után megnyíló");
    expect(paymentPage.body).not.toContain("előleg tartozik");
  });

  it("covers the owner order notification branches", async () => {
    const full = await render("order-notification", "full", "hu");

    expect(full.body).toMatch(/Új rendelés\s+érkezett:/);
    expect(full.body).toContain("[RAKTÁRI]");
    expect(full.body).toContain("/product-variants/108");
    expect(full.body).toContain("Kézműves Kft.");
    expect(full.body).toContain("Adószám:");
    expect(full.body).toContain("Szett kedvezmény");
    expect(full.body).toContain("KOSAR10");
    expect(full.body).toContain("ajándékcsomagolással");
    expect(full.body).toContain("Admin:");

    const pickup = await render("order-notification", "pickup-ready-made", "hu");

    expect(pickup.body).toContain("Szerencs Csomagautomata");
    expect(pickup.body).toContain("/product-variants/108");
    expect(pickup.body).not.toContain("Számlázási adatok");

    const sameAsDelivery = await render("order-notification", "same-as-delivery", "hu");

    expect(sameAsDelivery.body).toContain("Azonos a szállítási címmel");
  });

  it("covers the GLS buyer and owner branches", async () => {
    const shippedHome = await render("gls-shipped", "home", "hu");

    expect(shippedHome.body).toContain("GLS nyomkövetés");
    expect(shippedHome.body).toContain("33512345678");
    expect(shippedHome.body).not.toContain("átvételi pontba kézbesítjük");

    const shippedPickup = await render("gls-shipped", "pickup-point", "hu");

    expect(shippedPickup.body).toContain("Szerencs Posta, Rákóczi út 80., Szerencs");

    const arrivedShop = await render("gls-arrived", "pickup-point", "hu");

    expect(arrivedShop.body).toContain("Szerencs Posta, Rákóczi út 80., Szerencs");
    expect(arrivedShop.body).not.toContain("0–24 órában");

    const arrivedLocker = await render("gls-arrived", "parcel-locker", "hu");

    expect(arrivedLocker.body).toContain("Szerencs Csomagautomata");
    expect(arrivedLocker.body).toContain("0–24 órában");

    const problem = await render("gls-parcel-problem", "problem", "hu");

    expect(problem.subject).toContain("GLS-probléma");
    expect(problem.body).toContain("GLS státusz:");
    expect(problem.body).toContain("99");
    expect(problem.body).toContain("A csomag sérült állapotban érkezett.");

    const withOrder = await render("gls-poll-failure", "with-order", "hu");

    expect(withOrder.subject).toContain("A7K2M9Q4R8T3X6VP");
    expect(withOrder.body).toContain("A7K2M9Q4R8T3X6VP");
    expect(withOrder.body).toContain("33512345678");

    const withoutOrder = await render("gls-poll-failure", "without-order", "hu");

    expect(withoutOrder.subject).toBe("GLS státusz-lekérdezési hiba");
    expect(withoutOrder.body).toContain("sorozatban többször sikertelen");
    expect(withoutOrder.body).toContain("https://babasarok.net/dashboard/orders");
    expect(withoutOrder.body).not.toContain("A7K2M9Q4R8T3X6VP");
  });

  it("covers the invoicing and Barion owner alerts", async () => {
    const szamlazz = await render("szamlazz-flag", "flag", "hu");

    expect(szamlazz.body).toContain("Számlázz.hu-figyelmeztetés");
    expect(szamlazz.body).toContain("Ellenőrizd az adószámot");
    expect(szamlazz.body).toContain("https://babasarok.net/dashboard/orders/42");

    const barion = await render("barion-alert", "alert", "hu");

    expect(barion.body).toContain("Barion-fizetés figyelmeztetés");
    expect(barion.body).toContain("Ellenőrizd a tranzakciót");
  });

  it("covers the transfer details variants", async () => {
    const withReference = await render("transfer-details", "with-reference", "hu");

    expect(withReference.body).toContain("Utalási adatok");
    expect(withReference.body).toContain("DÍJ-2026-0042");
    expect(withReference.body).not.toContain("IBAN");

    const withReferenceEnglish = await render("transfer-details", "with-reference", "en");

    expect(withReferenceEnglish.body).toContain("IBAN");
    expect(withReferenceEnglish.body).toContain("SWIFT/BIC");
    expect(withReferenceEnglish.body).toContain("DÍJ-2026-0042");

    const withoutReference = await render("transfer-details", "without-reference", "hu");

    expect(withoutReference.body).toContain("a díjbekérő száma");
    expect(withoutReference.body).not.toContain("DÍJ-2026");

    const withoutReferenceEnglish = await render("transfer-details", "without-reference", "en");

    expect(withoutReferenceEnglish.body).toContain("the pro forma's number");
    expect(withoutReferenceEnglish.body).not.toContain("IBAN");
    expect(withoutReferenceEnglish.body).not.toContain("SWIFT/BIC");
  });

  it("covers the order link, payment request, remainder and Posta emails", async () => {
    const orderLink = await render("order-link", "link", "hu");

    expect(orderLink.subject).toContain("A rendelésed megnyitható");
    expect(orderLink.body).toContain("/hu/orders/A7K2M9Q4R8T3X6VP");
    expect(orderLink.body).toContain("?t=sample-order-token");

    const both = await render("additional-payment-required", "barion-and-transfer", "hu");
    const deficit = formatMoney(12_500, { currencyCode: "HUF" }, "hu");

    expect(both.body).toContain("bankkártyás fizetés");
    expect(both.body).toContain("banki átutalás");
    expect(both.body).toContain(deficit);

    const transferOnly = await render("additional-payment-required", "transfer-only", "hu");

    expect(transferOnly.body).toContain("banki átutalás");
    expect(transferOnly.body).not.toContain("bankkártyás fizetés");

    const barionOnly = await render("additional-payment-required", "barion-only", "hu");

    expect(barionOnly.body).toContain("bankkártyás fizetés");
    expect(barionOnly.body).not.toContain("banki átutalás");

    const remainder = await render("cod-remainder-updated", "remainder", "en");

    expect(remainder.renderedLanguageCode).toBe("en");
    expect(remainder.subject).toContain("cash-on-delivery");
    expect(remainder.body).toContain("amount to pay to the courier");
    expect(remainder.body).toContain(formatMoney(6000, { currencyCode: "HUF" }, "en"));

    const posta = await render("posta-order-notification", "order", "hu");

    expect(posta.subject).toContain("Magyar Postás rendelés");
    expect(posta.body).toContain("Magyar Posta házhozszállítás");
    expect(posta.body).toContain("Kovács Anna");
    expect(posta.body).toContain(formatMoney(10_000, { currencyCode: "HUF" }, "hu"));
  });
});
