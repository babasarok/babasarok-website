import { DeepPartial, VendureEntity, type ID } from "@vendure/core";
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

  @Index()
  @Column()
  orderCode!: string;

  @Column({ type: "varchar" })
  kind!: InvoiceKind;

  @Index({ unique: true })
  @Column({ type: "varchar" })
  documentNumber!: string;

  @Column({ type: "varchar" })
  fizmod!: string;

  @Column({ type: "bigint" })
  amount!: number;

  @Column()
  issuedAt!: Date;
}
