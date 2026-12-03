import { MigrationInterface, QueryRunner } from "typeorm";

/** The receiver/sweep's one-owner-notification-per-document marker. */
export class IssuedDocumentOwnerFlag1795969049692 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(
      `ALTER TABLE "issued_document" ADD "ownerFlaggedAt" TIMESTAMP`,
      undefined
    );
  }

  public async down(queryRunner: QueryRunner): Promise<any> {
    await queryRunner.query(
      `ALTER TABLE "issued_document" DROP COLUMN "ownerFlaggedAt"`,
      undefined
    );
  }
}
