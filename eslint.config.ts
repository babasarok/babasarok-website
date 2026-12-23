import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
import astro from "eslint-plugin-astro";
import unicorn from "eslint-plugin-unicorn";
import svelte from "eslint-plugin-svelte";
import svelteConfig from "./svelte.config";

import { defineConfig, globalIgnores } from "eslint/config";
import {
  variantOptionReadAllowlist,
  variantOptionReadFiles,
  variantOptionReadSelectors,
} from "./eslint/variant-option-reads";
import {
  catalogFetchFiles,
  catalogFetchImports,
  onDemandPageAllowlist,
  onDemandPageFiles,
  onDemandPageSelectors,
} from "./eslint/catalog-rendering";
import {
  historyStateAllowlist,
  historyStateFiles,
  historyStateSelectors,
} from "./eslint/history-state";
import { integrationApiUrlFiles, integrationApiUrlSelectors } from "./eslint/integration-api-url";
import {
  hungarianTextAllowlist,
  localizedPathAllowlist,
  siteLanguageFiles,
  siteLanguageIgnores,
  siteLanguagePlugin,
} from "./eslint/site-language";

const noExtensionImports = {
  regex: String.raw`^\.{1,2}/.*\.[cm]?[jt]sx?$`,
  message:
    "Import relative modules without an extension. tsc (CJS emit), the vendure dashboard's config loader, vite and tsx all resolve extensionless specifiers; scripts run through tsx, not plain node.",
};

