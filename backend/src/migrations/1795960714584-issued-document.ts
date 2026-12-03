import { MigrationInterface, QueryRunner } from "typeorm";

/** Documents issued through the Számla Agent, one row per issued document. */
export class IssuedDocument1795960714584 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(
      `CREATE TABLE "issued_document" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "id" SERIAL NOT NULL, "orderCode" character varying NOT NULL, "kind" character varying NOT NULL, "documentNumber" character varying NOT NULL, "fizmod" character varying NOT NULL, "amount" BIGINT NOT NULL, "issuedAt" TIMESTAMP NOT NULL, CONSTRAINT "PK_issued_document" PRIMARY KEY ("id"))`,
      undefined
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_issued_document_order_code" ON "issued_document" ("orderCode") `,
      undefined
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_issued_document_number" ON "issued_document" ("documentNumber") `,
      undefined
    );
  }

  public async down(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(`DROP TABLE "issued_document"`, undefined);
  }
}
