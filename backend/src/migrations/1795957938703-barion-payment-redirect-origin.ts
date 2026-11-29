import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The buyer's site origin, stored on the intent row at intent time —
 * RedirectUrl echoes it so a cross-domain return lands the buyer back on
 * the domain her session lives on (ADR 0021's multi-domain rule).
 */
export class BarionPaymentRedirectOrigin1795957938703 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(
      `ALTER TABLE "barion_payment" ADD "redirectOrigin" character varying`,
      undefined
    );
  }

  public async down(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(`ALTER TABLE "barion_payment" DROP COLUMN "redirectOrigin"`, undefined);
  }
}
