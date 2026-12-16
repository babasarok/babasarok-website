import { MigrationInterface, QueryRunner } from "typeorm";

export class OrderAccessToken1797172782373 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(
      `ALTER TABLE "order" ADD "customFieldsAccesstoken" character varying(255)`,
      undefined
    );
  }

  public async down(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(`ALTER TABLE "order" DROP COLUMN "customFieldsAccesstoken"`, undefined);
  }
}
