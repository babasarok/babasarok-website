import { describe, expect, it } from "vitest";
import type { GlsParcelStatus } from "./gls-client";
import {
  glsStatusDecision,
  isReturnedStatus,
  unexpectedStatuses,
  wasHandedOver,
} from "./gls-status-decision";

function status(code: string, date: number | null, description = ""): GlsParcelStatus {
  return { code, date, description };
}

describe("glsStatusDecision", () => {
  it("does nothing before hand-over", () => {
    expect(glsStatusDecision([])).toEqual({ kind: "none" });
    expect(glsStatusDecision([status("51", 100, "Csomag rögzítve")])).toEqual({ kind: "none" });
    expect(glsStatusDecision([status("0.1", 100)])).toEqual({ kind: "none" });
  });

  it("ships on hand-over (both unpadded and zero-padded wire codes)", () => {
    expect(glsStatusDecision([status("1", 100, "átadva a GLS-nek")])).toEqual({ kind: "shipped" });
    expect(glsStatusDecision([status("01", 100, "GLS központban regisztrálva")])).toEqual({
      kind: "shipped",
    });
    expect(wasHandedOver([status("01", 100)])).toBe(true);
  });

  it("ships on transit after hand-over", () => {
    expect(
      glsStatusDecision([status("1", 100), status("31", 200, "szállítás alatt"), status("10", 300)])
    ).toEqual({ kind: "shipped" });
  });

  it("delivers on every delivered code (including zero-padded 05)", () => {
    for (const code of ["5", "05", "54", "58", "92"]) {
      expect(glsStatusDecision([status("01", 100), status(code, 200)])).toEqual({
        kind: "delivered",
      });
    }
  });

  it("delivers on the parcelshop pickup code, alone or after an arrival", () => {
    expect(glsStatusDecision([status("01", 100), status("59", 200, "Parcelshop pickup")])).toEqual({
      kind: "delivered",
    });
    expect(glsStatusDecision([status("01", 100), status("55", 200), status("059", 300)])).toEqual({
      kind: "delivered",
    });
  });

  it("arrives at the pickup point on the point statuses (zero-padded too)", () => {
    for (const code of ["55", "055", "56", "056", "97"]) {
      expect(glsStatusDecision([status("01", 100), status(code, 200)])).toEqual({
        kind: "arrival",
        status: status(code, 200),
      });
    }
  });

  it("reports the first arrival after the latest delivery/problem", () => {
    expect(
      glsStatusDecision([
        status("1", 100),
        status("57", 200, "maximális tárolási idő"),
        status("55", 300),
        status("97", 400),
      ])
    ).toEqual({ kind: "arrival", status: status("55", 300) });
  });

  it("an arrival after a problem is the re-attempt's success", () => {
    expect(
      glsStatusDecision([
        status("1", 100),
        status("401", 200, "a csomagautomata telített"),
        status("97", 300, "csomag a csomagautomatában"),
      ])
    ).toEqual({ kind: "arrival", status: status("97", 300, "csomag a csomagautomatában") });
  });

  it("an arrival after a delivery does not change the verdict", () => {
    expect(
      glsStatusDecision([
        status("1", 100),
        status("59", 200, "Parcelshop pickup"),
        status("55", 300),
      ])
    ).toEqual({ kind: "delivered" });
    expect(
      glsStatusDecision([
        status("1", 100),
        status("59", 200, "Parcelshop pickup"),
        status("55", 300),
        status("31", 400, "szállítás alatt"),
      ])
    ).toEqual({ kind: "delivered" });
  });

  it("reports a problem after a delivery even with trailing transit noise", () => {
    expect(
      glsStatusDecision([
        status("1", 100),
        status("5", 200, "kézbesítve"),
        status("16", 300, "nem volt készpénz"),
        status("31", 400, "szállítás alatt"),
      ])
    ).toEqual({ kind: "problem", status: status("16", 300, "nem volt készpénz") });
  });

  it("delivered beats an earlier problem even with trailing transit noise", () => {
    expect(
      glsStatusDecision([
        status("1", 100),
        status("17", 200, "címzett elutasította"),
        status("5", 300),
        status("31", 400, "szállítás alatt"),
      ])
    ).toEqual({ kind: "delivered" });
  });

  it("a problem after an arrival is reported (the parcel no longer waits)", () => {
    expect(glsStatusDecision([status("1", 100), status("55", 200), status("57", 300)])).toEqual({
      kind: "problem",
      status: status("57", 300),
    });
  });

  it("reports the locker problem codes", () => {
    for (const code of ["57", "401", "402", "404"]) {
      expect(glsStatusDecision([status("01", 100), status(code, 200)])).toEqual({
        kind: "problem",
        status: status(code, 200),
      });
    }
  });

  it("keeps every home-delivery code's verdict (regression)", () => {
    expect(glsStatusDecision([status("01", 100), status("5", 200)])).toEqual({ kind: "delivered" });
    expect(glsStatusDecision([status("01", 100), status("54", 200)])).toEqual({
      kind: "delivered",
    });
    expect(glsStatusDecision([status("01", 100), status("58", 200)])).toEqual({
      kind: "delivered",
    });
    expect(glsStatusDecision([status("01", 100), status("92", 200)])).toEqual({
      kind: "delivered",
    });
    expect(glsStatusDecision([status("1", 100), status("16", 200)])).toEqual({
      kind: "problem",
      status: status("16", 200),
    });
    expect(glsStatusDecision([status("1", 100), status("17", 200)])).toEqual({
      kind: "problem",
      status: status("17", 200),
    });
    expect(glsStatusDecision([status("1", 100), status("20", 200)])).toEqual({
      kind: "problem",
      status: status("20", 200),
    });
    expect(glsStatusDecision([status("1", 100), status("23", 200)])).toEqual({
      kind: "problem",
      status: status("23", 200),
    });
    expect(glsStatusDecision([status("1", 100), status("40", 200)])).toEqual({
      kind: "problem",
      status: status("40", 200),
    });
    expect(glsStatusDecision([status("1", 100), status("31", 200)])).toEqual({ kind: "shipped" });
  });

  it("handles a live MyGLS newest-first history with zero-padded codes", () => {
    expect(
      glsStatusDecision([
        status("05", 1_796_737_938_000, "Kiszállítva"),
        status("04", 1_796_714_634_000, "Csomag kiszállítás alatt"),
        status("10", 1_796_713_724_000, "Rollkarte check"),
        status("03", 1_796_710_616_000, "Csomag a kiszállító depóban"),
        status("27", 1_796_684_556_000, "Kis csomag"),
        status("01", 1_796_684_556_000, "GLS központban regisztrálva"),
        status("86", 1_796_656_303_000, "Lehívás - felvett csomag"),
        status("51", 1_796_633_041_007, "Csomag rögzítve"),
      ])
    ).toEqual({ kind: "delivered" });
  });

  it("delivered beats an earlier problem (the re-attempt succeeded)", () => {
    expect(
      glsStatusDecision([
        status("1", 100),
        status("17", 200, "címzett elutasította"),
        status("5", 300),
      ])
    ).toEqual({ kind: "delivered" });
  });

  it("reports the latest problem code", () => {
    expect(
      glsStatusDecision([
        status("1", 100),
        status("16", 200, "nem volt készpénz"),
        status("20", 300),
      ])
    ).toEqual({ kind: "problem", status: status("20", 300) });
    expect(glsStatusDecision([status("40", 100)])).toEqual({
      kind: "problem",
      status: status("40", 100),
    });
  });

  it("orders by status date, not list order", () => {
    expect(
      glsStatusDecision([status("5", 200, "kézbesítve"), status("16", 300, "nem volt készpénz")])
    ).toEqual({ kind: "problem", status: status("16", 300, "nem volt készpénz") });
  });

  it("keeps list order when dates are unparseable", () => {
    expect(glsStatusDecision([status("16", null), status("20", null)])).toEqual({
      kind: "problem",
      status: status("20", null),
    });
  });

  it("a problem before hand-over still reports (the parcel has moved back to GLS)", () => {
    expect(glsStatusDecision([status("23", 100)])).toEqual({
      kind: "problem",
      status: status("23", 100),
    });
  });

  it("recognizes returned status codes regardless of leading zeros", () => {
    expect(isReturnedStatus("23")).toBe(true);
    expect(isReturnedStatus("023")).toBe(true);
    expect(isReturnedStatus("40")).toBe(true);
    expect(isReturnedStatus("05")).toBe(false);
    expect(isReturnedStatus("0.1")).toBe(false);
  });

  it("flags non-pre-handover or unparseable status codes as unexpected", () => {
    expect(unexpectedStatuses([status("51", 100), status("86", 200)])).toEqual([]);
    expect(unexpectedStatuses([status("051", 100)])).toEqual([]);
    expect(unexpectedStatuses([status("51", 100), status("0.1", 200)])).toEqual([
      status("0.1", 200),
    ]);
    expect(unexpectedStatuses([status("99", 300, "ismeretlen")])).toEqual([
      status("99", 300, "ismeretlen"),
    ]);
  });
});
