/**
 * Seam 4: placing an order. The native sequence (ADR 0013 decision 5:
 * customer, address, shipping method, notes, transition to ArrangingPayment)
 * crosses Vendure's order state machine, our readiness process, the placed
 * strategy, the free-shipping promotion and the order emails built from the
 * placed order (file transport).
 *
 * Also the registered-email collision: a guest saving the email of a
 * registered customer is refused with a result error, and the order stays
 * usable. The site relies on this: a refused save must not block submission
 * (it resends everything at submit), and a different email recovers the order.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { paymentLinkToken } from "../src/plugins/barion/payment-link";
import { seedCatalog, seedFreeShippingPromotion } from "./fixtures";
import {
  emailsFor,
  emailText,
  forintText,
  run,
  startServer,
  waitForIssued,
  type IntegrationServer,
} from "./harness";
import { feszek, parna, szalag } from "./lines";
import {
  activeOrder,
  addLine,
  BUYER,
  BUYER_ADDRESS,
  chooseShipping,
  createRegisteredCustomer,
  newShopper,
  OWNER_ACCOUNT,
  setAddress,
  setBillingAddress,
  setChannelBankAccount,
  setCustomer,
  setOrderNotes,
  settledLineSummaries,
  transitionTo,
  type Order,
  type Shopper,
} from "./shop";

const PAMUT = { material: "int-pamut" } as const;
const OWNER_EMAIL = "rendeles@babasarok.test";

let server: IntegrationServer;

beforeAll(async () => {
  server = await startServer();
  await seedCatalog(server);
  await seedFreeShippingPromotion(server);
});

afterAll(async () => {
  await server.stop();
});

async function placeNativeOrder(
  extraFeszek: number,
  languageCode?: string,
  shippingCode = "gls-elore-utalas",
  paymentChoice?: "barion" | "bank-transfer"
): Promise<Order> {
  const { order } = await placeNativeOrderAs(
    newShopper(server, languageCode),
    extraFeszek,
    shippingCode,
    paymentChoice
  );

  return order;
}

async function placeNativeOrderAs(
  shopper: Shopper,
  extraFeszek: number,
  shippingCode: string,
  paymentChoice?: "barion" | "bank-transfer"
): Promise<{ shopper: Shopper; order: Order }> {
  await addLine(
    shopper,
    parna({ material: "int-pamut", color: "kek" }, { quantity: 2, szegely: true, meret: "nagy" })
  );
  await addLine(shopper, szalag(150));

  if (extraFeszek > 0) {
    await addLine(shopper, feszek(PAMUT, PAMUT, extraFeszek));
  }

  await setCustomer(shopper);
  await setAddress(shopper);
  await chooseShipping(shopper, shippingCode);
  await setOrderNotes(shopper, {
    message: "Köszönöm",
    termsAccepted: true,
    paymentChoice,
  });

  const result = await transitionTo(shopper, "ArrangingPayment");

  if ("refusal" in result) {
    throw new Error(JSON.stringify(result.refusal));
  }

  return { shopper, order: result.order };
}

describe("placing an order with the native sequence", () => {
  it("stores the buyer, address, shipping and notes on a placed order", async () => {
    const order = await placeNativeOrder(0);

    expect(order.state).toBe("ArrangingPayment");
    expect(order.customer).toEqual(BUYER);
    expect(order.shippingAddress).toEqual({
      company: null,
      streetLine1: BUYER_ADDRESS.street,
      streetLine2: BUYER_ADDRESS.houseNumber,
      postalCode: BUYER_ADDRESS.postalCode,
      city: BUYER_ADDRESS.city,
      countryCode: "HU",
    });
    expect(order.billingAddress).toEqual({
      company: null,
      streetLine1: null,
      streetLine2: null,
      postalCode: null,
      city: null,
      countryCode: null,
    });
    expect(order.shippingLines.map((line) => line.shippingMethod.code)).toEqual([
      "gls-elore-utalas",
    ]);
    expect(order.customFields).toEqual({
      message: "Köszönöm",
      termsAccepted: true,
      taxNumber: null,
      languageCode: "hu",
      originDomain: null,
    });
  });

  it("records the domain the order was placed on", async () => {
    const shopper = newShopper(server, "hu");

    shopper.client.setHeader("Origin", "https://bellacot.eu");

    const order = await placeNativeOrderAs(shopper, 0, "gls-elore-utalas").then((r) => r.order);

    expect(order.customFields.originDomain).toBe("bellacot.eu");

    // The order emails follow the origin domain beyond the sender (ADR 0022,
    // decision 12): a bellacot.eu order's emails read BellaCot, and the
    // buyer-facing ones link the bellacot.eu site (the owner notification
    // carries the brand name only).
    const bodies = (await emailsFor(order.code, 2)).map((email) => emailText(email.body));

    for (const body of bodies) {
      expect(body).toContain("BellaCot");
      expect(body).not.toContain("Babasarok");
      expect(body).not.toContain("babasarok.net");
    }

    expect(bodies.some((body) => body.includes("bellacot.eu"))).toBe(true);
  });

  it("stores the billing address and the tax number of a business buyer", async () => {
    const shopper = newShopper(server);

    await addLine(shopper, parna(PAMUT));
    await setCustomer(shopper);
    await setAddress(shopper);
    await setBillingAddress(shopper, "Minta Kft.", "Minta Pénzügy");
    await chooseShipping(shopper, "gls-elore-utalas");
    await setOrderNotes(shopper, {
      message: "",
      termsAccepted: true,
      taxNumber: "12345678-2-42",
    });

    const result = await transitionTo(shopper, "ArrangingPayment");

    expect(result).toMatchObject({ order: { state: "ArrangingPayment" } });

    const order = "order" in result ? result.order : undefined;

    expect(order?.billingAddress).toMatchObject({
      company: "Minta Kft.",
      streetLine1: BUYER_ADDRESS.street,
      city: BUYER_ADDRESS.city,
      countryCode: "HU",
    });
    expect(order?.customFields.taxNumber).toBe("12345678-2-42");

    for (const email of await emailsFor(order?.code ?? "", 2)) {
      const body = emailText(email.body);

      expect(body).toContain("Számlázási adatok Minta Pénzügy Minta Kft. Fő u. 1. 3894 Telkibánya");
      expect(body).toContain("Adószám: 12345678-2-42");
      expect(body).not.toContain("Azonos a szállítási címmel");
    }
  });

  it("summarises each native line's configuration into its configText field", async () => {
    const order = await placeNativeOrder(0);

    for (const line of await settledLineSummaries(server, order.code)) {
      const selections = JSON.parse(line.selections ?? "{}") as Record<string, unknown>;

      if (Object.keys(selections).length === 0) {
        continue;
      }

      expect(line.configText).toBeTruthy();
      expect(line.configText).toContain(": ");
    }
  });

  it("summarises an English buyer's lines in Hungarian for the owner", async () => {
    const order = await placeNativeOrder(0, "en");
    const summaries = await settledLineSummaries(server, order.code);
    const configTexts = summaries.map((line) => line.configText ?? "");

    expect(configTexts).toContainEqual(expect.stringContaining("Szegély: Igen"));
    expect(configTexts.join("\n")).not.toContain("Yes");
  });

  it("charges the delivery below the free-shipping threshold and says so in both emails", async () => {
    const order = await placeNativeOrder(0);

    expect(order.shippingLines.map((line) => line.priceWithTax)).toEqual([2500]);

    const emails = await emailsFor(order.code, 2);

    expect(emails.map((email) => email.recipient).toSorted()).toEqual(
      [BUYER.emailAddress, OWNER_EMAIL].toSorted()
    );

    for (const email of emails) {
      const body = emailText(email.body);

      expect(body).toContain("Párna (2 db)");
      expect(body).toContain("Anyag: int-pamut (kek)");
      expect(body).toContain("Szegély: Igen");
      expect(body).toContain("Méret: Nagy");
      expect(body).toContain("Szalag (1 db)");
      expect(body).toContain("Hossz: 150 cm");
      expect(body).toContain("GLS házhozszállítás");
      expect(body).toContain("2500 Ft");
      expect(body).toContain("Szállítási cím Fő u. 1. 3894 Telkibánya");
      expect(body).toContain("Számlázási adatok Azonos a szállítási címmel");
    }
  });

  it("delivers free above the threshold: the shipping line is zero and the emails say ingyenes", async () => {
    const order = await placeNativeOrder(5);
    const total = order.subTotalWithTax;

    expect(total).toBeGreaterThanOrEqual(60_000);
    expect(order.shippingWithTax).toBe(0);
    expect(order.totalWithTax).toBe(total);

    for (const email of await emailsFor(order.code, 2)) {
      const body = emailText(email.body);

      expect(body).toContain("Fészek (5 db)");
      expect(body).toContain("ingyenes");
    }
  });
});

describe("the order emails' languages", () => {
  it("writes the buyer's confirmation in the order's language and the owner's notification in Hungarian", async () => {
    const order = await placeNativeOrder(0, "en");
    const emails = await emailsFor(order.code, 2);
    const owner = emails.find((email) => email.recipient === OWNER_EMAIL);
    const buyer = emails.find((email) => email.recipient === BUYER.emailAddress);

    expect(owner?.subject).toBe(`Új rendelés: ${order.code}`);
    expect(emailText(owner?.body ?? "")).toContain("Szállítási cím Fő u. 1. 3894 Telkibánya");
    expect(emailText(owner?.body ?? "")).toContain("Szegély: Igen");
    expect(buyer?.subject).toBe(`Thank you for your order: ${order.code}`);
    expect(emailText(buyer?.body ?? "")).toContain("Delivery address Fő u. 1. 3894 Telkibánya");
    expect(emailText(buyer?.body ?? "")).toContain(": Yes");
  });
});

describe("the order emails' payment path", () => {
  it("writes the deposit wording into the COD order's confirmation", async () => {
    const order = await placeNativeOrder(0, undefined, "gls-utanvet");
    const emails = await emailsFor(order.code, 2);
    const buyer = emails.find((email) => email.recipient === BUYER.emailAddress);

    const body = emailText(buyer?.body ?? "");

    expect(body).toContain("előleg tartozik");
    expect(body).toContain("előlegszámla");
    expect(body).toContain("futárnak");
    expect(body).not.toContain("teljes összegét");
  });

  it("writes the prepay wording into a full-prepay order's confirmation", async () => {
    const order = await placeNativeOrder(0);
    const emails = await emailsFor(order.code, 2);
    const buyer = emails.find((email) => email.recipient === BUYER.emailAddress);

    const body = emailText(buyer?.body ?? "");

    expect(body).toContain("teljes összegét");
    expect(body).toContain("díjbekérőt vagy számlát");
    expect(body).not.toContain("előleg tartozik");
  });

  async function buyerEmail(order: Order): Promise<{ html: string; text: string }> {
    const emails = await emailsFor(order.code, 2);
    const html = emails.find((email) => email.recipient === BUYER.emailAddress)?.body ?? "";

    return { html, text: emailText(html) };
  }

  function linkFor(code: string, language: "hu" | "en"): string {
    const secret = process.env.TOKEN_SECRET;

    if (secret === undefined) {
      throw new Error("the integration env must carry TOKEN_SECRET");
    }

    const prefix = language === "en" ? "" : `/${language}`;

    return `${prefix}/payment/confirmation?orderCode=${code}&token=${paymentLinkToken(secret, code)}`;
  }

  /** The payment link as a browser reads it: the href with its HTML entities decoded. */
  function paymentHref(html: string): string | undefined {
    const href = /href="([^"]*payment\/confirmation[^"]*)"/.exec(html)?.[1];

    return href?.replaceAll("&#x3D;", "=").replaceAll("&amp;", "&");
  }

  function escapeRegExp(value: string): string {
    return value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  }

  it("tells a Barion buyer about the card payment and links the payment page", async () => {
    const order = await placeNativeOrder(0, undefined, "gls-elore-utalas", "barion");
    const { html, text } = await buyerEmail(order);

    expect(text).toContain("Barion");
    expect(text).toContain("számlát");
    expect(text).not.toContain("díjbekérő");
    expect(paymentHref(html)).toMatch(
      new RegExp(`^https?://[^/]+${escapeRegExp(linkFor(order.code, "hu"))}$`)
    );
  });

  it("tells a bank-transfer buyer about the díjbekérő, with no payment link", async () => {
    const order = await placeNativeOrder(0, undefined, "gls-elore-utalas", "bank-transfer");
    const { html, text } = await buyerEmail(order);

    expect(text).toContain("díjbekérőt");
    expect(text).toContain("átutalással");
    expect(text).not.toContain("Barion");
    // No payment page opens for a bank-transfer buyer: the díjbekérő is the demand.
    expect(text).not.toContain("fizetési oldal");
    expect(html).not.toContain("/payment/confirmation");
  });

  it("words the deposit for each payment choice", async () => {
    const barion = await buyerEmail(await placeNativeOrder(0, undefined, "gls-utanvet", "barion"));

    expect(barion.text).toContain("előleg tartozik");
    expect(barion.text).toContain("Barion");
    expect(barion.text).toContain("előlegszámla");
    expect(barion.text).toContain("futárnak");
    expect(paymentHref(barion.html)).toContain("/payment/confirmation?orderCode=");

    const transfer = await buyerEmail(
      await placeNativeOrder(0, undefined, "gls-utanvet", "bank-transfer")
    );

    expect(transfer.text).toContain("előleg tartozik");
    expect(transfer.text).toContain("díjbekérőt");
    expect(transfer.text).toContain("előlegszámla");
    expect(transfer.text).toContain("futárnak");
    expect(transfer.html).not.toContain("/payment/confirmation");
  });

  it("links the payment page without a prefix from an English Barion order", async () => {
    const order = await placeNativeOrder(0, "en", "gls-elore-utalas", "barion");
    const { html } = await buyerEmail(order);

    expect(paymentHref(html)).toMatch(
      new RegExp(`^https?://[^/]+${escapeRegExp(linkFor(order.code, "en"))}$`)
    );
  });
});

