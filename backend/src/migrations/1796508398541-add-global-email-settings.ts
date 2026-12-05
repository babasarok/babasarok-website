import { MigrationInterface, QueryRunner } from "typeorm";

export class AddGlobalEmailSettings1796508398541 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(
      `ALTER TABLE "order" ADD "customFieldsOrigindomain" character varying(255)`,
      undefined
    );
    await queryRunner.query(
      `ALTER TABLE "global_settings" ADD "customFieldsOrderemailfroms" text`,
      undefined
    );
    await queryRunner.query(
      `ALTER TABLE "global_settings" ADD "customFieldsShopowneremail" character varying(255)`,
      undefined
    );
    await queryRunner.query(
      `UPDATE "global_settings" SET
        "customFieldsOrderemailfroms" = (
          SELECT JSON_BUILD_ARRAY(c."customFieldsOrderemailfrom")::text FROM "channel" c
          WHERE c."customFieldsOrderemailfrom" IS NOT NULL ORDER BY c."id" LIMIT 1
        ),
        "customFieldsShopowneremail" = (
          SELECT c."customFieldsShopowneremail" FROM "channel" c
          WHERE c."customFieldsShopowneremail" IS NOT NULL ORDER BY c."id" LIMIT 1
        )`,
      undefined
    );
    await queryRunner.query(
      `ALTER TABLE "channel" DROP COLUMN "customFieldsShopowneremail"`,
      undefined
    );
    await queryRunner.query(
      `ALTER TABLE "channel" DROP COLUMN "customFieldsOrderemailfrom"`,
      undefined
    );
  }

  public async down(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(
      `ALTER TABLE "channel" ADD "customFieldsOrderemailfrom" character varying(255)`,
      undefined
    );
    await queryRunner.query(
      `ALTER TABLE "channel" ADD "customFieldsShopowneremail" character varying(255)`,
      undefined
    );
    await queryRunner.query(
      `ALTER TABLE "global_settings" DROP COLUMN "customFieldsShopowneremail"`,
      undefined
    );
    await queryRunner.query(
      `ALTER TABLE "global_settings" DROP COLUMN "customFieldsOrderemailfroms"`,
      undefined
    );
    await queryRunner.query(
      `ALTER TABLE "order" DROP COLUMN "customFieldsOrigindomain"`,
      undefined
    );
  }
}