export default defineConfig([
  globalIgnores([
    "node_modules/",
    "dist/",
    ".astro/",
    ".pnpm-store",
    "public/admin/",
    "tina/__generated__",
    "scripts",
    "old",
    // Has its own toolchain (Vendure/NestJS decorators) and tsconfigs; linted
    // by the backend-scoped block below against those tsconfigs.
    "backend/dist",
    "backend/node_modules",
    "backend/src/gql",
  ]),
  {
    plugins: { js, astro, unicorn },
    extends: ["js/recommended"],
    linterOptions: {
      reportUnusedDisableDirectives: "error",
      reportUnusedInlineConfigs: "error",
    },
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
        // Defined by the gtag shim in Base.astro; typed via @types/gtag.js.
        gtag: "readonly",
      },
    },
  },
  tseslint.configs.strictTypeChecked,
  unicorn.configs.unopinionated,
  svelte.configs.recommended,
  astro.configs.recommended,
  astro.configs["jsx-a11y-strict"],
  {
    languageOptions: {
      parserOptions: {
        parser: "@typescript-eslint/parser",
        project: "./tsconfig.json",
        extraFileExtensions: [".astro", ".svelte"],
      },
    },
    settings: {
      react: {
        // TODO: Track https://github.com/jsx-eslint/eslint-plugin-react/issues/3977 and revert back to detect when fixed
        version: "18",
      },
    },
    rules: {
      "astro/no-conflict-set-directives": "error",
      // Too many false positives, so sad
      "astro/no-unused-css-selector": "off",
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-import-type-side-effects": "error",
      // unused vars are not the end of the world, they are useful during development
      // and can be stripped during build anyway.
      // Ignore `_`-prefixed identifiers (intentional unused convention) and `Props`
      // (Astro convention: declared for caller type-checking even when not destructured).
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_|^Props$",
          caughtErrorsIgnorePattern: "^_",
          destructuredArrayIgnorePattern: "^_",
        },
      ],
      // We know full well which functions need to be async
      // and which ones don't
      "@typescript-eslint/require-await": "off",
      // Always explicitly define function return types with some caveats
      "@typescript-eslint/explicit-function-return-type": [
        "error",
        {
          allowConciseArrowFunctionExpressionsStartingWithVoid: false,
          allowDirectConstAssertionInArrowFunctions: true,
          allowExpressions: true,
          allowFunctionsWithoutTypeParameters: false,
          allowHigherOrderFunctions: true,
          allowIIFEs: false,
          allowTypedFunctionExpressions: true,
        },
      ],
      "unicorn/no-empty-file": "error",
      "no-restricted-imports": ["error", { patterns: [noExtensionImports] }],
      // We prefer if/else over ternaries
      "unicorn/prefer-ternary": "off",
      curly: "error",
      "@typescript-eslint/no-empty-object-type": [
        "error",
        {
          allowInterfaces: "with-single-extends",
        },
      ],
      "@typescript-eslint/restrict-template-expressions": [
        "error",
        {
          allowNumber: true,
          allowBoolean: true,
          allowNullish: true,
          allowAny: false,
          allowRegExp: false,
        },
      ],
    },
  },
  {
    files: ["backend/**/*.ts", "backend/**/*.tsx", "backend/**/*.mts"],
    languageOptions: {
      parserOptions: {
        parser: "@typescript-eslint/parser",
        project: [
          "./tsconfig.json",
          "./backend/tsconfig.json",
          "./backend/tsconfig.dashboard.json",
          "./backend/src/dashboard/tsconfig.json",
          "./backend/tsconfig.scripts.json",
          "./backend/tsconfig.integration.json",
        ],
        extraFileExtensions: [],
      },
    },
    rules: {
      // Vendure plugin definitions are empty decorated classes.
      "@typescript-eslint/no-extraneous-class": ["error", { allowEmpty: true }],
    },
  },
  {
    // The shared folder holds the canonical schemas and pricing logic that
    // the site and dashboard also import as TypeScript source — its code
    // must stay free of backend-only dependencies (Vendure entities, server
    // env, site paths) so every consumer can bundle it. Relative imports
    // within the folder and plain libraries (zod) only.
    files: ["backend/src/shared/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            noExtensionImports,
            {
              group: ["@vendure/*", "@/*"],
              message:
                "The shared schemas and pricing logic must stay consumer-agnostic: relative imports within the folder and plain libraries (zod) only. Backend-only dependencies belong in a plugin.",
            },
            {
              group: ["../../*"],
              message:
                "Shared code is imported by the site and dashboard as TypeScript source; it must not reach outside its own tree.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["backend/src/migrations/**/*.ts"],
    rules: {
      // TypeORM's migration generator emits `Promise<any>` signatures and
      // its own idioms; historical migrations are generator output, not
      // hand-written code.
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/consistent-type-imports": "off",
      "unicorn/no-useless-undefined": "off",
    },
  },
  {
    files: [
      "backend/src/index.ts",
      "backend/src/index-worker.ts",
      "backend/src/migrate.ts",
      "backend/src/env.ts",
      // Compiled to CommonJS, where __dirname is the idiomatic path source.
      "backend/src/vendure-config.ts",
      // Same compiled-CJS path anchor for the adjacent email template root.
      "backend/src/plugins/email/localized-template-loader.ts",
    ],
    rules: {
      // Process entry points: exiting with a status code is the contract, and
      // the compiled output is CommonJS, where top-level await is illegal.
      "unicorn/no-process-exit": "off",
      "unicorn/prefer-top-level-await": "off",
      // vendure-config.ts anchors on __dirname because the ts-node (vendure
      // dev) and compiled dist paths differ; import.meta is illegal in CJS.
      "unicorn/prefer-module": "off",
    },
  },
  {
    files: ["src/pages/**/*.astro"],
    rules: {
      // Astro frontmatter is a function body: `return` is how a page hands
      // back a Response (404, redirect).
      "unicorn/prefer-module": "off",
    },
  },
  {
    files: ["backend/scripts/**/*.ts"],
    rules: {
      // Process entry points: exiting with a status code is the contract.
      "unicorn/no-process-exit": "off",
    },
  },
  {
    files: variantOptionReadFiles,
    ignores: variantOptionReadAllowlist,
    rules: {
      "no-restricted-syntax": ["error", ...variantOptionReadSelectors],
    },
  },
  {
    files: catalogFetchFiles,
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [noExtensionImports], paths: [catalogFetchImports] },
      ],
    },
  },
  {
    files: onDemandPageFiles,
    ignores: onDemandPageAllowlist,
    rules: {
      "no-restricted-syntax": ["error", ...onDemandPageSelectors],
    },
  },
  {
    files: historyStateFiles,
    ignores: historyStateAllowlist,
    rules: {
      "no-restricted-syntax": ["error", ...historyStateSelectors],
    },
  },
  {
    files: integrationApiUrlFiles,
    rules: {
      "no-restricted-syntax": ["error", ...integrationApiUrlSelectors],
    },
  },
  {
    files: siteLanguageFiles,
    plugins: { "site-language": siteLanguagePlugin },
  },
  {
    files: siteLanguageFiles,
    ignores: [...siteLanguageIgnores, ...localizedPathAllowlist],
    rules: { "site-language/localized-paths": "error" },
  },
  {
    files: siteLanguageFiles,
    ignores: [...siteLanguageIgnores, ...hungarianTextAllowlist],
    rules: { "site-language/no-hungarian-text": "error" },
  },
  // Astro-specific warnings and recommendations for .astro files
  {
    files: ["**/*.astro"],
    rules: {
      // The `astro:*` virtual modules (e.g. `astro:components`) are typed as
      // `any` in the typed-lint pass because their generated types aren't part
      // of the ESLint TS project, so the `no-unsafe-*` family produces false
      // positives. TypeScript itself infers these correctly via `astro check`.
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-unsafe-return": "off",
      "@typescript-eslint/restrict-template-expressions": "off",
    },
  },
  {
    files: ["**/*.svelte", "**/*.svelte.ts", "**/*.svelte.js"],
    // See more details at: https://typescript-eslint.io/packages/parser/
    languageOptions: {
      parserOptions: {
        extraFileExtensions: [".svelte"],
        parser: tseslint.parser,
        svelteConfig,
      },
    },
    rules: {
      "unicorn/prefer-top-level-await": "off",
      "@typescript-eslint/no-confusing-void-expression": "off",
      "@typescript-eslint/no-useless-default-assignment": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-return": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
    },
  },
]);