const INSTRUCTIONS_QUERY = `query($orderCode: String!, $token: String) {
  bankTransferInstructions(orderCode: $orderCode, token: $token) {
    beneficiary accountNumber iban swift amount currencyCode reference deadline
  }
}`;

const InstructionsSchema = z.object({
  bankTransferInstructions: z
    .object({
      beneficiary: z.string(),
      accountNumber: z.string(),
      iban: z.string().nullable(),
      swift: z.string().nullable(),
      amount: z.number(),
      currencyCode: z.string(),
      reference: z.string().nullable(),
      deadline: z.string(),
    })
    .nullable(),
});

describe("the bank transfer details", () => {
  beforeAll(async () => {
    await setChannelBankAccount(server, OWNER_ACCOUNT);
  });

  afterAll(async () => {
    await setChannelBankAccount(server, null);
  });

  async function buyerText(order: Order): Promise<string> {
    const emails = await emailsFor(order.code, 2);

    return emailText(emails.find((email) => email.recipient === BUYER.emailAddress)?.body ?? "");
  }

  it("gives the transfer buyer the account, the total and the díjbekérő's number as the reference", async () => {
    const order = await placeNativeOrder(0, undefined, "gls-elore-utalas", "bank-transfer");
    const text = await buyerText(order);

    expect(text).toContain("Utalási adatok");
    expect(text).toContain(`Kedvezményezett ${OWNER_ACCOUNT.transferBeneficiary}`);
    expect(text).toContain(`Bankszámlaszám ${OWNER_ACCOUNT.transferAccountNumber}`);
    expect(text).toMatch(/Közlemény FAKE-2026-\d+/);
    expect(text).not.toContain("kiemeljük a díjbekérőt küldő e-mailben");
    expect(text).not.toContain(`Közlemény ${order.code}`);
    expect(text).toContain(`Összeg ${forintText(order.totalWithTax)}`);
    expect(text).not.toContain(OWNER_ACCOUNT.transferIban);
  });

  it("asks only the deposit of a deferred order", async () => {
    const order = await placeNativeOrder(0, undefined, "gls-utanvet", "bank-transfer");

    expect(await buyerText(order)).toContain("Összeg 6000 Ft");
  });

  it("adds the IBAN and SWIFT for the English buyer", async () => {
    const order = await placeNativeOrder(0, "en", "gls-elore-utalas", "bank-transfer");
    const text = await buyerText(order);

    expect(text).toContain("Bank transfer details");
    expect(text).toContain(`IBAN ${OWNER_ACCOUNT.transferIban}`);
    expect(text).toContain(`SWIFT/BIC ${OWNER_ACCOUNT.transferSwift}`);
    expect(text).toMatch(/Payment reference FAKE-2026-\d+/);
    expect(text).not.toContain("highlighted in the email that sends it");
    expect(text).not.toContain(`Payment reference ${order.code}`);
  });

  it("leaves the table out of a Barion buyer's confirmation", async () => {
    const order = await placeNativeOrder(0, undefined, "gls-elore-utalas", "barion");

    expect(await buyerText(order)).not.toContain("Utalási adatok");
  });

  it("serves the instructions to the placing session only", async () => {
    const { shopper, order } = await placeNativeOrderAs(
      newShopper(server),
      0,
      "gls-elore-utalas",
      "bank-transfer"
    );

    const rows = await waitForIssued(server, order.code, (current) =>
      current.some((row) => row.kind === "dijbekero")
    );
    const dijbekero = rows.find((row) => row.kind === "dijbekero");

    const own = await run(
      shopper.client,
      INSTRUCTIONS_QUERY,
      { orderCode: order.code },
      InstructionsSchema
    );

    expect(own.bankTransferInstructions).toMatchObject({
      beneficiary: OWNER_ACCOUNT.transferBeneficiary,
      accountNumber: OWNER_ACCOUNT.transferAccountNumber,
      amount: order.totalWithTax,
      currencyCode: "HUF",
      reference: dijbekero?.documentNumber,
    });
    expect(own.bankTransferInstructions?.deadline).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const foreign = await run(
      newShopper(server).client,
      INSTRUCTIONS_QUERY,
      { orderCode: order.code },
      InstructionsSchema
    );

    expect(foreign.bankTransferInstructions).toBeNull();
  });
});

