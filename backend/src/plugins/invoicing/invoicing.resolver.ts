import { Args, Query, Resolver } from "@nestjs/graphql";
import {
  Allow,
  Ctx,
  Permission,
  TransactionalConnection,
  type RequestContext,
} from "@vendure/core";
import gql from "graphql-tag";
import { IssuedDocument } from "./issued-document.entity";

export const invoicingAdminSchema = gql`
  type OrderIssuedDocument {
    id: ID!
    kind: String!
    documentNumber: String!
    fizmod: String!
    amount: Money!
    issuedAt: DateTime!
    withdrawnAt: DateTime
    refundId: Int
  }

  extend type Query {
    orderIssuedDocuments(orderCode: String!): [OrderIssuedDocument!]!
  }
`;

export interface OrderIssuedDocumentView {
  id: string;
  kind: string;
  documentNumber: string;
  fizmod: string;
  amount: number;
  issuedAt: Date;
  withdrawnAt: Date | null;
  refundId: number | null;
}

@Resolver()
export class InvoicingResolver {
  constructor(private readonly connection: TransactionalConnection) {}

  @Query()
  @Allow(Permission.ReadOrder)
  async orderIssuedDocuments(
    @Ctx() ctx: RequestContext,
    @Args("orderCode") orderCode: string
  ): Promise<OrderIssuedDocumentView[]> {
    const rows = await this.connection.getRepository(ctx, IssuedDocument).find({
      where: { orderCode },
      order: { issuedAt: "ASC", id: "ASC" },
    });

    return rows.map((row) => ({
      id: String(row.id),
      kind: row.kind,
      documentNumber: row.documentNumber,
      fizmod: row.fizmod,
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-conversion -- TypeORM bigint columns read back as strings from pg
      amount: Number(row.amount),
      issuedAt: row.issuedAt,
      withdrawnAt: row.withdrawnAt,
      refundId: row.refundId,
    }));
  }
}
