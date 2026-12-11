import { describe, expect, it } from "vitest";
import { buildPickupPointView } from "./pickup-point-view";

describe("buildPickupPointView", () => {
  it("formats a complete GLS pickup point snapshot", () => {
    const view = buildPickupPointView({
      customFields: {
        pickupPoint: {
          id: "1052-NOGROUPGRP01",
          type: "parcel-locker",
          name: "Allee GLS Automata",
          street: "Október huszonharmadika utca",
          houseNumber: "8-10",
          houseNumberInfo: "fszt.",
          city: "Budapest",
          zipCode: "1117",
          countryCode: "HU",
        },
      },
    });

    expect(view).toEqual({
      id: "1052-NOGROUPGRP01",
      name: "Allee GLS Automata",
      typeLabel: "GLS Csomagautomata",
      addressLines: ["Október huszonharmadika utca 8-10 fszt.", "1117 Budapest", "HU"],
    });
  });

  it("returns null when pickupPoint is absent or has no id", () => {
    expect(buildPickupPointView({ customFields: { pickupPoint: null } })).toBeNull();
    expect(
      buildPickupPointView({
        customFields: {
          pickupPoint: {
            id: "",
            type: null,
            name: null,
            street: null,
            houseNumber: null,
            houseNumberInfo: null,
            city: null,
            zipCode: null,
            countryCode: null,
          },
        },
      })
    ).toBeNull();
  });
});