describe("a guest using a registered customer's email", () => {
  it("is refused without harming the order, and a different email recovers it", async () => {
    await createRegisteredCustomer(server, "regisztralt@example.com");

    const shopper = newShopper(server);
    const before = await addLine(shopper, parna(PAMUT));

    await expect(setCustomer(shopper, "regisztralt@example.com")).rejects.toMatchObject({
      errorCode: "EMAIL_ADDRESS_CONFLICT_ERROR",
      message: "The email address is not available.",
    });

    const after = await activeOrder(shopper);

    expect(after.state).toBe("AddingItems");
    expect(after.customer).toBeNull();
    // Line identity survives the refused save; the configText summary lands
    // asynchronously, so the comparison stays on the stable shape.
    expect(after.lines.map((line) => [line.id, line.productVariant.sku, line.quantity])).toEqual(
      before.lines.map((line) => [line.id, line.productVariant.sku, line.quantity])
    );

    const recovered = await setCustomer(shopper);

    expect(recovered.customer?.emailAddress).toBe(BUYER.emailAddress);
    await setAddress(shopper);
    await chooseShipping(shopper, "szemelyes");
    await setOrderNotes(shopper, {
      message: "",
      termsAccepted: true,
    });
    expect(await transitionTo(shopper, "ArrangingPayment")).toMatchObject({
      order: { state: "ArrangingPayment" },
    });
  });
});
