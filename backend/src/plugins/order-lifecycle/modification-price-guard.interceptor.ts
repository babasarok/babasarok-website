import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from "@nestjs/common";
import { GqlExecutionContext } from "@nestjs/graphql";
import {
  Order,
  OrderService,
  TransactionalConnection,
  UserInputError,
  internal_getRequestContext,
} from "@vendure/core";
import type { ModifyOrderInput } from "@vendure/common/lib/generated-types";
import type { Observable } from "rxjs";
import { isRestContext } from "../../shared/rest-guard";
import { formatMoney } from "../../shared/currency";
import { GLS_HANDLER_CODE } from "../gls/gls-label-request";

/** Aborts the dry run's own transaction: nothing of the probe is kept. */
class DryRunProbeDone extends Error {}

const LIVE_GLS_LABEL_MESSAGE =
  "A rendeléshez élő GLS-címke tartozik — a módosítás előtt sztornózd a GLS-teljesítést/címkét, különben a csomag adatai (pl. az utánvét összege) eltérnének a rendeléstől.";

const SHIPPING_METHOD_SWAP_MESSAGE =
  "A módosítás miatt az eredeti szállítási mód már nem választható. Válassz új szállítási módot, vagy kapcsold ki a szállítás újraszámítását.";

interface DryRunPreview {
  totalWithTax: number;
  shippingMethodIds: string[];
}

/**
 * Refuses an order modification that would raise the order's total, at the
 * preview (`dryRun`) and at the save alike: the shop has no way to collect
 * an increase, so the owner cancels with a full refund and the buyer orders
 * again. The new total comes from Vendure's own dry run, executed in a
 * transaction of its own that is always rolled back.
 */
@Injectable()
export class ModificationPriceGuardInterceptor implements NestInterceptor {
  constructor(
    private readonly connection: TransactionalConnection,
    private readonly orderService: OrderService
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    if (isRestContext(context)) {
      return next.handle();
    }

    const gqlContext = GqlExecutionContext.create(context);
    const info = gqlContext.getInfo<
      { fieldName: string; parentType: { name: string } } | undefined
    >();

    if (info?.parentType.name !== "Mutation" || info.fieldName !== "modifyOrder") {
      return next.handle();
    }

    const req = gqlContext.getContext<{
      req: Parameters<typeof internal_getRequestContext>[0];
    }>().req;
    const ctx = internal_getRequestContext(req);
    const input = gqlContext.getArgs<{ input: ModifyOrderInput }>().input;
    const order = await this.orderService.findOne(ctx, input.orderId, [
      "fulfillments",
      "shippingLines",
    ]);

    if (order === undefined) {
      return next.handle();
    }

    if (hasLiveGlsFulfillment(order.fulfillments)) {
      throw new UserInputError(LIVE_GLS_LABEL_MESSAGE);
    }

    const preview = await this.dryRunPreview(ctx, input);

    if (
      preview !== undefined &&
      (input.shippingMethodIds?.length ?? 0) === 0 &&
      shippingMethodsChanged(order.shippingLines, preview.shippingMethodIds)
    ) {
      throw new UserInputError(SHIPPING_METHOD_SWAP_MESSAGE);
    }

    if (preview !== undefined && preview.totalWithTax > order.totalWithTax) {
      throw new UserInputError(
        raisedTotalMessage(order.totalWithTax, preview.totalWithTax, order.currencyCode)
      );
    }

    return next.handle();
  }

  private async dryRunPreview(
    ctx: Parameters<OrderService["modifyOrder"]>[0],
    input: ModifyOrderInput
  ): Promise<DryRunPreview | undefined> {
    let preview: DryRunPreview | undefined;

    try {
      await this.connection.withTransaction(ctx, async (txCtx) => {
        const result = await this.orderService.modifyOrder(txCtx, { ...input, dryRun: true });

        if (result instanceof Order) {
          preview = {
            totalWithTax: result.totalWithTax,
            shippingMethodIds: result.shippingLines.map((line) => String(line.shippingMethodId)),
          };
        }

        throw new DryRunProbeDone();
      });
    } catch (error) {
      if (!(error instanceof DryRunProbeDone)) {
        throw error;
      }
    }

    return preview;
  }
}

function shippingMethodsChanged(
  before: readonly { shippingMethodId: string | number | null }[],
  afterIds: readonly string[]
): boolean {
  const beforeIds = before.map((line) => String(line.shippingMethodId)).toSorted();
  const sortedAfter = afterIds.toSorted();

  if (beforeIds.length !== sortedAfter.length) {
    return true;
  }

  return beforeIds.some((id, index) => id !== sortedAfter[index]);
}

function hasLiveGlsFulfillment(
  fulfillments: readonly { handlerCode: string; state: string }[]
): boolean {
  return fulfillments.some(
    (fulfillment) =>
      fulfillment.handlerCode === GLS_HANDLER_CODE &&
      fulfillment.state !== "Cancelled" &&
      fulfillment.state !== "Delivered"
  );
}

function raisedTotalMessage(before: number, after: number, currencyCode: string): string {
  return (
    `A módosítás nem emelheti a rendelés végösszegét (${formatMoney(before, currencyCode, "hu-HU")} → ${formatMoney(after, currencyCode, "hu-HU")}). ` +
    "Ilyenkor a rendelést teljes visszatérítéssel kell törölni, és a vevő újra leadhatja."
  );
}
