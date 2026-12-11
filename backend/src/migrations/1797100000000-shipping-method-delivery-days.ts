import { MigrationInterface, QueryRunner } from "typeorm";

export class ShippingMethodDeliveryDays1797100000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(
      `ALTER TABLE "shipping_method" ADD "customFieldsEstimateddeliverydaysmin" integer`,
      undefined
    );

    await queryRunner.query(
      `ALTER TABLE "shipping_method" ADD "customFieldsEstimateddeliverydaysmax" integer`,
      undefined
    );

    await queryRunner.query(
      `UPDATE "shipping_method" SET "customFieldsEstimateddeliverydaysmin" = 1, "customFieldsEstimateddeliverydaysmax" = 2 WHERE "code" IN ('gls-elore-utalas', 'gls-utanvet', 'gls-csomagpont', 'gls-sk-home') AND "deletedAt" IS NULL`,
      undefined
    );

    await queryRunner.query(
      `UPDATE "shipping_method" SET "customFieldsEstimateddeliverydaysmin" = 3, "customFieldsEstimateddeliverydaysmax" = 7 WHERE "code" = 'posta' AND "deletedAt" IS NULL`,
      undefined
    );
  }

  public async down(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(
      `ALTER TABLE "shipping_method" DROP COLUMN "customFieldsEstimateddeliverydaysmax"`,
      undefined
    );

    await queryRunner.query(
      `ALTER TABLE "shipping_method" DROP COLUMN "customFieldsEstimateddeliverydaysmin"`,
      undefined
    );
  }
}
