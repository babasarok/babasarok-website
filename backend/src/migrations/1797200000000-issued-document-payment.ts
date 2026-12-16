import { MigrationInterface, QueryRunner } from "typeorm";

/** The settled payment a positive helyesbítő documents — one correction per settled payment. */
export class IssuedDocumentPayment1797200000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(`ALTER TABLE "issued_document" ADD "paymentId" INTEGER`, undefined);
    await queryRunner.query(
      `CREATE INDEX "IDX_issued_document_payment" ON "issued_document" ("paymentId") `,
      undefined
    );
  }

  public async down(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(`DROP INDEX "IDX_issued_document_payment"`, undefined);
    await queryRunner.query(`ALTER TABLE "issued_document" DROP COLUMN "paymentId"`, undefined);
  }
}
