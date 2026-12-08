const message =
  "Hardcoded localhost URLs break when integration files run in parallel on per-pool ports (backend/integration/env.ts derives PORT from the vitest pool id). Build the origin with apiBaseUrl() from ./harness instead.";

const localhostPort = String.raw`/localhost:(?!5432\b)\d+/`;

export const integrationApiUrlSelectors = [
  `Literal[value=${localhostPort}]`,
  `TemplateElement[value.raw=${localhostPort}]`,
].map((selector) => ({ selector, message }));

export const integrationApiUrlFiles = ["backend/integration/**/*.ts"];
