import { MigrationInterface, QueryRunner } from "typeorm";

export class AddMaintainerEmail1797000000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "global_settings" ADD "customFieldsMaintaineremail" character varying(255)`,
      undefined
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "global_settings" DROP COLUMN "customFieldsMaintaineremail"`,
      undefined
    );
  }
}
