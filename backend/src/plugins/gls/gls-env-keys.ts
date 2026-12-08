export const LIVE_KEYS = {
  accountId: "MYGLS_HU_ACCOUNT_ID",
  email: "MYGLS_HU_EMAIL",
  password: "MYGLS_HU_PASSWORD",
} as const;

export const TEST_KEYS = {
  accountId: "TEST_MYGLS_HU_ACCOUNT_ID",
  email: "TEST_MYGLS_HU_EMAIL",
  password: "TEST_MYGLS_HU_PASSWORD",
} as const;

export const GLS_CONFIG_ENV_KEYS = [
  ...Object.values(LIVE_KEYS),
  ...Object.values(TEST_KEYS),
] as const;
