import { MigrationInterface, QueryRunner } from "typeorm";

export class DropOrderFulfillmentStartedAt1797100000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "order" DROP COLUMN "customFieldsFulfillmentstartedat"`,
      undefined
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "order" ADD "customFieldsFulfillmentstartedat" TIMESTAMP(6)`,
      undefined
    );
  }
}
