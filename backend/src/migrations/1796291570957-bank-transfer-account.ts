import { MigrationInterface, QueryRunner } from "typeorm";

export class BankTransferAccount1796291570957 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(
      `ALTER TABLE "channel" ADD "customFieldsTransferbeneficiary" character varying(255)`,
      undefined
    );
    await queryRunner.query(
      `ALTER TABLE "channel" ADD "customFieldsTransferaccountnumber" character varying(255)`,
      undefined
    );
    await queryRunner.query(
      `ALTER TABLE "channel" ADD "customFieldsTransferiban" character varying(255)`,
      undefined
    );
    await queryRunner.query(
      `ALTER TABLE "channel" ADD "customFieldsTransferswift" character varying(255)`,
      undefined
    );
  }

  public async down(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(
      `ALTER TABLE "channel" DROP COLUMN "customFieldsTransferswift"`,
      undefined
    );
    await queryRunner.query(
      `ALTER TABLE "channel" DROP COLUMN "customFieldsTransferiban"`,
      undefined
    );
    await queryRunner.query(
      `ALTER TABLE "channel" DROP COLUMN "customFieldsTransferaccountnumber"`,
      undefined
    );
    await queryRunner.query(
      `ALTER TABLE "channel" DROP COLUMN "customFieldsTransferbeneficiary"`,
      undefined
    );
  }
}
