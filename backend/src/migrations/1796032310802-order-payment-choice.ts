import { MigrationInterface, QueryRunner } from "typeorm";

export class OrderPaymentChoice1796032310802 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(
      `ALTER TABLE "order" ADD "customFieldsPaymentchoice" character varying(255)`,
      undefined
    );
  }

  public async down(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(
      `ALTER TABLE "order" DROP COLUMN "customFieldsPaymentchoice"`,
      undefined
    );
  }
}
