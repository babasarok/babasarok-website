import type { TransactionalConnection } from "@vendure/core";

const SETUP_SEED_LOCK_KEY = 5_130_001;

export async function withSetupSeedLock(
  connection: TransactionalConnection,
  work: () => Promise<void>
): Promise<void> {
  const runner = connection.rawConnection.createQueryRunner();

  await runner.connect();
  await runner.query("select pg_advisory_lock($1)", [SETUP_SEED_LOCK_KEY]);

  try {
    await work();
  } finally {
    await runner.query("select pg_advisory_unlock($1)", [SETUP_SEED_LOCK_KEY]);
    await runner.release();
  }
}
