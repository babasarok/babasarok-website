import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The checkout offers Barion card payment on the prepaid GLS method besides
 * bank transfer, so its seeded name "GLS házhozszállítás előre utalással"
 * ("prepaid by transfer") no longer describes the method. Renames it to
 * "GLS házhozszállítás" — only where the name still equals the old seeded
 * default, so a name the owner already edited in the dashboard is preserved.
 * Scoped to the method's code (gls-elore-utalas, unchanged — the GLS worker,
 * invoicing and tests read it), so no other method's row is touched even if
 * it carries the same old name. Idempotent: after the rename no row matches
 * the guard.
 */
export const GLS_PREPAID_METHOD_NAME_UP_STATEMENTS: readonly string[] = [
  `UPDATE "shipping_method_translation"
   SET "name" = 'GLS házhozszállítás',
       "updatedAt" = now()
   WHERE "name" = 'GLS házhozszállítás előre utalással'
     AND "baseId" IN (SELECT "id" FROM "shipping_method" WHERE "code" = 'gls-elore-utalas')`,
];

export const GLS_PREPAID_METHOD_NAME_DOWN_STATEMENTS: readonly string[] = [
  `UPDATE "shipping_method_translation"
   SET "name" = 'GLS házhozszállítás előre utalással',
       "updatedAt" = now()
   WHERE "name" = 'GLS házhozszállítás'
     AND "baseId" IN (SELECT "id" FROM "shipping_method" WHERE "code" = 'gls-elore-utalas')`,
];

export class GlsPrepaidMethodName1796300000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<any> {
    for (const statement of GLS_PREPAID_METHOD_NAME_UP_STATEMENTS) {
      await queryRunner.query(statement);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<any> {
    for (const statement of GLS_PREPAID_METHOD_NAME_DOWN_STATEMENTS) {
      await queryRunner.query(statement);
    }
  }
}
