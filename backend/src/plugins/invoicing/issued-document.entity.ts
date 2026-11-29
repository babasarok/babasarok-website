import { DeepPartial, VendureEntity } from "@vendure/core";
import { Column, Entity, Index } from "typeorm";
import type { InvoiceKind } from "./invoice-xml";

/**
 * One document issued through the Számla Agent for an order. Multiple
 * documents ride one order (díjbekérő + számla, előlegszámla + végszámla);
 * the document number is the correlation handle for stornó, helyesbítő and
 * the Agent's own queries.
 */
@Entity()
export class IssuedDocument extends VendureEntity {
  // eslint-disable-next-line @typescript-eslint/no-useless-constructor -- VendureEntity's constructor is protected; redeclaring it public is required for the plugin's `entities` array (Type<any>), and it forwards DeepPartial input to the base
  constructor(input?: DeepPartial<IssuedDocument>) {
    super(input);
  }

  @Index("IDX_issued_document_order_code")
  @Column()
  orderCode!: string;

  @Column({ type: "varchar" })
  kind!: InvoiceKind;

  @Index("IDX_issued_document_number", { unique: true })
  @Column({ type: "varchar" })
  documentNumber!: string;

  @Column({ type: "varchar" })
  fizmod!: string;

  @Column({ type: "bigint" })
  amount!: number;

  @Column()
  issuedAt!: Date;

  /**
   * The receiver/sweep flagged this document to the owner once (the COD
   * remainder's confirmation, an unpaid deadline, a partial transfer); later
   * notifications of the same kind stay quiet.
   */
  @Column({ type: "timestamp", nullable: true })
  ownerFlaggedAt!: Date | null;
}
