import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from "@nestjs/common";
import { GqlExecutionContext } from "@nestjs/graphql";
import {
  EventBus,
  internal_getRequestContext,
  Logger,
  Promotion,
  TransactionalConnection,
  type RequestContext,
} from "@vendure/core";
import type {
  CreatePromotionInput,
  UpdatePromotionInput,
} from "@vendure/common/lib/generated-types";
import { switchMap, tap, type Observable } from "rxjs";
import { z } from "zod";
import { isRestContext } from "../../shared/rest-guard";
import { PRODUCT_SET_ACTION_CODE, PRODUCT_SET_CONDITION_CODE } from "../product-set/set-basket";
import { AuditEntryEvent, auditActor } from "./audit.event";
import {
  promotionAuditType,
  promotionDetails,
  promotionSnapshot,
  promotionSummary,
  type PromotionSnapshot,
} from "./promotion-details";

const AUDITED_MUTATIONS = new Set(["createPromotion", "updatePromotion"]);

const SavedPromotionSchema = z.object({ id: z.union([z.number(), z.string()]) });

function isSetPromotionInput(input: CreatePromotionInput | UpdatePromotionInput): boolean {
  return (
    (input.conditions ?? []).some((condition) => condition.code === PRODUCT_SET_CONDITION_CODE) ||
    (input.actions ?? []).some((action) => action.code === PRODUCT_SET_ACTION_CODE)
  );
}

/**
 * The audit publisher for coupon and other promotions saved through the stock
 * mutations (Vendure publishes no PromotionEvent). Set promotions are logged
 * by the product-set plugin's guard, which also validates them.
 */
@Injectable()
export class PromotionAuditInterceptor implements NestInterceptor {
  constructor(
    private connection: TransactionalConnection,
    private eventBus: EventBus
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    if (isRestContext(context)) {
      return next.handle();
    }

    const gqlContext = GqlExecutionContext.create(context);
    const info = gqlContext.getInfo<
      { fieldName: string; parentType: { name: string } } | undefined
    >();

    if (info?.parentType.name !== "Mutation" || !AUDITED_MUTATIONS.has(info.fieldName)) {
      return next.handle();
    }

    const input = gqlContext.getArgs<{
      input?: CreatePromotionInput | UpdatePromotionInput;
    }>().input;

    if (input === undefined || isSetPromotionInput(input)) {
      return next.handle();
    }

    const req = gqlContext.getContext<{
      req: Parameters<typeof internal_getRequestContext>[0];
    }>().req;
    const ctx = internal_getRequestContext(req);
    const action = info.fieldName === "createPromotion" ? "created" : "updated";
    const before = "id" in input ? await this.snapshot(ctx, Number(input.id)) : null;
    const handle = next.handle();

    return handle.pipe(
      switchMap((result: unknown) => Promise.resolve(result)),
      tap((result: unknown) => {
        const saved = SavedPromotionSchema.safeParse(result);

        if (!saved.success) {
          return;
        }

        void this.publish(ctx, action, Number(saved.data.id), before);
      })
    );
  }

  /** Read on the request's transaction connection, so the after read sees
   * the save this response is about to report. */
  private async snapshot(ctx: RequestContext, id: number): Promise<PromotionSnapshot | null> {
    const promotion = await this.connection.getRepository(ctx, Promotion).findOne({
      where: { id },
      relations: { translations: true },
    });

    if (promotion === null) {
      return null;
    }

    return promotionSnapshot(promotion);
  }

  private async publish(
    ctx: RequestContext,
    action: "created" | "updated",
    id: number,
    before: PromotionSnapshot | null
  ): Promise<void> {
    try {
      const after = await this.snapshot(ctx, id);

      if (after === null) {
        return;
      }

      await this.eventBus.publish(
        new AuditEntryEvent(ctx, {
          entityType: promotionAuditType(after),
          entityKey: String(id),
          action,
          summary: promotionSummary(after),
          details: before === null ? null : promotionDetails(before, after),
          source: "admin",
          actor: auditActor(ctx),
        })
      );
    } catch (error: unknown) {
      Logger.error(
        `A promóció változásnapló-bejegyzésének előállítása sikertelen (${id}): ` +
          (error instanceof Error ? error.message : String(error))
      );
    }
  }
}
