import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from "@nestjs/common";
import { GqlExecutionContext } from "@nestjs/graphql";
import { internal_getRequestContext, UserInputError } from "@vendure/core";
import type { Observable } from "rxjs";
import { isRestContext } from "../../shared/rest-guard";
import { defaultChannelRefusal } from "./default-channel";
import { storefrontForRequestContext } from "./storefront-context";

const ROOT_OPERATIONS = new Set(["Query", "Mutation"]);

@Injectable()
export class DefaultChannelGuardInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (isRestContext(context)) {
      return next.handle();
    }

    const gqlContext = GqlExecutionContext.create(context);
    const info = gqlContext.getInfo<
      { fieldName: string; parentType: { name: string } } | undefined
    >();

    if (info === undefined || !ROOT_OPERATIONS.has(info.parentType.name)) {
      return next.handle();
    }

    const req = gqlContext.getContext<{
      req: Parameters<typeof internal_getRequestContext>[0];
    }>().req;
    const ctx = internal_getRequestContext(req);
    const refusal = defaultChannelRefusal({
      apiType: ctx.apiType,
      operation: info.parentType.name,
      fieldName: info.fieldName,
      storefront: storefrontForRequestContext(ctx),
    });

    if (refusal !== undefined) {
      throw new UserInputError(refusal);
    }

    return next.handle();
  }
}
