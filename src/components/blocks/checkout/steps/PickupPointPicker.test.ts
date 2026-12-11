// @vitest-environment jsdom
// Seam: the pickup-point picker's dialog (search, badges, lazy point load) vs.
// the injected point source and the save callback's refusal — the wizard owns
// the cache and the queue, this proves the dialog's own behavior.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Result } from "@/lib/basket/api";
import type { GlsDeliveryPoint, PickupPoint } from "@/lib/basket/schemas";
import type { PickupPointSave } from "@/lib/basket/checkoutSaves";

import PickupPointPicker from "./PickupPointPicker.svelte";

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value(this: HTMLDialogElement) {
      if (!this.open) {
        return;
      }

      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    },
  });
});

afterEach(cleanup);

const ROUND_THE_CLOCK: GlsDeliveryPoint["openingHours"] = [1, 2, 3, 4, 5, 6, 7].map(
  (dayOfWeek) => ({ dayOfWeek, open: "00:00-24:00", breakTime: null })
);

const RETAIL: GlsDeliveryPoint["openingHours"] = [
  { dayOfWeek: 1, open: "06:00-18:00", breakTime: null },
  { dayOfWeek: 2, open: "06:00-18:00", breakTime: "12:00-12:30" },
  { dayOfWeek: 3, open: "06:00-18:00", breakTime: null },
  { dayOfWeek: 4, open: "06:00-18:00", breakTime: null },
  { dayOfWeek: 5, open: "06:00-18:00", breakTime: null },
  { dayOfWeek: 6, open: "08:00-14:00", breakTime: null },
  { dayOfWeek: 7, open: "10:00-12:00", breakTime: null },
];

const POINTS: GlsDeliveryPoint[] = [
  {
    id: "1052-NOGROUPGRP01",
    type: "parcel-shop",
    name: "SPAR",
    street: "Váci utca",
    houseNumber: "10",
    houseNumberInfo: null,
    city: "Budapest",
    zipCode: "1052",
    countryCode: "HU",
    cardPaymentAllowed: true,
    codHandler: true,
    openingHours: RETAIL,
    latitude: 47.4979,
    longitude: 19.0402,
  },
  {
    id: "1117-NOGROUPGRP02",
    type: "parcel-locker",
    name: "Körvasút sor csomagautomata",
    street: "Körvasút sor",
    houseNumber: "25",
    houseNumberInfo: null,
    city: "Budapest",
    zipCode: "1117",
    countryCode: "HU",
    cardPaymentAllowed: false,
    codHandler: true,
    openingHours: ROUND_THE_CLOCK,
    latitude: 47.4712,
    longitude: 19.0283,
  },
  {
    id: "4025-NOGROUPGRP03",
    type: "parcel-shop",
    name: "Coop",
    street: "Kossuth utca",
    houseNumber: "12",
    houseNumberInfo: null,
    city: "Debrecen",
    zipCode: "4025",
    countryCode: "HU",
    cardPaymentAllowed: false,
    codHandler: true,
    openingHours: RETAIL,
    latitude: 47.5297,
    longitude: 21.6262,
  },
];

const SNAPSHOT: PickupPoint = {
  id: "1052-NOGROUPGRP01",
  type: "parcel-shop",
  name: "SPAR",
  street: "Váci utca",
  houseNumber: "10",
  houseNumberInfo: null,
  city: "Budapest",
  zipCode: "1052",
  countryCode: "HU",
};

function ok(points: GlsDeliveryPoint[]): Result<GlsDeliveryPoint[]> {
  return { ok: true, value: points };
}

interface RenderOptions {
  selected?: PickupPoint;
  loadPoints?: (countryCode: string, refresh?: boolean) => Promise<Result<GlsDeliveryPoint[]>>;
  onPick?: (pointId: string) => Promise<PickupPointSave>;
}

type LoadPointsFn = (countryCode: string, refresh?: boolean) => Promise<Result<GlsDeliveryPoint[]>>;
type PickFn = (pointId: string) => Promise<PickupPointSave>;

function renderPicker(options: RenderOptions = {}): void {
  render(PickupPointPicker, {
    props: {
      locale: "hu",
      country: "HU",
      selected: options.selected,
      loadPoints:
        options.loadPoints ??
        ((_countryCode: string, _refresh?: boolean) => Promise.resolve(ok(POINTS))),
      onPick:
        options.onPick ??
        ((_pointId: string) => Promise.resolve<PickupPointSave>({ taken: true, refusal: null })),
    },
  });
}

async function openDialog(): Promise<HTMLDialogElement> {
  const trigger = await screen.findByRole("button", { name: "Csomagpont kiválasztása" });

  await fireEvent.click(trigger);

  return screen.findByRole("dialog", { name: "Csomagpont kiválasztása" });
}

