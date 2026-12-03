import { MigrationInterface, QueryRunner } from "typeorm";

export class OrderPlacementSession1796201890988 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(
      `ALTER TABLE "order" ADD "customFieldsPlacementsessionid" character varying(255)`,
      undefined
    );
  }

  public async down(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(
      `ALTER TABLE "order" DROP COLUMN "customFieldsPlacementsessionid"`,
      undefined
    );
  }
}
