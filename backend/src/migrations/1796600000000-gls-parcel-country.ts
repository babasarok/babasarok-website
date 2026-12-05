import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The MyGLS account a parcel was created under (ADR 0020's multi-account
 * amendment): the country domain whose API holds the parcel, so delete and
 * polling route to that account's client. Every parcel until now is
 * Hungarian — the only account the plugin had.
 */
export class GlsParcelCountry1796600000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(
      `ALTER TABLE "gls_parcel" ADD "country" varchar NOT NULL DEFAULT 'HU'`,
      undefined
    );
  }

  public async down(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(`ALTER TABLE "gls_parcel" DROP COLUMN "country"`, undefined);
  }
}
