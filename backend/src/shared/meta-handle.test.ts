import { describe, expect, it } from "vitest";
import {
  MetaFbcSchema,
  MetaFbpSchema,
  MetaUserAgentSchema,
  buildMetaFbcFromFbclid,
  parseMetaHandlesFromCookie,
} from "./meta-handle";

describe("Meta handle schemas", () => {
  it("accepts valid _fbp values and rejects malformed ones", () => {
    expect(MetaFbpSchema.safeParse("fb.1.1596403881668.1116446470").success).toBe(true);
    expect(MetaFbpSchema.safeParse("fb.2.1700000000000.999").success).toBe(true);
    expect(MetaFbpSchema.safeParse("not-an-fbp").success).toBe(false);
    expect(MetaFbpSchema.safeParse("fb.1.1596403881668.abc").success).toBe(false);
  });

  it("accepts valid _fbc values preserving case and rejects malformed ones", () => {
    expect(
      MetaFbcSchema.safeParse("fb.1.1554763741205.AbCdEfGhIjKlMnOpQrStUvWxYz1234567890").success
    ).toBe(true);
    expect(MetaFbcSchema.safeParse("fb.1.1554763741205.IwAR0_abc-123").success).toBe(true);
    expect(MetaFbcSchema.safeParse("fb.1.1554763741205.has spaces").success).toBe(false);
    expect(MetaFbcSchema.safeParse("fb.1.notanumber.abc").success).toBe(false);
  });

  it("accepts non-empty user agents up to the max length", () => {
    expect(MetaUserAgentSchema.safeParse("Mozilla/5.0").success).toBe(true);
    expect(MetaUserAgentSchema.safeParse("   ").success).toBe(false);
    expect(MetaUserAgentSchema.safeParse("x".repeat(1025)).success).toBe(false);
  });
});

describe("parseMetaHandlesFromCookie", () => {
  it("extracts valid _fbp and _fbc cookies and ignores invalid ones", () => {
    const handles = parseMetaHandlesFromCookie(
      "session=abc; _fbp=fb.1.1596403881668.1116446470; _fbc=fb.1.1554763741205.IwAR0_xyz-9"
    );

    expect(handles).toEqual({
      fbp: "fb.1.1596403881668.1116446470",
      fbc: "fb.1.1554763741205.IwAR0_xyz-9",
    });
  });

  it("derives _fbc from fbclid when no _fbc cookie exists", () => {
    const handles = parseMetaHandlesFromCookie(
      "_fbp=fb.1.1596403881668.1116446470",
      "AbC_123-x",
      1_700_000_000_123
    );

    expect(handles).toEqual({
      fbp: "fb.1.1596403881668.1116446470",
      fbc: "fb.1.1700000000123.AbC_123-x",
    });
  });

  it("prefers an existing valid _fbc cookie over fbclid", () => {
    const handles = parseMetaHandlesFromCookie(
      "_fbc=fb.1.1554763741205.ExistingClick",
      "NewClick",
      1_700_000_000_123
    );

    expect(handles.fbc).toBe("fb.1.1554763741205.ExistingClick");
  });

  it("ignores invalid fbclid values", () => {
    expect(buildMetaFbcFromFbclid("bad value!")).toBeUndefined();
  });
});
