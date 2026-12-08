import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";
import { integrationApiUrlSelectors } from "./integration-api-url";

function violations(code: string): number {
  const linter = new Linter({ configType: "flat" });

  return linter.verify(
    code,
    {
      files: ["**/*.ts"],
      languageOptions: { parser: tseslint.parser },
      rules: { "no-restricted-syntax": ["error", ...integrationApiUrlSelectors] },
    },
    "backend/integration/example.test.ts"
  ).length;
}

describe("integration API URL guard", () => {
  it.each([
    ["a string literal with localhost:4000", 'const url = "http://localhost:4000/shop-api";'],
    ["a template literal with localhost:3000", "const url = `http://localhost:3000/${path}`;"],
  ])("blocks %s", (_name, code) => {
    expect(violations(code)).toBeGreaterThan(0);
  });

  it("allows postgres localhost:5432 and dynamic ports", () => {
    expect(
      violations(`
        const db = "postgres://user:pass@localhost:5432/db";
        const api = \`http://localhost:\${port}/shop-api\`;
      `)
    ).toBe(0);
  });
});
