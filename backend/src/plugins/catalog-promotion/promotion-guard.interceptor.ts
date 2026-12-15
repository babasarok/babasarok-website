import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from "@nestjs/common";
import { GqlExecutionContext } from "@nestjs/graphql";
import {
  internal_getRequestContext,
  Promotion,
  TransactionalConnection,
  UserInputError,
} from "@vendure/core";
import type {
  ConfigurableOperationInput,
  CreatePromotionInput,
  UpdatePromotionInput,
} from "@vendure/common/lib/generated-types";
import type { Observable } from "rxjs";
import { isRestContext } from "../../shared/rest-guard";
import {
  validatePromotionSave,
  type GuardOperation,
  type PromotionGuardInput,
} from "./promotion-guard";

const GUARDED_MUTATIONS = new Set(["createPromotion", "updatePromotion"]);

type GuardedArgs = { input?: CreatePromotionInput | UpdatePromotionInput };

function normalizeOperations(
  operations: ReadonlyArray<ConfigurableOperationInput>
): GuardOperation[] {
  return operations.map((operation) => ({
    code: operation.code,
    args: operation.arguments.map((arg) => ({ name: arg.name, value: arg.value })),
  }));
}

@Injectable()
export class PromotionGuardInterceptor implements NestInterceptor {
  constructor(private connection: TransactionalConnection) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    if (isRestContext(context)) {
      return next.handle();
    }

    const gqlContext = GqlExecutionContext.create(context);
    const info = gqlContext.getInfo<
      { fieldName: string; parentType: { name: string } } | undefined
    >();

    if (info?.parentType.name !== "Mutation" || !GUARDED_MUTATIONS.has(info.fieldName)) {
      return next.handle();
    }

    const input = gqlContext.getArgs<GuardedArgs>().input;

    if (input === undefined) {
      return next.handle();
    }

    const req = gqlContext.getContext<{
      req: Parameters<typeof internal_getRequestContext>[0];
    }>().req;
    const ctx = internal_getRequestContext(req);

    const effective = await this.effectiveInput(ctx, info.fieldName, input);

    if (effective !== null) {
      const violation = validatePromotionSave(effective);

      if (violation !== null) {
        throw new UserInputError(violation);
      }
    }

    return next.handle();
  }

  private async effectiveInput(
    ctx: ReturnType<typeof internal_getRequestContext>,
    fieldName: string,
    input: CreatePromotionInput | UpdatePromotionInput
  ): Promise<PromotionGuardInput | null> {
    if (fieldName === "createPromotion") {
      if ("id" in input) {
        return null;
      }

      return {
        enabled: input.enabled,
        couponCode: input.couponCode ?? null,
        perCustomerUsageLimit: input.perCustomerUsageLimit ?? null,
        conditions: normalizeOperations(input.conditions),
        actions: normalizeOperations(input.actions),
      };
    }

    if (!("id" in input)) {
      return null;
    }

    const existing = await this.connection.getRepository(ctx, Promotion).findOne({
      where: { id: input.id },
    });

    if (existing === null) {
      return null;
    }

    return {
      enabled: input.enabled ?? existing.enabled,
      couponCode: input.couponCode === undefined ? existing.couponCode : input.couponCode,
      perCustomerUsageLimit:
        input.perCustomerUsageLimit === undefined
          ? existing.perCustomerUsageLimit
          : input.perCustomerUsageLimit,
      conditions:
        input.conditions === undefined
          ? existing.conditions
          : normalizeOperations(input.conditions),
      actions: input.actions === undefined ? existing.actions : normalizeOperations(input.actions),
    };
  }
}
