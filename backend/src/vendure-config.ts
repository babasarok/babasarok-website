import path from "node:path";
import type {
  OrderPlacedStrategy,
  RequestContext,
  StockAllocationStrategy,
  VendureConfig,
} from "@vendure/core";
import {
  Asset,
  configureDefaultOrderProcess,
  defaultPaymentProcess,
  defaultPromotionActions,
  defaultPromotionConditions,
  DefaultJobQueuePlugin,
  DefaultMoneyStrategy,
  DefaultSearchPlugin,
  defaultShippingEligibilityChecker,
  defaultShippingCalculator,
  LanguageCode,
} from "@vendure/core";
import { lifecycleOrderProcess } from "./order-state-process";
import { settledPaymentProcess } from "./payment-state-process";
import { OrderLifecyclePlugin } from "./plugins/order-lifecycle/order-lifecycle.plugin";
import { CatalogPromotionPlugin } from "./plugins/catalog-promotion/catalog-promotion.plugin";
import { AssetServerPlugin } from "@vendure/asset-server-plugin";
import { DashboardPlugin } from "@vendure/dashboard/plugin";
import { EmailPlugin } from "@vendure/email-plugin";
import { GraphiqlPlugin } from "@vendure/graphiql-plugin";
import { DefaultSchedulerPlugin } from "@vendure/core";
import {
  emailTemplatesPath,
  LocaleTemplateLoader,
} from "./plugins/email/localized-template-loader";
import { EmailTemplatePreviewPlugin } from "./plugins/email/email-preview.plugin";
import type { EmailPluginDevModeOptions, EmailPluginOptions } from "@vendure/email-plugin";
import { ASSET_PRESETS, ASSET_QUALITY } from "./shared/asset-presets";
import { PresetOrOriginalStrategy } from "./preset-or-original-strategy";
import { env } from "./env";
import { invoicingRetryDelay } from "./plugins/invoicing/retry-later";
import { GLS_SENDER_FIELD } from "./plugins/gls/gls-sender";
import { GLS_PICKUP_POINT_FIELD } from "./plugins/gls/gls-pickup-point";
import { VAT_MODE_OPTIONS } from "./plugins/tax/vat-mode-field";
import { BANK_ACCOUNT_FIELDS } from "./plugins/bank-transfer/bank-account";
import { transferDetailsHandler } from "./plugins/bank-transfer/transfer-details-email";
import { vatModeShippingCalculator } from "./plugins/tax/vat-mode-shipping-calculator";
import { VatModeTaxLineCalculationStrategy } from "./plugins/tax/vat-mode-tax-line-strategy";
import { VatModeRatePlugin } from "./plugins/tax/vat-mode-rate.plugin";
import { GlsPlugin } from "./plugins/gls/gls.plugin";
import {
  glsArrivedHandler,
  glsPollFailureHandler,
  glsProblemHandler,
  glsShippedHandler,
} from "./plugins/gls/gls-emails";
import { glsStatusPollTask } from "./plugins/gls/gls-poll-task";
import { PostaPlugin } from "./plugins/posta/posta.plugin";
import { postaOrderNotificationHandler } from "./plugins/posta/posta-order-email";
import { BarionPlugin } from "./plugins/barion/barion.plugin";
import { barionReconcileTask } from "./plugins/barion/barion-reconcile-task";
import { barionHandler } from "./plugins/barion/barion.handler";
import { InvoicingPlugin } from "./plugins/invoicing/invoicing.plugin";
import { szamlazzFlagHandler } from "./plugins/invoicing/szamlazz-flag-email";
import { barionAlertHandler } from "./plugins/barion/barion-alert-email";
import { szamlazzSweepTask } from "./plugins/invoicing/szamlazz-sweep.task";
import { z } from "zod";
import { HandlebarsHtmlGenerator } from "./plugins/email/handlebars-html-generator";
import { CloudflareEmailSender } from "./plugins/email/cloudflare-email-sender";
import {
  nativeOrderConfirmationHandler,
  nativeOrderNotificationHandler,
} from "./plugins/email/order-emails";
import { MaterialPlugin } from "./plugins/material/material.plugin";
import { CheckoutPlugin } from "./plugins/checkout/checkout.plugin";
import { CustomerOrdersPlugin } from "./plugins/customer-orders/customer-orders.plugin";
import { orderLinkHandler } from "./plugins/email/order-link-email";
import {
  additionalPaymentRequiredHandler,
  codRemainderUpdatedHandler,
} from "./plugins/email/order-update-emails";
import { captureStorefrontOrigin } from "./plugins/checkout/storefront-origin";
import { PricingPlugin } from "./plugins/pricing/pricing.plugin";
import { MAX_LINE_LENGTH_CM } from "./shared/pricing/index";
import { ServerPricingStrategy } from "./plugins/pricing/pricing-strategy";
import {
  productSetDiscountAction,
  productSetMembersCondition,
} from "./plugins/product-set/promotion";
import { ProductSetPlugin } from "./plugins/product-set/product-set.plugin";
import { ProductPlugin } from "./plugins/product/product.plugin";
import { AuditPlugin } from "./plugins/audit/audit.plugin";
import { TranslationDriftPlugin } from "./plugins/translation-drift/translation-drift.plugin";
import { hexColorError } from "./plugins/product/thread-color";
import { ChannelSetupPlugin } from "./plugins/setup/channel-setup.plugin";
import { StorefrontScopePlugin } from "./plugins/storefront/storefront-scope.plugin";
import { bankTransferChecker, bankTransferHandler } from "./bank-transfer-handler";
import { destinationCountryShippingChecker } from "./plugins/setup/destination-country-shipping-checker";

