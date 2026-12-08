import { describe, expect, it } from "vitest";
import { placeholderLabelPdf } from "./fake-gls-client";

describe("placeholderLabelPdf", () => {
  it("is a structurally valid PDF whose xref points at its objects", () => {
    const text = new TextDecoder().decode(placeholderLabelPdf("FAKE GLS LABEL 90000000001"));

    expect(text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(text).toContain("FAKE GLS LABEL 90000000001");

    const startxref = Number(/startxref\n(\d+)/.exec(text)?.[1]);

    expect(text.slice(startxref).startsWith("xref\n")).toBe(true);

    const offsets = [...text.matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));

    expect(offsets).toHaveLength(5);

    for (const [i, offset] of offsets.entries()) {
      expect(text.slice(offset).startsWith(`${i + 1} 0 obj`)).toBe(true);
    }
  });
});
