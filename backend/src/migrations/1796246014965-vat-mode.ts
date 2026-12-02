import { MigrationInterface, QueryRunner } from "typeorm";

export class VatMode1796246014965 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(
      `ALTER TABLE "order" ADD "customFieldsVatmode" character varying(255)`,
      undefined
    );
    await queryRunner.query(
      `ALTER TABLE "channel" ADD "customFieldsVatmode" character varying(255) NOT NULL DEFAULT 'aam'`,
      undefined
    );
  }

  public async down(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(`ALTER TABLE "channel" DROP COLUMN "customFieldsVatmode"`, undefined);
    await queryRunner.query(`ALTER TABLE "order" DROP COLUMN "customFieldsVatmode"`, undefined);
  }
}
