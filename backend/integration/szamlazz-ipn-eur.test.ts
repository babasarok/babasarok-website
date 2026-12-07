/**
 * Seam: the Számlázz.hu IPN receiver's non-HUF handling against a real EUR
 * order. The live-only trigger: a Barion-settled EUR order's issued-paid
 * számla makes Számlázz.hu fire an IPN whose body carries no currency
 * (BABW-2026-5, 2026-12-06). A covered order's IPN is newsless — the Barion
 * callback already recorded the payment — and is discarded silently; an
 * uncovered one is noted on the order without an email, because bank
 * transfer settles HUF orders only and the receiver never reconciles or
 * records from a non-HUF IPN.
 */
import { readdir } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { TransactionalConnection } from "@vendure/core";
import type { Repository } from "typeorm";
import { FakeBarionClient } from "../dist/plugins/barion/fake-barion-client";
import { BARION_CLIENT } from "../dist/plugins/barion/barion-shared";
import { FakeSzamlazzAgent } from "../dist/plugins/invoicing/fake-szamlazz-agent";
import { IssuedDocument } from "../dist/plugins/invoicing/issued-document.entity";
import { SZAMLAZZ_AGENT } from "../dist/plugins/invoicing/invoicing.service";
import { paymentsOf, postCallback, startIntent, waitFor } from "./barion-flow";
import { placedEurOrder, seedEurReadyMade } from "./eur-storefront";
import { apiBaseUrl, EMAIL_OUT_DIR, run, startServer, type IntegrationServer } from "./harness";

const EUR_CHANNEL_TOKEN = "m14-ipn-eur-token";

const IPN_TOKEN = process.env["TEST_SZAMLAZZ_IPN_TOKEN"] ?? "";

if (IPN_TOKEN === "") {
  throw new Error("The IPN receiver tests need TEST_SZAMLAZZ_IPN_TOKEN in integration.env.");
}

const HISTORY_QUERY = `query($id: ID!) {
  order(id: $id) { history { items { type isPublic data } } }
}`;

const HistorySchema = z.object({
  order: z.object({
    history: z.object({
      items: z.array(
        z.object({
          type: z.string(),
          isPublic: z.boolean(),
          data: z.record(z.string(), z.unknown()),
        })
      ),
    }),
  }),
});

let server: IntegrationServer;
let agent: FakeSzamlazzAgent;
let barion: FakeBarionClient;
let documents: Repository<IssuedDocument>;
let sku: string;

beforeAll(async () => {
  server = await startServer({ eurChannelToken: EUR_CHANNEL_TOKEN });
  sku = await seedEurReadyMade(server, {
    name: "M14 IPN",
    slug: "m14-ipn",
    sku: "m14-ipn-a",
    hufPrice: 15_000,
    eurPrice: 1999,
  });

  const szamlazzAgent: unknown = server.app.get(SZAMLAZZ_AGENT);

  if (!(szamlazzAgent instanceof FakeSzamlazzAgent)) {
    throw new TypeError(
      "the integration suite must run against the in-process fake Számlázz Agent"
    );
  }

  agent = szamlazzAgent;

  const barionClient: unknown = server.app.get(BARION_CLIENT);

  if (!(barionClient instanceof FakeBarionClient)) {
    throw new TypeError("the integration suite must run against the in-process fake Barion");
  }

  barion = barionClient;
  documents = server.app.get(TransactionalConnection).rawConnection.getRepository(IssuedDocument);
});

afterAll(async () => {
  await server.stop();
});

async function notesOf(orderId: string): Promise<string[]> {
  const data = await run(server.supersetAdmin, HISTORY_QUERY, { id: orderId }, HistorySchema);

  return data.order.history.items
    .filter((item) => item.type === "ORDER_NOTE" && !item.isPublic)
    .map((item) => String(item.data["note"]));
}

async function waitForIssued(code: string, kind: string): Promise<IssuedDocument[]> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const rows = await documents.find({ where: { orderCode: code } });

    if (rows.some((row) => row.kind === kind)) {
      return rows;
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(`The ${kind} document of order ${code} did not land in time.`);
}

async function postIpn(fields: Record<string, string>): Promise<Response> {
  return fetch(`${apiBaseUrl()}/payments/szamlazz/ipn/${IPN_TOKEN}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });
}

async function settledEurOrder(): Promise<{ id: string; code: string; szamla: string }> {
  const { shopper, order } = await placedEurOrder(server, EUR_CHANNEL_TOKEN, sku);
  const intent = await startIntent(shopper, order.code);

  barion.setStatus(intent.paymentId, "Succeeded", [
    {
      transactionId: "tx-1",
      posTransactionId: "pos-tx-1",
      total: order.totalWithTax,
      type: "CardPayment",
      status: "Succeeded",
    },
  ]);

  await postCallback(intent.paymentId);
  await waitFor(server, order.code, (current) =>
    Promise.resolve(current.state === "PaymentSettled")
  );

  const rows = await waitForIssued(order.code, "szamla");
  const szamla = rows.find((row) => row.kind === "szamla")?.documentNumber;

  if (szamla === undefined) {
    throw new Error(`No szamla row for ${order.code}.`);
  }

  const placed = await paymentsOf(server, order.code);

  return { id: placed.id, code: order.code, szamla };
}

/** The flag email's subject carries the order code, so its file name would too. */
async function flagEmailFileNames(code: string): Promise<string[]> {
  return (await readdir(EMAIL_OUT_DIR).catch(() => [])).filter(
    (file) => file.includes(code.toLowerCase()) && file.includes("figyelmeztetes")
  );
}

describe("the receiver's non-HUF handling", () => {
  it("silently discards the IPN of a Barion-covered EUR order", async () => {
    const { id, code, szamla } = await settledEurOrder();
    const before = await paymentsOf(server, code);

    const ack = await postIpn({
      szlahu_szamlaszam: szamla,
      szlahu_rendelesszam: code,
      szlahu_kifizetettbrutto: String(before.payments[0]?.amount ?? 0),
    });

    expect(ack.status).toBe(200);
    expect((await paymentsOf(server, code)).payments).toHaveLength(1);
    expect((await notesOf(id)).some((note) => note.includes(szamla))).toBe(false);
    expect(
      agent.queries.every((query) => query.orderNumber !== code && query.documentNumber !== szamla)
    ).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 3000));
    expect(await flagEmailFileNames(code)).toEqual([]);
  });

  it("notes an uncovered EUR order for manual review without emailing", async () => {
    const { order } = await placedEurOrder(server, EUR_CHANNEL_TOKEN, sku);
    const placed = await paymentsOf(server, order.code);

    const ack = await postIpn({
      szlahu_szamlaszam: "TULAJ-2026-9",
      szlahu_rendelesszam: order.code,
      szlahu_kifizetettbrutto: "1999",
    });

    expect(ack.status).toBe(200);

    const notes = await notesOf(placed.id);
    const note = notes.find((candidate) => candidate.includes("TULAJ-2026-9"));

    expect(note).toBeDefined();
    expect(note).toContain("nem tartalmaz pénznemet");
    expect(note).toContain("ellenőrizd kézzel");

    const after = await paymentsOf(server, order.code);

    expect(after.payments).toHaveLength(0);
    expect(after.state).toBe("ArrangingPayment");
    expect(
      agent.queries.every(
        (query) => query.orderNumber !== order.code && query.documentNumber !== "TULAJ-2026-9"
      )
    ).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 3000));
    expect(await flagEmailFileNames(order.code)).toEqual([]);
  });
});
