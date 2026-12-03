import { MigrationInterface, QueryRunner } from "typeorm";

/** The settled refund a stornó/helyesbítő corrects — one correction per refund. */
export class IssuedDocumentRefund1796123456789 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(`ALTER TABLE "issued_document" ADD "refundId" INTEGER`, undefined);
    await queryRunner.query(
      `CREATE INDEX "IDX_issued_document_refund" ON "issued_document" ("refundId") `,
      undefined
    );
  }

  public async down(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(`DROP INDEX "IDX_issued_document_refund"`, undefined);
    await queryRunner.query(`ALTER TABLE "issued_document" DROP COLUMN "refundId"`, undefined);
  }
}
