import { MigrationInterface, QueryRunner } from "typeorm";

export class DijbekeroWithdrawn1796293019966 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(`ALTER TABLE "issued_document" ADD "withdrawnAt" TIMESTAMP`, undefined);
  }

  public async down(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(`ALTER TABLE "issued_document" DROP COLUMN "withdrawnAt"`, undefined);
  }
}
