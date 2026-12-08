import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Promotion audit rows record the promotion's kind (set, coupon, other):
 * until now only set promotions were logged, under `promotion`, so every
 * existing row is a set promotion's.
 */
export class AuditPromotionKinds1796900000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(
      `UPDATE "audit_log_entry" SET "entityType" = 'set-promotion' WHERE "entityType" = 'promotion'`,
      undefined
    );
  }

  public async down(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(
      `DELETE FROM "audit_log_entry" WHERE "entityType" IN ('coupon-promotion', 'other-promotion')`,
      undefined
    );
    await queryRunner.query(
      `UPDATE "audit_log_entry" SET "entityType" = 'promotion' WHERE "entityType" = 'set-promotion'`,
      undefined
    );
  }
}
