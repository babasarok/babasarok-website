import {
  expect,
  type APIRequestContext,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { z } from "zod";

export async function openProductFromList(page: Page, name: RegExp): Promise<void> {
  await page.goto("/hu/product/", { waitUntil: "domcontentloaded" });
  await page.getByRole("link", { name }).first().click();
  await expect(page.getByRole("button", { name: /^Kosárba$/ })).toBeVisible();
}

export async function chooseOption(page: Page, name: RegExp): Promise<void> {
  await page.getByRole("button", { name }).click();
}

export async function addToBasket(page: Page): Promise<void> {
  await page.getByRole("button", { name: /^(Kosárba|Kosár frissítése)$/ }).click();
  await expect(page.getByText("A termék a kosárban van.")).toBeVisible();
  const label = new URL(page.url()).searchParams.has("line") ? /^Kosár frissítése$/ : /^Kosárba$/;
  await expect(page.getByRole("button", { name: label })).toBeVisible();
}

export async function expectNavCount(page: Page, count: number): Promise<void> {
  await expect(page.getByTestId("nav-basket-count").first()).toHaveText(String(count));
}

export async function goToCheckoutInApp(page: Page): Promise<void> {
  await page.getByRole("link", { name: /Tovább a pénztárhoz/ }).click();
  await expect(page).toHaveURL(/\/checkout/);
}

export async function openCheckout(page: Page): Promise<void> {
  await page.goto("/hu/checkout", { waitUntil: "domcontentloaded" });
}

/** The desktop order summary; every step stays mounted, so lines also exist hidden elsewhere. */
function summary(page: Page): Locator {
  return page.getByTestId("summary-column");
}

function checkoutLines(page: Page): Locator {
  return summary(page).getByTestId("checkout-line");
}

export function lineOf(page: Page, product: RegExp | string): Locator {
  return checkoutLines(page).filter({ hasText: product });
}

export async function expectLine(
  page: Page,
  text: RegExp | string,
  quantity: number
): Promise<void> {
  await expect(checkoutLines(page)).toHaveCount(1);
  await expect(checkoutLines(page)).toContainText(text);
  await expect(checkoutLines(page)).toContainText(`${quantity} db`);
}

/** Quantity changes only through the line's configurator deep link (`?line=`). */
export async function increaseLineQuantity(page: Page, product: RegExp | string): Promise<void> {
  await lineOf(page, product)
    .getByRole("link", { name: /Szerkesztés/ })
    .click();
  await expect(page.getByRole("button", { name: /^Kosár frissítése$/ })).toBeVisible();
  await page.getByRole("button", { name: "Mennyiség növelése" }).last().click();
  await addToBasket(page);
  await goToCheckoutInApp(page);
}

export async function expectLineHighlight(page: Page, text: RegExp, on: boolean): Promise<void> {
  const line = lineOf(page, text);

  if (on) {
    await expect(line).toHaveClass(/ring-2/);
    return;
  }

  await expect(line).not.toHaveClass(/ring-2/);
}

export function step(
  page: Page,
  id: "contact" | "shipping" | "billing" | "payment" | "review"
): Locator {
  return page.getByTestId(`step-${id}`);
}

function shopMutation(page: Page, name: string): Promise<unknown> {
  return page.waitForResponse(
    (response) =>
      response.url().includes("/shop-api") && !!response.request().postData()?.includes(name)
  );
}

const BUYER = {
  lastName: "Teszt",
  firstName: "Elek",
  email: "teszt@example.com",
  phone: "+36301234567",
};

export async function fillContact(page: Page): Promise<void> {
  const contact = step(page, "contact");
  const saved = shopMutation(page, "setCustomerForOrder");

  await contact.getByLabel(/^Vezetéknév/).fill(BUYER.lastName);
  await contact.getByLabel(/^Keresztnév/).fill(BUYER.firstName);
  await contact.getByLabel(/^Email cím/).fill(BUYER.email);
  await contact.getByLabel(/^Telefonszám/).fill(BUYER.phone);
  await contact.getByRole("button", { name: /Tovább a szállításhoz/ }).click();
  await saved;
  await expect(page).toHaveURL(/#shipping$/);
}

export async function chooseDelivery(page: Page, method: RegExp): Promise<void> {
  const saved = shopMutation(page, "setOrderShippingMethod");

  await step(page, "shipping").getByRole("radio", { name: method }).check();
  await saved;
}

export async function continueFromShipping(page: Page): Promise<void> {
  await step(page, "shipping")
    .getByRole("button", { name: /Tovább a számlázáshoz/ })
    .click();
  await expect(page).toHaveURL(/#billing$/);
}

export async function fillPickupBilling(page: Page): Promise<void> {
  // Billing continues to the Fizetés step (checkout.stepIds), which continues
  // to Áttekintés — the function ends on review, as before the payment step.
  const billing = step(page, "billing");
  const saved = shopMutation(page, "setOrderBillingAddress");

  await billing.getByLabel(/^Név/).fill("Teszt Elek");
  await billing.getByLabel(/^Utca/).fill("Fő utca");
  await billing.getByLabel(/^Házszám/).fill("1");
  await billing.getByLabel(/^Irányítószám/).fill("3896");
  await billing.getByLabel(/^Város/).fill("Telkibánya");
  await billing.getByRole("button", { name: /Tovább a fizetéshez/ }).click();
  await saved;
  await expect(page).toHaveURL(/#payment$/);

  await choosePayment(page, /Átutalás/);
}

/** Nothing is preselected: the buyer picks explicitly (Átutalás keeps the placed-order behavior the suite asserts). */
export async function choosePayment(page: Page, name: RegExp): Promise<void> {
  await step(page, "payment").getByRole("radio", { name }).check();

  await step(page, "payment")
    .getByRole("button", { name: /Tovább az áttekintéshez/ })
    .click();
  await expect(page).toHaveURL(/#review$/);
}

/** Contact, personal pickup and the then mandatory billing address, ending on Áttekintés. */
export async function completeDetailsWithPickup(page: Page): Promise<void> {
  await fillContact(page);
  await chooseDelivery(page, /Személyes átvétel/);
  await continueFromShipping(page);
  await fillPickupBilling(page);
}

/**
 * A cash-on-delivery journey: contact, the deferred GLS variant with its
 * address, the same-as-shipping billing, ending on the Fizetés step.
 */
export async function completeDetailsWithCod(page: Page): Promise<void> {
  await fillContact(page);
  await chooseDelivery(page, /utánvéttel/);

  const shipping = step(page, "shipping");
  const saved = shopMutation(page, "setOrderShippingAddress");

  await shipping.getByLabel(/^Utca/).fill("Fő utca");
  await shipping.getByLabel(/^Házszám/).fill("1");
  await shipping.getByLabel(/^Irányítószám/).fill("3896");
  await shipping.getByLabel(/^Város/).fill("Telkibánya");

  await shipping.getByRole("button", { name: /Tovább a számlázáshoz/ }).click();
  await saved;
  await expect(page).toHaveURL(/#billing$/);

  // The billing step: the same-as-shipping toggle is on, so no billing save
  // happens — continuing goes to the Fizetés step.
  await step(page, "billing")
    .getByRole("button", { name: /Tovább a fizetéshez/ })
    .click();
  await expect(page).toHaveURL(/#payment$/);
}

export async function writeMessage(page: Page, message: string): Promise<void> {
  const saved = shopMutation(page, "setOrderCustomFields");
  const field = step(page, "review").getByLabel(/^Üzenet/);

  await field.fill(message);
  await field.blur();
  await saved;
}

export async function acceptTermsAndSubmit(page: Page): Promise<void> {
  const review = step(page, "review");

  await review.getByRole("checkbox", { name: /Elfogadom/ }).check();
  await review.getByTestId("place-order").click();
}

/** The payment step's continue button (its label differs for a pending order). */
export async function continueFromPayment(page: Page, name: RegExp): Promise<void> {
  await step(page, "payment").getByRole("button", { name }).click();
}

/** The account the e2e server seeds on the channel (backend/scripts/e2e-server.ts). */
const E2E_ACCOUNT_NUMBER = "11111111-22222222-33333333";

/** A transfer order redirects to its order page, showing the code and díjbekérő transfer details. */
export async function expectOrderPlaced(page: Page): Promise<string> {
  await page.waitForURL(/\/orders\/[^/?#]+/);
  const orderCode = orderCodeOf(page.url());

  await expect(page.getByTestId("order-view")).toBeVisible();
  await expect(page.getByTestId("order-page-code")).toContainText(orderCode);
  await expectTransferDetails(page, orderCode);

  return orderCode;
}

async function expectTransferDetails(page: Page, orderCode: string): Promise<void> {
  const details = page.getByTestId("transfer-details");

  await expect(details).toContainText(E2E_ACCOUNT_NUMBER);
  await expect(details).toContainText("A közleménybe a díjbekérő számát írd");
  await expect(details).not.toContainText(orderCode);
}

/**
 * Submits the filled-in pickup checkout with Barion and lets the gateway
 * redirect start, then cuts it off — the "buyer closed the gateway page"
 * case. Resolves the fake gateway payment's id.
 */
export async function abandonBarionAtGateway(page: Page): Promise<string> {
  await choosePayment(page, /Online fizetés/);
  await acceptTermsAndSubmit(page);
  await page.waitForURL(/secure\.test\.barion\.com/, { waitUntil: "commit" }).catch(() => {});

  return new URL(page.url()).searchParams.get("t") ?? "";
}

/** The E2E backend's dev mailbox (file transport, `route: "/mailbox"`). */
const MAILBOX = "http://localhost:4000/mailbox";

const MailboxListSchema = z.array(
  z.object({ fileName: z.string(), subject: z.string(), recipient: z.string() })
);

const MailboxItemSchema = z.object({ body: z.string() });

async function buyerConfirmations(request: APIRequestContext): Promise<string[]> {
  const list = MailboxListSchema.parse(await (await request.get(`${MAILBOX}/list`)).json());

  return list
    .filter(
      (email) =>
        email.recipient === BUYER.email && email.subject.startsWith("Köszönjük a rendelésed")
    )
    .map((email) => email.fileName);
}

/** The newest buyer confirmation's file name: the mark a later email is newer than. */
export async function latestConfirmationEmail(
  request: APIRequestContext
): Promise<string | undefined> {
  return (await buyerConfirmations(request)).at(0);
}

/**
 * The payment link of the first buyer confirmation newer than `after`, as a
 * site-relative path (the link's origin is the backend's configured site
 * base, not necessarily the site under test). The payment link is the only
 * email link carrying a `token` param (the recovery email's capability link
 * carries `t=`), addressed to the order page.
 */
export async function emailedPaymentLink(
  request: APIRequestContext,
  after: string | undefined
): Promise<string> {
  let fileName: string | undefined;

  await expect
    .poll(async () => {
      fileName = (await buyerConfirmations(request)).find(
        (name) => after === undefined || name > after
      );

      return fileName;
    })
    .toBeDefined();

  const item = MailboxItemSchema.parse(
    await (await request.get(`${MAILBOX}/item/${fileName ?? ""}`)).json()
  );
  const href = /href="([^"]*\/orders\/[^"]*token=[^"]*)"/.exec(item.body)?.[1];

  expect(href, "the confirmation email carries the payment link").toBeDefined();

  const url = new URL((href ?? "").replaceAll("&#x3D;", "=").replaceAll("&amp;", "&"));

  return `${url.pathname}${url.search}`;
}

/**
 * The capability link of the newest recovery email (an `/orders/<code>?t=…`
 * address) newer than `after`, as a site-relative path.
 */
export async function emailedOrderLink(
  request: APIRequestContext,
  after?: string
): Promise<string> {
  let href: string | undefined;

  await expect
    .poll(async () => {
      const list = MailboxListSchema.parse(await (await request.get(`${MAILBOX}/list`)).json());

      for (const email of list) {
        if (after !== undefined && email.fileName <= after) {
          continue;
        }

        if (email.recipient !== BUYER.email) {
          continue;
        }

        if (!email.subject.startsWith("A rendelésed megnyitható")) {
          continue;
        }

        const item = MailboxItemSchema.parse(
          await (await request.get(`${MAILBOX}/item/${email.fileName}`)).json()
        );
        const body = item.body.replaceAll("&#x3D;", "=").replaceAll("&amp;", "&");
        const match = /href="([^"]*\/orders\/[^"?]*\?t=[^"]*)"/.exec(body);

        if (match !== null) {
          href = match[1];
          return href;
        }
      }

      return;
    })
    .toBeDefined();

  const url = new URL(href ?? "");

  return `${url.pathname}${url.search}`;
}

/** The confirmation page's failed/unfinished view: both ways forward are offered. */
export async function expectPaymentActions(page: Page): Promise<void> {
  await expect(page.getByTestId("confirmation-retry")).toBeVisible();
  await expect(page.getByTestId("confirmation-switch")).toBeVisible();
}

/** The order code of an order-page address (`/orders/<code>…`), legacy query included. */
function orderCodeOf(url: string): string {
  const fromPath = /\/orders\/([^/?]+)/.exec(new URL(url).pathname)?.[1];

  return fromPath ?? new URL(url).searchParams.get("orderCode") ?? "";
}

export async function switchToTransferOnConfirmation(page: Page): Promise<void> {
  await page.getByTestId("confirmation-switch").click();
  await expect(page.getByText("Átutalásra váltottál")).toBeVisible();
  await expectTransferDetails(page, orderCodeOf(page.url()));
}

export async function expectEmptyBasket(page: Page): Promise<void> {
  await expect(page.getByText("A kosarad üres.")).toBeVisible();
}

export async function openSecondTabOnCheckout(context: BrowserContext): Promise<Page> {
  const other = await context.newPage();

  await openCheckout(other);

  return other;
}

export async function expectReviewPrefilled(page: Page, message: string): Promise<void> {
  await expect(page).toHaveURL(/#review$/);
  await expect(page.getByTestId("review-contact")).toContainText("Teszt Elek");
  await expect(page.getByTestId("review-contact")).toContainText(BUYER.email);
  await expect(page.getByTestId("review-contact")).toContainText(BUYER.phone);
  await expect(page.getByTestId("review-shipping")).toContainText("Személyes átvétel");
  await expect(page.getByTestId("review-billing")).toContainText("Fő utca 1, 3896 Telkibánya");
  await expect(step(page, "review").getByLabel(/^Üzenet/)).toHaveValue(message);
  await expect(step(page, "review").getByRole("checkbox", { name: /Elfogadom/ })).not.toBeChecked();
}

/** The restored values sit in the inputs themselves, not only in the review. */
export async function expectContactFieldsPrefilled(page: Page): Promise<void> {
  await page
    .getByTestId("review-contact")
    .getByRole("button", { name: /Módosítás/ })
    .click();

  const contact = step(page, "contact");

  await expect(contact.getByLabel(/^Vezetéknév/)).toHaveValue(BUYER.lastName);
  await expect(contact.getByLabel(/^Keresztnév/)).toHaveValue(BUYER.firstName);
  await expect(contact.getByLabel(/^Email cím/)).toHaveValue(BUYER.email);
  await expect(contact.getByLabel(/^Telefonszám/)).toHaveValue(BUYER.phone);
}

export async function expectDetailsEmpty(page: Page): Promise<void> {
  const contact = step(page, "contact");

  await expect(page).toHaveURL(/#contact$/);
  await expect(contact.getByLabel(/^Vezetéknév/)).toHaveValue("");
  await expect(contact.getByLabel(/^Keresztnév/)).toHaveValue("");
  await expect(contact.getByLabel(/^Email cím/)).toHaveValue("");
}

export async function expectBrowserBackReturnsToShipping(page: Page): Promise<void> {
  await page.goBack();
  await expect(page).toHaveURL(/#shipping$/);
  await expect(page.getByRole("heading", { name: "Szállítás", level: 2 })).toBeFocused();
}

export async function expectInvalidLineBlocksSubmit(page: Page): Promise<void> {
  await expect(summary(page).getByTestId("line-invalid-reason")).toBeVisible();
  await step(page, "review")
    .getByRole("checkbox", { name: /Elfogadom/ })
    .check();
  await expect(step(page, "review").getByTestId("place-order")).toBeDisabled();
}

export async function removeFirstLine(page: Page): Promise<void> {
  await checkoutLines(page)
    .first()
    .getByRole("button", { name: /Törlés/ })
    .click();
}

export async function chooseMaterial(page: Page, material: RegExp): Promise<void> {
  await chooseOption(page, material);
  await page.locator("button[aria-selected]").first().click();
}

export function setChips(page: Page): Locator {
  return summary(page).getByTestId("set-discount");
}

export async function expectSetChip(
  page: Page,
  title: string,
  instances: number,
  discount: RegExp
): Promise<void> {
  await expect(setChips(page)).toHaveCount(1);
  await expect(setChips(page)).toContainText(title);
  await expect(setChips(page)).toContainText(`${instances} példány`);
  await expect(setChips(page)).toContainText(discount);
}

export async function expectIncompleteSetChip(page: Page, title: string): Promise<void> {
  await expect(setChips(page)).toHaveCount(1);
  await expect(setChips(page)).toContainText(title);
  await expect(setChips(page)).toContainText("még nem teljes");
}

/** Clicks the set sibling card's configure (Beállítom) button on a product page. */
export async function configureSetSibling(page: Page, partner: RegExp): Promise<void> {
  await page
    .getByTestId("set-sibling-card")
    .filter({ hasText: partner })
    .getByRole("button", { name: "Beállítom" })
    .click();
}

export async function editLineMaterial(
  page: Page,
  product: RegExp | string,
  material: RegExp
): Promise<void> {
  await lineOf(page, product)
    .getByRole("link", { name: /Szerkesztés/ })
    .click();
  await expect(page.getByRole("button", { name: /^Kosár frissítése$/ })).toBeVisible();
  await chooseMaterial(page, material);
  await addToBasket(page);
  await goToCheckoutInApp(page);
}

export async function syncLineMaterial(page: Page, product: RegExp | string): Promise<void> {
  await lineOf(page, product)
    .getByRole("link", { name: /Anyag egyeztetése/ })
    .click();
  await expect(page.getByRole("button", { name: /^Kosár frissítése$/ })).toBeVisible();
  await page.getByRole("button", { name: /^Kosár frissítése$/ }).click();
  await expect(page.getByText("A termék a kosárban van.")).toBeVisible();
  await goToCheckoutInApp(page);
}

export async function expectPendingMaterial(
  page: Page,
  product: RegExp | string,
  setTitle: string
): Promise<void> {
  await expect(lineOf(page, product).getByTestId("line-set-state")).toContainText(
    `${setTitle}: egyeztesd az anyagot`
  );
}

export async function expectPartnerLink(
  page: Page,
  product: RegExp | string,
  partner: RegExp
): Promise<void> {
  await expect(
    lineOf(page, product).getByTestId("set-partner-link").filter({ hasText: partner })
  ).toBeVisible();
}

/** Follows the line's partner link; the partner page opens with the line's materials chosen. */
export async function openPartnerLink(
  page: Page,
  product: RegExp | string,
  partner: RegExp
): Promise<void> {
  await lineOf(page, product).getByTestId("set-partner-link").filter({ hasText: partner }).click();
  await expect(page.getByRole("button", { name: /^Kosárba$/ })).toBeVisible();
}

export async function expectPriceChangeNotice(page: Page, actual: RegExp): Promise<void> {
  await expect(checkoutLines(page)).toContainText(/megváltozott/);
  await expect(checkoutLines(page)).toContainText(actual);
}

export async function expectShippingRow(page: Page, text: RegExp): Promise<void> {
  await expect(summary(page).getByText("Szállítás", { exact: true }).locator("..")).toContainText(
    text
  );
}

export async function expectTotal(page: Page, total: RegExp): Promise<void> {
  await expect(summary(page).getByTestId("checkout-total")).toContainText(total);
}

export async function expectProductionNote(page: Page, text: string): Promise<void> {
  await expect(summary(page).getByText(text)).toBeVisible();
}

export async function expectNoDeliveryChosen(page: Page): Promise<void> {
  const shipping = step(page, "shipping");

  await expect(
    shipping.getByRole("radio", { name: /^GLS házhozszállítás ·/, includeHidden: true })
  ).not.toBeChecked();
  await expect(
    shipping.getByRole("radio", { name: /GLS házhozszállítás utánvéttel/, includeHidden: true })
  ).not.toBeChecked();
}

/** The section's content sits under the Collapse's aria-hidden wrapper while closed. */
function collapsedSection(locator: Locator): Locator {
  return locator.locator("xpath=ancestor::div[@aria-hidden='true'][1]");
}

/** The picker's empty state: a point method selected, no chosen point yet, no address form. */
export async function expectPickupPointRequired(page: Page): Promise<void> {
  const shipping = step(page, "shipping");

  await expect(shipping.getByTestId("pickup-picker")).toBeVisible();
  await expect(shipping.getByRole("button", { name: "Csomagpont kiválasztása" })).toBeVisible();
  await expect(collapsedSection(shipping.getByLabel(/^Utca/))).toHaveCount(1);
}

/** The picker's section is collapsed: a method without a point is selected. */
export async function expectPickupPointHidden(page: Page): Promise<void> {
  await expect(collapsedSection(step(page, "shipping").getByTestId("pickup-picker"))).toHaveCount(
    1
  );
}

/** Continuing from Szállítás without the address an address-gated method needs stays on the step and marks the street. */
export async function expectShippingBlockedByAddress(page: Page): Promise<void> {
  const shipping = step(page, "shipping");

  await shipping.getByRole("button", { name: /Tovább a számlázáshoz/ }).click();
  await expect(page).toHaveURL(/#shipping$/);
  await expect(shipping.getByLabel(/^Utca/)).toHaveAttribute("aria-invalid", "true");
  await expect(shipping.getByText("Kérjük, add meg az utcát.")).toBeVisible();
}

/** The address form sits under the Collapse's aria-hidden wrapper: the method needs no address. */
export async function expectShippingAddressCollapsed(page: Page): Promise<void> {
  await expect(collapsedSection(step(page, "shipping").getByLabel(/^Utca/))).toHaveCount(1);
}

/** Continuing from Szállítás without a chosen pickup point stays on the step and alerts. */
export async function expectShippingBlockedByPickupPoint(page: Page): Promise<void> {
  const shipping = step(page, "shipping");

  await shipping.getByRole("button", { name: /Tovább a számlázáshoz/ }).click();
  await expect(page).toHaveURL(/#shipping$/);
  await expect(shipping.getByRole("alert")).toContainText("csomagpont");
  await expect(collapsedSection(shipping.getByLabel(/^Utca/))).toHaveCount(1);
}

export async function expectShippingAlertHidden(page: Page): Promise<void> {
  await expect(step(page, "shipping").getByRole("alert")).toHaveCount(0);
}

export async function openPickupDialog(page: Page): Promise<Locator> {
  const shipping = step(page, "shipping");

  await shipping.getByRole("button", { name: "Csomagpont kiválasztása" }).click();

  return shipping.getByRole("dialog", { name: "Csomagpont kiválasztása" });
}

export async function expectPickupMapVisible(page: Page): Promise<void> {
  const dialog = step(page, "shipping").getByRole("dialog", { name: "Csomagpont kiválasztása" });

  await expect(dialog.getByTestId("pickup-map")).toBeVisible();
}

export async function switchPickupDialogTab(page: Page, tab: "list" | "map"): Promise<void> {
  const dialog = step(page, "shipping").getByRole("dialog", { name: "Csomagpont kiválasztása" });

  await dialog.getByTestId(`pickup-view-${tab}`).click();
}

/**
 * The GLS CsomagPont picker: opens the dialog (if not already open), filters the
 * fake points by postcode and picks one — the setOrderPickupPoint mutation rides
 * the queue after the method save.
 */
export async function choosePickupPoint(page: Page, point: RegExp): Promise<void> {
  const shipping = step(page, "shipping");
  const saved = shopMutation(page, "setOrderPickupPoint");
  const dialog = shipping.getByRole("dialog", { name: "Csomagpont kiválasztása" });

  if (!(await dialog.isVisible())) {
    await openPickupDialog(page);
  }

  await expect(dialog.getByTestId("pickup-list").locator("li")).toHaveCount(6);
  await expect(dialog.getByText("0–24").first()).toBeVisible();

  await dialog.getByTestId("pickup-search").fill("1052");
  await expect(dialog.getByTestId("pickup-list").locator("li")).toHaveCount(1);

  await dialog.getByRole("button", { name: point }).click();
  await dialog.getByTestId("pickup-confirm").click();
  await saved;
}

/** The summary card the picker shows once the order carries a point. */
export function pickupSummary(page: Page): Locator {
  return step(page, "shipping").getByTestId("pickup-summary");
}

/** The header's Language and Region dialog: the manual storefront switch, which reloads the page. */
export async function chooseRegion(page: Page, region: RegExp): Promise<void> {
  const reloaded = page.waitForEvent("domcontentloaded");

  await page.getByRole("button", { name: "Nyelv és régió" }).click();
  await page.getByRole("button", { name: region }).click();
  await reloaded;
}

/**
 * The Europe storefront's address-gated delivery: the storefront's country is
 * saved on arrival (the display-only select carries it), so filling any
 * address field saves the shipping address — the SK address completes the
 * destination that makes "GLS home delivery" eligible.
 */
export async function fillSlovakAddress(page: Page): Promise<void> {
  const shipping = step(page, "shipping");
  const saved = shopMutation(page, "setOrderShippingAddress");

  await shipping.getByLabel(/^Utca/).fill("Hlavná");
  await shipping.getByLabel(/^Házszám/).fill("1");
  await shipping.getByLabel(/^Irányítószám/).fill("81101");
  await shipping.getByLabel(/^Város/).fill("Bratislava");
  await saved;
}

export async function continueFromBilling(page: Page): Promise<void> {
  // The same-as-shipping toggle is on, so no billing save happens — the step
  // continues to the Fizetés step.
  await step(page, "billing")
    .getByRole("button", { name: /Tovább a fizetéshez/ })
    .click();
  await expect(page).toHaveURL(/#payment$/);
}
