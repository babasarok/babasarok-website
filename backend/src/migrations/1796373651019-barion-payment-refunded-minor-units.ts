import { MigrationInterface, QueryRunner } from "typeorm";

export class BarionPaymentRefundedMinorUnits1796373651019 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "barion_payment" ADD "refundedMinorUnits" integer NOT NULL DEFAULT 0`
    );
    await queryRunner.query(
      `UPDATE "barion_payment" AS barionPayment
       SET "refundedMinorUnits" = (
         SELECT COALESCE(SUM(refund."total"), 0)
         FROM "refund" AS refund
         JOIN "payment" AS payment ON payment."id" = refund."paymentId"
         WHERE payment."transactionId" = barionPayment."paymentId"
           AND payment."method" = 'barion'
           AND refund."state" = 'Settled'
       )`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "barion_payment" DROP COLUMN "refundedMinorUnits"`);
  }
}