describe("PickupPointPicker", () => {
  it("opens the dialog from the empty state and loads the country's points once", async () => {
    const loadPoints = vi.fn<LoadPointsFn>(() => Promise.resolve(ok(POINTS)));

    renderPicker({ loadPoints });

    const dialog = await openDialog();

    expect(dialog.hasAttribute("open")).toBe(true);
    await waitFor(() => {
      expect(screen.getAllByRole("listitem")).toHaveLength(3);
    });
    expect(loadPoints).toHaveBeenCalledTimes(1);
    expect(loadPoints).toHaveBeenCalledWith("HU", false);
  });

  it("shows the round-the-clock locker as 0–24 without a card payment badge", async () => {
    renderPicker();

    const dialog = await openDialog();

    await waitFor(() => {
      expect(dialog.textContent).toContain("0–24");
    });
    expect(screen.getByTestId("pickup-point-1052-NOGROUPGRP01").textContent).not.toContain(
      "Bankkártyás fizetés a helyszínen"
    );
    expect(screen.getByTestId("pickup-point-1117-NOGROUPGRP02").textContent).toContain("0–24");
    expect(screen.getByTestId("pickup-point-1052-NOGROUPGRP01").textContent).toContain(
      "Csomagpont"
    );
  });

  it("virtualizes a large list while keeping search across every point", async () => {
    const manyPoints: GlsDeliveryPoint[] = Array.from({ length: 500 }, (_, index) => ({
      id: `point-${index}`,
      type: "parcel-shop",
      name: index === 450 ? "Szeged Különleges Pont" : `Pont ${index}`,
      street: "Fő utca",
      houseNumber: String(index + 1),
      houseNumberInfo: null,
      city: index === 450 ? "Szeged" : "Budapest",
      zipCode: index === 450 ? "6720" : String(1000 + (index % 900)),
      countryCode: "HU",
      cardPaymentAllowed: true,
      codHandler: true,
      openingHours: RETAIL,
      latitude: 47.49,
      longitude: 19.04,
    }));

    renderPicker({ loadPoints: () => Promise.resolve(ok(manyPoints)) });

    await openDialog();
    await waitFor(() => {
      expect(screen.getAllByRole("listitem").length).toBeGreaterThan(0);
    });

    expect(screen.getAllByRole("listitem").length).toBeLessThan(50);

    await fireEvent.input(screen.getByTestId("pickup-search"), { target: { value: "Szeged" } });

    await waitFor(() => {
      expect(screen.getAllByRole("listitem")).toHaveLength(1);
    });
    expect(screen.getByTestId("pickup-point-point-450")).not.toBeNull();
  });

  it("filters the rows by postcode and city, and shows an empty verdict", async () => {
    renderPicker();

    await openDialog();
    await waitFor(() => {
      expect(screen.getAllByRole("listitem")).toHaveLength(3);
    });

    await fireEvent.input(screen.getByTestId("pickup-search"), { target: { value: "1052" } });
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByTestId("pickup-point-1052-NOGROUPGRP01")).not.toBeNull();

    await fireEvent.input(screen.getByTestId("pickup-search"), { target: { value: "Debrecen" } });
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByTestId("pickup-point-4025-NOGROUPGRP03")).not.toBeNull();

    await fireEvent.input(screen.getByTestId("pickup-search"), { target: { value: "nincs" } });
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.getByText("Nincs a keresésnek megfelelő átvételi pont.")).not.toBeNull();
  });

  it("highlights a row, enables confirm, and saves only on confirm", async () => {
    const onPick = vi.fn<PickFn>(() =>
      Promise.resolve<PickupPointSave>({ taken: true, refusal: null })
    );

    renderPicker({ onPick });

    const dialog = await openDialog();
    await waitFor(() => {
      expect(screen.getAllByRole("listitem")).toHaveLength(3);
    });

    const confirm = screen.getByTestId("pickup-confirm");

    expect(confirm.hasAttribute("disabled")).toBe(true);

    const row = screen.getByTestId("pickup-point-1052-NOGROUPGRP01");

    await fireEvent.click(row);

    expect(row.getAttribute("aria-pressed")).toBe("true");
    expect(confirm.hasAttribute("disabled")).toBe(false);
    expect(onPick).not.toHaveBeenCalled();
    expect(dialog.hasAttribute("open")).toBe(true);

    await fireEvent.click(confirm);

    await waitFor(() => {
      expect(dialog.hasAttribute("open")).toBe(false);
    });
    expect(onPick).toHaveBeenCalledWith("1052-NOGROUPGRP01");
    expect(screen.queryByTestId("pickup-refusal")).toBeNull();
  });

  it("shows the localized refusal when the save is refused", async () => {
    renderPicker({
      onPick: vi.fn(() =>
        Promise.resolve<PickupPointSave>({ taken: false, refusal: "UNKNOWN_POINT" })
      ),
    });

    const dialog = await openDialog();
    await waitFor(() => {
      expect(screen.getAllByRole("listitem")).toHaveLength(3);
    });

    await fireEvent.click(screen.getByTestId("pickup-point-1052-NOGROUPGRP01"));
    await fireEvent.click(screen.getByTestId("pickup-confirm"));

    await waitFor(() => {
      expect(dialog.hasAttribute("open")).toBe(false);
    });
    await waitFor(() => {
      expect(screen.getByTestId("pickup-refusal").textContent).toContain(
        "A kiválasztott csomagpont már nem elérhető. Válassz másikat."
      );
    });
  });

  it("falls back to the generic failure wording without the shop API's refusal reason", async () => {
    renderPicker({
      onPick: vi.fn(() => Promise.resolve<PickupPointSave>({ taken: false, refusal: null })),
    });

    await openDialog();
    await waitFor(() => {
      expect(screen.getAllByRole("listitem")).toHaveLength(3);
    });

    await fireEvent.click(screen.getByTestId("pickup-point-1052-NOGROUPGRP01"));
    await fireEvent.click(screen.getByTestId("pickup-confirm"));

    await waitFor(() => {
      expect(screen.getByTestId("pickup-refusal").textContent).toContain(
        "A kosár módosítása nem sikerült."
      );
    });
  });

  it("shows a failed load with a retry that refetches", async () => {
    let failing = true;

    const loadPoints = vi.fn<LoadPointsFn>(() =>
      Promise.resolve(
        failing
          ? { ok: false, failure: { reason: "errors.server", detail: "HTTP 500: x" } }
          : ok(POINTS)
      )
    );

    renderPicker({ loadPoints });

    const dialog = await openDialog();

    await waitFor(() => {
      expect(screen.getByText("A csomagpontok most nem tölthetők be.")).not.toBeNull();
    });
    expect(loadPoints).toHaveBeenCalledTimes(1);

    failing = false;
    await fireEvent.click(screen.getByRole("button", { name: "Újrapróbálás" }));

    await waitFor(() => {
      expect(screen.getAllByRole("listitem")).toHaveLength(3);
    });
    expect(loadPoints).toHaveBeenCalledTimes(2);
    expect(dialog.hasAttribute("open")).toBe(true);
  });

  it("renders the chosen point as a summary card with its opening hours", async () => {
    renderPicker({ selected: SNAPSHOT });

    const card = await screen.findByTestId("pickup-summary");

    expect(card.textContent).toContain("SPAR");
    expect(card.textContent).toContain("Váci utca 10");
    expect(card.textContent).toContain("1052 Budapest");
    expect(card.textContent).toContain("Csomagpont");
    expect(card.textContent).toContain("Nyitvatartás");
    expect(card.textContent).toContain("10:00-12:00");

    expect(screen.getByRole("dialog", { hidden: true }).hasAttribute("open")).toBe(false);
  });

  it("reopens the dialog from the summary card's modify affordance", async () => {
    renderPicker({ selected: SNAPSHOT });
    await screen.findByTestId("pickup-summary");

    await fireEvent.click(screen.getByRole("button", { name: "Módosítás" }));

    const dialog = await screen.findByRole("dialog", { name: "Csomagpont kiválasztása" });

    expect(dialog.hasAttribute("open")).toBe(true);
  });

  it("mounts the pickup map only when the mobile map tab is active and switches list/map tabs", async () => {
    renderPicker();

    expect(screen.queryByTestId("pickup-map")).toBeNull();

    await openDialog();

    expect(screen.queryByTestId("pickup-map")).toBeNull();

    const listTab = screen.getByTestId("pickup-view-list");
    const mapTab = screen.getByTestId("pickup-view-map");

    expect(listTab.getAttribute("aria-selected")).toBe("true");
    expect(mapTab.getAttribute("aria-selected")).toBe("false");

    await fireEvent.click(mapTab);
    expect(listTab.getAttribute("aria-selected")).toBe("false");
    expect(mapTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("pickup-map")).not.toBeNull();

    await fireEvent.click(listTab);
    expect(listTab.getAttribute("aria-selected")).toBe("true");
    expect(mapTab.getAttribute("aria-selected")).toBe("false");
    expect(screen.queryByTestId("pickup-map")).toBeNull();
  });
});
