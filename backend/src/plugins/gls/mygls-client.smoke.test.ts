/**
 * Seam: our MyGLS client vs the real MyGLS API (test environment only).
 * Hand-run, never in CI: `GLS_SMOKE=1 pnpm -C backend exec vitest run
 * src/plugins/gls/mygls-client.smoke.test.ts` with the TEST_MYGLS_HU_* and
 * TEST_MYGLS_SK_* accounts in backend/.env. A country's suite is skipped
 * until its account is configured; with no account at all everything
 * skips. Every parcel it creates it deletes again.
 */
import { describe, expect, it } from "vitest";
import type { GlsClient, GlsParcelRequest } from "./gls-client";
import { glsClientsFor, glsConfigFromEnv } from "./gls-config";
import type { MyGlsCountry } from "./mygls-client";

const enabled = process.env.GLS_SMOKE === "1";

function loadClients(): Partial<Record<MyGlsCountry, GlsClient>> | null {
  if (!enabled) {
    return null;
  }

  process.loadEnvFile(".env");

  const config = glsConfigFromEnv(process.env, false);

  if (config.mode !== "test") {
    return null;
  }

  return glsClientsFor(config);
}

const clients = loadClients();

const PARCEL_BASE = {
  clientReference: "SMOKE",
  content: "Babasarok API smoke test",
};

const HU_PARCEL: GlsParcelRequest = {
  ...PARCEL_BASE,
  pickupAddress: {
    name: "Babasarok Teszt",
    street: "Fő utca",
    houseNumber: "1",
    city: "Telkibánya",
    zipCode: "3896",
    countryCode: "HU",
    contactPhone: "+36301234567",
  },
  deliveryAddress: {
    name: "Teszt Címzett",
    street: "Váci utca",
    houseNumber: "10",
    houseNumberInfo: "2. emelet",
    city: "Budapest",
    zipCode: "1052",
    countryCode: "HU",
    contactName: "Teszt Címzett",
    contactPhone: "+36301234567",
    contactEmail: "cimzett@example.com",
  },
};

const SK_PARCEL: GlsParcelRequest = {
  ...PARCEL_BASE,
  pickupAddress: {
    name: "Babasarok Teszt",
    street: "Hlavná ulica",
    houseNumber: "1",
    city: "Bratislava",
    zipCode: "81101",
    countryCode: "SK",
    contactPhone: "+421900123456",
  },
  deliveryAddress: {
    name: "Teszt Címzett",
    street: "Obchodná ulica",
    houseNumber: "10",
    houseNumberInfo: "2. poschodie",
    city: "Bratislava",
    zipCode: "81101",
    countryCode: "SK",
    contactName: "Teszt Címzett",
    contactPhone: "+421900123456",
    contactEmail: "cimzett@example.com",
  },
};

async function createsAndDeletes(
  client: GlsClient,
  parcel: GlsParcelRequest,
  cashOnDelivery?: { amount: number; reference: string; currency: string }
): Promise<void> {
  const label = await client.createLabel({ ...parcel, cashOnDelivery });

  try {
    expect(label.parcelNumber).toBeGreaterThan(0);
    expect(new TextDecoder().decode(label.pdf.slice(0, 5))).toBe("%PDF-");
  } finally {
    await client.deleteLabel(label.parcelId);
  }

  await expect(client.deleteLabel(label.parcelId)).rejects.toMatchObject({
    failure: { kind: "rejected", errors: [{ code: 4 }] },
  });
}

describe.skipIf(!clients?.HU)("MyGLS HU test environment", () => {
  it.each([
    ["a prepaid parcel", undefined],
    ["a cash-on-delivery parcel", { amount: 12_345, reference: "SMOKE", currency: "HUF" }],
  ])("creates and deletes %s", async (_, cashOnDelivery) => {
    const client = clients?.HU;

    if (!client) {
      throw new Error("the HU suite ran without a configured HU account");
    }

    await createsAndDeletes(client, HU_PARCEL, cashOnDelivery);
  });
});

describe.skipIf(!clients?.SK)("MyGLS SK test environment", () => {
  it("creates and deletes a prepaid parcel", async () => {
    const client = clients?.SK;

    if (!client) {
      throw new Error("the SK suite ran without a configured SK account");
    }

    await createsAndDeletes(client, SK_PARCEL);
  });
});
