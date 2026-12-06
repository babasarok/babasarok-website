import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The GLS sender moves from the channel settings to the global settings
 * (ADR 0020's single-account amendment): the shop ships every channel's
 * parcels from one pickup address, so the per-channel field is dropped and
 * any value already entered is copied into the global one (the email
 * settings' move, 1796508398541, set the pattern).
 */
export class GlsSenderGlobal1796700000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(
      `ALTER TABLE "global_settings" ADD "customFieldsGlssender" jsonb`,
      undefined
    );
    await queryRunner.query(
      `UPDATE "global_settings" SET "customFieldsGlssender" = (
         SELECT c."customFieldsGlssender" FROM "channel" c
         WHERE c."customFieldsGlssender" IS NOT NULL ORDER BY c."id" LIMIT 1
       )`,
      undefined
    );
    await queryRunner.query(`ALTER TABLE "channel" DROP COLUMN "customFieldsGlssender"`);
  }

  public async down(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(`ALTER TABLE "channel" ADD "customFieldsGlssender" jsonb`, undefined);
    await queryRunner.query(
      `UPDATE "channel" SET "customFieldsGlssender" = (
         SELECT g."customFieldsGlssender" FROM "global_settings" g
         WHERE g."customFieldsGlssender" IS NOT NULL ORDER BY g."id" LIMIT 1
       )`,
      undefined
    );
    await queryRunner.query(`ALTER TABLE "global_settings" DROP COLUMN "customFieldsGlssender"`);
  }
}
