import { MigrationInterface, QueryRunner } from "typeorm";

export class AddMetaOrderFields1797414254101 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(
      `ALTER TABLE "order" ADD "customFieldsMetafbp" character varying(256)`,
      undefined
    );
    await queryRunner.query(
      `ALTER TABLE "order" ADD "customFieldsMetafbc" character varying(512)`,
      undefined
    );
    await queryRunner.query(
      `ALTER TABLE "order" ADD "customFieldsMetauseragent" character varying(1024)`,
      undefined
    );
  }

  public async down(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(
      `ALTER TABLE "order" DROP COLUMN "customFieldsMetauseragent"`,
      undefined
    );
    await queryRunner.query(`ALTER TABLE "order" DROP COLUMN "customFieldsMetafbc"`, undefined);
    await queryRunner.query(`ALTER TABLE "order" DROP COLUMN "customFieldsMetafbp"`, undefined);
  }
}
