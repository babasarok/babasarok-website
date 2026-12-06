import { DeepPartial, VendureEntity, type ID } from "@vendure/core";
import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import { Order } from "@vendure/core";
import type { BarionStatus } from "./barion-payment-items";

/**
 * One Barion gateway payment for an order: the `paymentId` is Barion's GUID
 * (also the recorded Vendure Payment's transactionId). `status` is our own
 * verdict (barionStatusDecision), not Barion's raw state. `amount`/`currency`
 * are what the gateway was asked to charge, in the order's stored minor units.
 * `sessionId` is the shop session that created the intent — the status poll
 * answers only to it (or to the order's own registered buyer).
 */
@Entity()
export class BarionPayment extends VendureEntity {
  // eslint-disable-next-line @typescript-eslint/no-useless-constructor -- VendureEntity's constructor is protected; redeclaring it public is required for the plugin's `entities` array (Type<any>), and it forwards DeepPartial input to the base
  constructor(input?: DeepPartial<BarionPayment>) {
    super(input);
  }

  @Index({ unique: true })
  @Column({ type: "varchar" })
  paymentId!: string;

  @Index()
  @Column({ type: "integer" })
  orderId!: ID;

  @ManyToOne(() => Order, { nullable: false })
  @JoinColumn({ name: "orderId" })
  order!: Order;

  @Column({ type: "varchar" })
  orderCode!: string;

  @Column({ type: "varchar" })
  sessionId!: string;

  @Column({ type: "varchar" })
  status!: BarionStatus;

  @Column({ type: "varchar" })
  role!: string;

  @Column({ type: "integer" })
  amount!: number;

  @Column({ type: "integer", default: 0 })
  refundedMinorUnits = 0;

  @Column({ type: "varchar" })
  currencyCode!: string;

  /**
   * The site origin the buyer started the payment from — RedirectUrl echoes
   * it (cookies are per-domain; a cross-domain return must land her back on
   * the domain her session lives on). Null when the intent came from a
   * non-HTTP context.
   */
  @Column({ type: "varchar", nullable: true })
  redirectOrigin!: string | null;
}