// Zod's built-in validation messages surface to the owner (definition and
// material validation); the Hungarian locale localizes them for every process
// that loads this config (server, worker, migrations, dashboard build).
z.config(z.locales.hu());

/** Prices are whole Forints everywhere (definitions, seed, sync, order lines);
 * the default precision 2 would make the stock dashboard read a stored 15000
 * as 150.00 Ft. Precision only changes how UIs display minor units — the
 * stored value is untouched. */
class ForintMoneyStrategy extends DefaultMoneyStrategy {
  override readonly precision = 0;
}

function emailPluginOptions(): EmailPluginOptions | EmailPluginDevModeOptions {
  const base = {
    templateLoader: new LocaleTemplateLoader(emailTemplatesPath()),
    // Plain-HTML handlebars templates, not MJML.
    emailGenerator: new HandlebarsHtmlGenerator(),
    handlers: [
      nativeOrderConfirmationHandler,
      nativeOrderNotificationHandler,
      glsShippedHandler,
      glsArrivedHandler,
      glsProblemHandler,
      glsPollFailureHandler,
      szamlazzFlagHandler,
      barionAlertHandler,
      transferDetailsHandler,
      postaOrderNotificationHandler,
      orderLinkHandler,
      additionalPaymentRequiredHandler,
      codRemainderUpdatedHandler,
    ],
    globalTemplateVars: { fromAddress: env.orderEmailFrom },
  };

  const email = env.email;
  switch (email.kind) {
    case "cloudflare":
      // The Hetzner box cannot submit SMTP (25/465 blocked), so mail leaves
      // through Cloudflare's REST API over 443; CLOUDFLARE_EMAIL_TOKEN holds
      // the API token. `transport: none` keeps the default sender idle — the
      // custom sender does the sending.
      return {
        ...base,
        transport: { type: "none" },
        emailSender: new CloudflareEmailSender({
          accountId: email.accountId,
          apiToken: email.apiToken,
        }),
      };
    case "file":
      return {
        ...base,
        devMode: true,
        outputPath: path.join(process.cwd(), "email-out"),
        route: "/mailbox",
      };
    case "smtp":
      return {
        ...base,
        transport: {
          type: "smtp",
          host: email.smtp.host,
          port: email.smtp.port,
          secure: email.smtp.secure,
          ...(email.smtp.user
            ? { auth: { user: email.smtp.user, pass: email.smtp.pass ?? "" } }
            : {}),
        },
      };
  }
}

// An order is "placed" the moment the buyer submits checkout: payment happens
// after placement (a Barion intent on the placed order, or the bank-transfer
// park in ArrangingPayment — ADR 0021 §2), so the order must not linger as an
// active order.
class QuoteOrderPlacedStrategy implements OrderPlacedStrategy {
  shouldSetAsPlaced(_ctx: RequestContext, fromState: string, toState: string): boolean {
    return fromState === "AddingItems" && toState === "ArrangingPayment";
  }
}

