import { MigrationInterface, QueryRunner } from "typeorm";

export class GlsPickupPoint1796984577513 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(
      `ALTER TABLE "shipping_method" ADD "customFieldsRequirespickuppoint" boolean DEFAULT false`,
      undefined
    );
    await queryRunner.query(`ALTER TABLE "order" ADD "customFieldsPickuppoint" jsonb`, undefined);
  }

  public async down(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(`ALTER TABLE "order" DROP COLUMN "customFieldsPickuppoint"`, undefined);
    await queryRunner.query(
      `ALTER TABLE "shipping_method" DROP COLUMN "customFieldsRequirespickuppoint"`,
      undefined
    );
  }
}
