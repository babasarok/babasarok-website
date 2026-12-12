import { describe, expect, it } from "vitest";
import { depositTransitionRefusal } from "./deposit-transition";

describe("depositTransitionRefusal", () => {
  it("refuses a full-prepay arrangement", () => {
    expect(depositTransitionRefusal({ kind: "full" }, 10_000)).toBe(
      "A rendelés szállítási módja nem jár előleggel — az Előleg befizetve állapot nem alkalmazható."
    );
  });

  it("refuses a deposit arrangement with nothing settled", () => {
    expect(depositTransitionRefusal({ kind: "deposit", deposit: 5000 }, 0)).toBe(
      "Az előleg még nincs rögzítve — az Előleg befizetve állapotba csak az előleg kifizetése után léphet a rendelés."
    );
  });

  it("refuses a deposit arrangement with a partial settlement", () => {
    expect(depositTransitionRefusal({ kind: "deposit", deposit: 5000 }, 3000)).toBe(
      "Az előleg még nincs rögzítve — az Előleg befizetve állapotba csak az előleg kifizetése után léphet a rendelés."
    );
  });

  it("allows the transition once the deposit is settled exactly", () => {
    expect(depositTransitionRefusal({ kind: "deposit", deposit: 5000 }, 5000)).toBeUndefined();
  });

  it("allows the transition when more than the deposit is settled", () => {
    expect(depositTransitionRefusal({ kind: "deposit", deposit: 5000 }, 8300)).toBeUndefined();
  });
});