// Stock-tracked variants: a basket only checks stock, a placed order holds it.
// The checkout transition is the flow's final state (QuoteOrderPlacedStrategy),
// so allocation happens there; cancelling or fulfilling the placed order
// releases or sells the stock (Vendure's default behaviour). The transition
// guard's stock check locks the same rows, so two simultaneous checkouts
// cannot both take the last unit.
class PlacedOrderStockAllocationStrategy implements StockAllocationStrategy {
  shouldAllocateStock(_ctx: RequestContext, fromState: string, toState: string): boolean {
    return fromState === "AddingItems" && toState === "ArrangingPayment";
  }
}

const CORS_PREFLIGHT_MAX_AGE_SECONDS = 7200;

export const config: VendureConfig = {
  defaultLanguageCode: LanguageCode.hu,
  apiOptions: {
    port: env.port,
    adminApiPath: "admin-api",
    shopApiPath: "shop-api",
    // Without an allowlist (local dev), the request origin is reflected. The
    // dashboard client sends credentials: 'include' on every request, so the
    // browser rejects any cross-origin response unless the origin is exact
    // (never *) and Allow-Credentials is set — also what lets the login
    // response's vendure-auth-token header reach the dashboard (Vendure adds
    // the exposedHeaders entry only for object cors options). The storefront
    // calls the shop API from the browser on every catalog page; caching the
    // preflight saves those calls a round trip (Chromium caps it at 2 hours).
    cors: {
      origin: env.allowedOrigins ?? true,
      credentials: true,
      maxAge: CORS_PREFLIGHT_MAX_AGE_SECONDS,
    },
    csrfPrevention: true,
    middleware: [
      { route: "*", handler: captureStorefrontOrigin() },
      {
        // Liveness endpoint the deploy chain gates on.
        route: "/health",
        handler: (
          _req: unknown,
          res: { status: (n: number) => { send: (s: string) => void } },
          _next: () => void
        ) => {
          res.status(200).send("ok");
        },
      },
    ],
  },
  authOptions: {
    // Bearer lets the dashboard, served from the site (incl. workers.dev
    // previews, cross-site to the API), authenticate without third-party
    // cookies.
    tokenMethod: ["cookie", "bearer"],
    // Distinct names: both APIs share the api host, so a same-named cookie
    // pair would shadow the shop session on the site's credentials-included
    // calls (the order page's view refused its own placing session whenever
    // the browser also held a dashboard login — prod order 4BXYQRNLGBW4XFHG).
    cookieOptions: { secret: env.tokenSecret, name: { shop: "session", admin: "admin_session" } },
    superadminCredentials: {
      identifier: env.superadmin.email ?? "admin@babasarok.local",
      // Vendure's own superadmin bootstrap (AdministratorService.initAdministrators)
      // consumes these; an empty password would skip the loud dev warning.
      password: env.superadmin.password ?? "superadmin",
    },
  },
  orderOptions: {
    process: [
      configureDefaultOrderProcess({
        arrangingPaymentRequiresShipping: false,
        // Re-implemented deposit-aware in lifecycleOrderProcess.
        checkModificationPayments: false,
      }),
      lifecycleOrderProcess,
    ],
    orderPlacedStrategy: new QuoteOrderPlacedStrategy(),
    stockAllocationStrategy: new PlacedOrderStockAllocationStrategy(),
    orderItemPriceCalculationStrategy: new ServerPricingStrategy(),
  },
  // The seller's VAT mode (alanyi adómentes or 27%) decides both the order
  // lines' and the shipping's VAT — plugins/tax.
  taxOptions: {
    taxLineCalculationStrategy: new VatModeTaxLineCalculationStrategy(),
  },
  shippingOptions: {
    shippingCalculators: [defaultShippingCalculator, vatModeShippingCalculator],
    shippingEligibilityCheckers: [
      defaultShippingEligibilityChecker,
      destinationCountryShippingChecker,
    ],
  },
  // Prices are whole Forints everywhere (definitions, seed, sync, order lines);
  // the default precision 2 would make the stock dashboard read a stored
  // 15000 as 150.00 Ft. Precision only changes how UIs display minor units.
  entityOptions: {
    moneyStrategy: new ForintMoneyStrategy(),
  },
  paymentOptions: {
    process: [defaultPaymentProcess, settledPaymentProcess],
    paymentMethodHandlers: [bankTransferHandler, barionHandler],
    paymentMethodEligibilityCheckers: [bankTransferChecker],
  },
  promotionOptions: {
    promotionConditions: [
      ...defaultPromotionConditions.filter((condition) => condition.code !== "customer_group"),
      productSetMembersCondition,
    ],
    promotionActions: [
      ...defaultPromotionActions.filter((action) => action.code !== "order_line_fixed_discount"),
      productSetDiscountAction,
    ],
  },
  dbConnectionOptions: {
    type: "postgres",
    url: env.databaseUrl,
    migrations: [path.join(__dirname, "migrations/*.js")],
    // Schema changes land as generated migrations (vendure migrate
    // --generate), run by the server and worker on boot. No synchronize
    // anywhere: server and worker share one database.
  },
  // The GLS poll and the Barion reconciliation sweep run in the worker only
  // (the DefaultSchedulerStrategy's database bookkeeping keeps them
  // exactly-once across processes).
  schedulerOptions: { tasks: [glsStatusPollTask, barionReconcileTask, szamlazzSweepTask] },
  plugins: [
    // In-browser GraphQL IDE at /graphiql for both APIs — a dev convenience,
    // not served in production.
    ...(env.isProduction ? [] : [GraphiqlPlugin.init()]),
    DefaultSchedulerPlugin.init(),
    MaterialPlugin,
    ProductPlugin,
    StorefrontScopePlugin,
    ProductSetPlugin,
    AuditPlugin,
    TranslationDriftPlugin,
    PricingPlugin,
    CheckoutPlugin,
    GlsPlugin,
    PostaPlugin,
    // The customer order page's view, access seam and recovery flow
    // (docs/specs/customer-order-page.md).
    CustomerOrdersPlugin,
    // Payments (ADR 0021 slice 1: full prepay) — orders are placed at
    // ArrangingPayment submission (QuoteOrderPlacedStrategy) and the Barion
    // callback records the money afterwards.
    BarionPlugin,
    InvoicingPlugin,
    OrderLifecyclePlugin,
    CatalogPromotionPlugin,
    ChannelSetupPlugin,
    // Booted after ChannelSetupPlugin so the channel events of its own boot
    // seeding (zones, pricesIncludeTax) never reach the VAT-mode listener:
    // ensureTaxRates is the only boot-time writer of the rate row, and the
    // listener is the only runtime one — two creators would race and could
    // seed duplicate rows for the same zone.
    VatModeRatePlugin,
    // Owns the material/product imagery (ADR 0009): uploads and previews are
    // stored on local disk (a docker volume in deploys) and served at /assets.
    AssetServerPlugin.init({
      route: "assets",
      assetUploadDir: "assets",
      presets: [...ASSET_PRESETS],
      imageTransformStrategy: new PresetOrOriginalStrategy({
        defaultPreset: "card-lg",
        permittedQuality: [ASSET_QUALITY],
        permittedFormats: ["webp"],
        allowFocalPoint: true,
      }),
    }),
    DefaultJobQueuePlugin.init({
      backoffStrategy: (_queueName, attemptsMade, job) =>
        invoicingRetryDelay(
          typeof job.error === "string" ? job.error : undefined,
          attemptsMade,
          env.szamlazzRetryDelayMs
        ),
    }),
    // Ships in core; keeps the Admin UI's search views functional. Search
    // quality (boosting, facets) is a later milestone.
    DefaultSearchPlugin.init({ indexStockStatus: false }),
    EmailPlugin.init(emailPluginOptions()),
    EmailTemplatePreviewPlugin,
    // Provides the dashboard's admin API (metrics, settings store, saved
    // views). Not init()-ed, so it serves no UI: the app is built by the
    // site's Astro build and served by the site's Worker (ADR 0008).
    DashboardPlugin,
  ],
  customFields: {
    Order: [
      {
        name: "message",
        type: "text",
        ui: { dashboard: false },
      },
      {
        name: "termsAccepted",
        type: "boolean",
        ui: { dashboard: false },
      },
      {
        name: "taxNumber",
        type: "string",
        label: [{ languageCode: LanguageCode.hu, value: "Adószám" }],
      },
      {
        name: "paymentChoice",
        type: "string",
        nullable: true,
        ui: { dashboard: false },
        label: [{ languageCode: LanguageCode.hu, value: "Fizetési mód" }],
        description: [
          {
            languageCode: LanguageCode.hu,
            value:
              "A vevő választása a fizetés lépésben (barion | bank-transfer). Átutalás esetén a leadáskor díjbekérő keletkezik.",
          },
        ],
      },
      {
        name: "languageCode",
        type: "string",
        nullable: true,
        readonly: true,
        ui: { dashboard: false },
        label: [{ languageCode: LanguageCode.hu, value: "Rendelés nyelve" }],
        description: [
          {
            languageCode: LanguageCode.hu,
            value:
              "A nyelv (hu, en vagy sk), amelyen a vevő a rendelést leadta — a szerver rögzíti a rendelés leadásakor. Ezen a nyelven készülnek a számlák (nem magyar nyelv esetén kétnyelvűen) és a „csomagod úton van” e-mail.",
          },
        ],
      },
      {
        name: "originDomain",
        type: "string",
        nullable: true,
        readonly: true,
        ui: { dashboard: false },
        label: [{ languageCode: LanguageCode.hu, value: "Rendelés domainje" }],
        description: [
          {
            languageCode: LanguageCode.hu,
            value:
              "Annak a domainnek a neve, amelyen a vevő a rendelést leadta (babasarok.net vagy bellacot.eu) — a rendelés-e-mailek feladóját e szerint választja a rendszer, a csatornától függetlenül.",
          },
        ],
      },
      {
        name: "placementSessionId",
        type: "string",
        nullable: true,
        internal: true,
      },
      {
        name: "accessToken",
        type: "string",
        nullable: true,
        internal: true,
        label: [{ languageCode: LanguageCode.hu, value: "Rendelés hivatkozási token" }],
        description: [
          {
            languageCode: LanguageCode.hu,
            value:
              "Véletlenszerű, rendelésenkénti hozzáférési token a rendelés oldalához (docs/specs/customer-order-page.md). A helyreállítási folyamat adja ki és forgatja; az e-mailben lévő hivatkozás cseréje rövid élű, rendelés-szintű munkamenet-sütivé válik. A régebbi hivatkozások a forgatással érvényüket veszítik.",
          },
        ],
      },
      {
        name: "vatMode",
        type: "string",
        nullable: true,
        readonly: true,
        ui: { dashboard: false },
        options: VAT_MODE_OPTIONS,
        label: [{ languageCode: LanguageCode.hu, value: "ÁFA mód (leadáskor)" }],
        description: [
          {
            languageCode: LanguageCode.hu,
            value:
              "A rendelés leadásakor érvényes ÁFA mód. A rendelés minden számlája és javítása ehhez igazodik, akkor is, ha az ÁFA mód azóta megváltozott.",
          },
        ],
      },
      GLS_PICKUP_POINT_FIELD,
    ],
    OrderLine: [
      { name: "configText", type: "text", readonly: true },
      {
        name: "lengthCm",
        type: "int",
        min: 1,
        max: MAX_LINE_LENGTH_CM,
        ui: { dashboard: false },
        label: [{ languageCode: LanguageCode.hu, value: "Hossz (cm)" }],
      },
      { name: "selections", type: "text", ui: { dashboard: false } },
    ],
    GlobalSettings: [
      {
        name: "orderEmailFroms",
        type: "string",
        list: true,
        label: [{ languageCode: LanguageCode.hu, value: "Rendelés-e-mail feladók" }],
        description: [
          {
            languageCode: LanguageCode.hu,
            value:
              'A rendelés-e-mailek feladói, soronként egy-egy teljes From: fejléc, pl. "Babasarok <orders@babasarok.net>". A rendszer mindig azt a sort használja, amelynek címe tartalmazza a rendelés domainjét (a kiszolgáló API_ALLOWED_ORIGINS beállításából ismert domainek) — a többi rendelés a kiszolgálón beállított feladót kapja. Csak Cloudflare-ben hitelesített tartomány fér a címbe, idegen feladó sikertelen küldést okoz.',
          },
        ],
        nullable: true,
      },
      {
        name: "shopOwnerEmail",
        type: "string",
        label: [{ languageCode: LanguageCode.hu, value: "Értesítési e-mail cím (tulaj)" }],
        description: [
          {
            languageCode: LanguageCode.hu,
            value:
              "Ide megy az értesítés minden új rendelésről, mindkét domainről. Üresen hagyva a kiszolgálón beállított cím marad érvényben.",
          },
        ],
        nullable: true,
      },
      {
        name: "maintainerEmail",
        type: "string",
        label: [{ languageCode: LanguageCode.hu, value: "Karbantartói e-mail cím" }],
        description: [
          {
            languageCode: LanguageCode.hu,
            value:
              "Ide megy másolat a váratlan technikai hibákról (pl. ismeretlen GLS státuszkódok, sorozatos GLS lekérdezési hibák). Üresen hagyva csak a tulaj kap értesítést (vagy a kiszolgáló MAINTAINER_EMAIL címe).",
          },
        ],
        nullable: true,
      },
      GLS_SENDER_FIELD,
    ],
    ShippingMethod: [
      {
        name: "requiresAddress",
        type: "boolean",
        defaultValue: false,
        label: [{ languageCode: LanguageCode.hu, value: "Szállítási cím szükséges" }],
        description: [
          {
            languageCode: LanguageCode.hu,
            value: "Igen esetén a vevőnek szállítási címet kell megadnia a rendeléshez.",
          },
        ],
      },
      {
        name: "requiresPickupPoint",
        type: "boolean",
        defaultValue: false,
        label: [{ languageCode: LanguageCode.hu, value: "Csomagpont szükséges" }],
        description: [
          {
            languageCode: LanguageCode.hu,
            value:
              "Igen esetén a vevőnek GLS csomagpontot vagy csomagautomatát kell választania a rendeléshez.",
          },
        ],
      },
      {
        name: "deposit",
        type: "int",
        defaultValue: 0,
        label: [{ languageCode: LanguageCode.hu, value: "Előleg (bruttó)" }],
        description: [
          {
            languageCode: LanguageCode.hu,
            value:
              "0 = teljes előre fizetés. Nagyobb érték esetén a vevő a megrendeléskor ennyi előleget fizet (Barion vagy átutalás), a fennmaradó összeget a kézbesítéskor szedjük be.",
          },
        ],
      },
      {
        name: "estimatedDeliveryDaysMin",
        type: "int",
        nullable: true,
        min: 1,
        label: [
          {
            languageCode: LanguageCode.hu,
            value: "Becsült szállítási idő – minimum (munkanap)",
          },
        ],
        description: [
          {
            languageCode: LanguageCode.hu,
            value:
              "A feladástól számított becsült minimális szállítási idő munkanapban. Üresen hagyva nem jelenik meg szállítási idő.",
          },
        ],
      },
      {
        name: "estimatedDeliveryDaysMax",
        type: "int",
        nullable: true,
        min: 1,
        label: [
          {
            languageCode: LanguageCode.hu,
            value: "Becsült szállítási idő – maximum (munkanap)",
          },
        ],
        description: [
          {
            languageCode: LanguageCode.hu,
            value:
              "A feladástól számított becsült maximális szállítási idő munkanapban. Ha üres vagy megegyezik a minimummal, egyetlen szám jelenik meg.",
          },
        ],
      },
    ],
    Channel: [
      {
        name: "configuratorProductionDays",
        type: "int",
        min: 1,
        label: [
          {
            languageCode: LanguageCode.hu,
            value: "Alap elkészítési idő – konfigurálható termékek (nap)",
          },
        ],
        description: [
          {
            languageCode: LanguageCode.hu,
            value:
              "A konfigurálható termékek alap elkészítési ideje, ha a terméken nincs felülírva. Üresen hagyva 3 hét (21 nap).",
          },
        ],
        nullable: true,
      },
      {
        name: "readyMadeProductionDays",
        type: "int",
        min: 1,
        label: [
          { languageCode: LanguageCode.hu, value: "Alap elkészítési idő – késztermékek (nap)" },
        ],
        description: [
          {
            languageCode: LanguageCode.hu,
            value:
              "A késztermékek alap elkészítési ideje, ha a terméken nincs felülírva. Üresen hagyva 1 hét (7 nap).",
          },
        ],
        nullable: true,
      },
      ...BANK_ACCOUNT_FIELDS,
      {
        name: "vatMode",
        type: "string",
        nullable: false,
        defaultValue: "aam",
        options: VAT_MODE_OPTIONS,
        label: [{ languageCode: LanguageCode.hu, value: "ÁFA mód" }],
        description: [
          {
            languageCode: LanguageCode.hu,
            value:
              "Alanyi adómentes (AAM): a számlákon nincs ÁFA. 27% ÁFA: az alanyi adómentesség megszűnése után. A váltás csak az utána leadott rendelésekre vonatkozik; a korábbi rendelések számlái és javításai a leadáskori módban készülnek.",
          },
        ],
      },
    ],
    Product: [
      {
        name: "shortDescription",
        type: "localeText",
        label: [{ languageCode: LanguageCode.hu, value: "Rövid leírás" }],
        description: [
          {
            languageCode: LanguageCode.hu,
            value: "Rövid szöveg a terméklistához (keresés és kártyaszöveg).",
          },
        ],
        nullable: true,
      },
      {
        name: "tagline",
        type: "localeString",
        label: [{ languageCode: LanguageCode.hu, value: "Alcím" }],
        description: [
          { languageCode: LanguageCode.hu, value: "A lista és a részletező oldal alcíme." },
        ],
        nullable: true,
      },
      {
        name: "date",
        type: "datetime",
        label: [{ languageCode: LanguageCode.hu, value: "Dátum" }],
        description: [
          { languageCode: LanguageCode.hu, value: "A „legújabb elöl” lista rendezéséhez." },
        ],
        nullable: true,
      },
      {
        name: "icon",
        type: "relation",
        entity: Asset,
        onDelete: "SET NULL",
        label: [{ languageCode: LanguageCode.hu, value: "Termék ikon" }],
        description: [
          { languageCode: LanguageCode.hu, value: "Opcionális ikon a rendelési felülethez." },
        ],
        nullable: true,
      },
      {
        name: "popularityRank",
        type: "int",
        min: 1,
        label: [{ languageCode: LanguageCode.hu, value: "Népszerűségi sorrend" }],
        description: [
          {
            languageCode: LanguageCode.hu,
            value:
              "A „Népszerű” rendezés sorrendje (1 = legelöl). Az üresen hagyott termékek a rangsoroltak után kerülnek.",
          },
        ],
        nullable: true,
      },
      {
        name: "productionDays",
        type: "int",
        min: 1,
        label: [{ languageCode: LanguageCode.hu, value: "Elkészítési idő (nap)" }],
        description: [
          {
            languageCode: LanguageCode.hu,
            value:
              "A pénztár és a rendelés-e-mailek ezt mutatják. Üresen hagyva a csatorna beállításainál megadott alapértelmezés érvényes (konfigurálható termékeknél alapból 3 hét, késztermékeknél 1 hét).",
          },
        ],
        nullable: true,
      },
    ],
    FacetValue: [
      {
        name: "hex",
        type: "string",
        label: [{ languageCode: LanguageCode.hu, value: "Színkód (hex)" }],
        description: [
          {
            languageCode: LanguageCode.hu,
            value:
              "#rrggbb formátumban (pl. #9caf88). A cérnaszínek facetnél a minta képe elsőbbséget élvez.",
          },
        ],
        nullable: true,
        validate: hexColorError,
      },
      {
        name: "swatch",
        type: "relation",
        entity: Asset,
        onDelete: "SET NULL",
        label: [{ languageCode: LanguageCode.hu, value: "Minta (kép)" }],
        description: [
          {
            languageCode: LanguageCode.hu,
            value: "A cérnaszín képe; ha nincs, a színkód látszik.",
          },
        ],
        nullable: true,
      },
    ],
    Asset: [
      {
        name: "galleryDescription",
        type: "localeText",
        label: [{ languageCode: LanguageCode.hu, value: "Képleírás" }],
        description: [
          { languageCode: LanguageCode.hu, value: "A termék galériájában a kép alatti leírás." },
        ],
        nullable: true,
      },
    ],
  },
};
