import { MigrationInterface, QueryRunner } from "typeorm";

export class GlsParcelArrivalNotified1796995491536 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(
      `ALTER TABLE "gls_parcel" ADD "arrivalNotifiedAt" TIMESTAMP`,
      undefined
    );
  }

  public async down(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(`ALTER TABLE "gls_parcel" DROP COLUMN "arrivalNotifiedAt"`, undefined);
  }
}
