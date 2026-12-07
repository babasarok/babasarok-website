import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from "@nestjs/common";
import { GqlExecutionContext } from "@nestjs/graphql";
import { ChannelService, internal_getRequestContext, UserInputError } from "@vendure/core";
import type {
  MutationAssignPromotionsToChannelArgs,
  MutationAssignShippingMethodsToChannelArgs,
} from "@vendure/common/lib/generated-types";
import type { Observable } from "rxjs";
import { isRestContext } from "../../shared/rest-guard";
import { crossCurrencyAssignmentRefusal, type AmountScopedEntity } from "./storefront-scope";

const GUARDED_MUTATIONS = {
  assignPromotionsToChannel: "promotion",
  assignShippingMethodsToChannel: "shipping-method",
} as const satisfies Record<string, AmountScopedEntity>;

function isGuardedMutation(fieldName: string): fieldName is keyof typeof GUARDED_MUTATIONS {
  return Object.hasOwn(GUARDED_MUTATIONS, fieldName);
}

type AssignmentArgs =
  MutationAssignPromotionsToChannelArgs | MutationAssignShippingMethodsToChannelArgs;

@Injectable()
export class StorefrontScopeInterceptor implements NestInterceptor {
  constructor(private channelService: ChannelService) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    if (isRestContext(context)) {
      return next.handle();
    }

    const gqlContext = GqlExecutionContext.create(context);
    const info = gqlContext.getInfo<
      { fieldName: string; parentType: { name: string } } | undefined
    >();

    if (info?.parentType.name !== "Mutation" || !isGuardedMutation(info.fieldName)) {
      return next.handle();
    }

    const req = gqlContext.getContext<{
      req: Parameters<typeof internal_getRequestContext>[0];
    }>().req;
    const ctx = internal_getRequestContext(req);
    const { input } = gqlContext.getArgs<AssignmentArgs>();
    const targetChannel = await this.channelService.findOne(ctx, input.channelId);

    if (targetChannel === undefined) {
      return next.handle();
    }

    const refusal = crossCurrencyAssignmentRefusal(
      GUARDED_MUTATIONS[info.fieldName],
      ctx.channel.defaultCurrencyCode,
      targetChannel.defaultCurrencyCode
    );

    if (refusal !== undefined) {
      throw new UserInputError(refusal);
    }

    return next.handle();
  }
}
