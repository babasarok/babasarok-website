import { describe, expect, it } from "vitest";
import { TrimmedTextSchema } from "./model";

describe("TrimmedTextSchema", () => {
  it.each([[""], [" a"], ["a "]])("rejects invalid trimmed text %j", (value) => {
    expect(TrimmedTextSchema.safeParse(value).success).toBe(false);
  });

  it.each(["Eu borito", "#4 candypink", "Fehér"])("accepts valid trimmed text %j", (value) => {
    expect(TrimmedTextSchema.parse(value)).toBe(value);
  });
});
