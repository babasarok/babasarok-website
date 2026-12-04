import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from "@nestjs/common";
import { GqlExecutionContext } from "@nestjs/graphql";
import { ChannelService, internal_getRequestContext, UserInputError } from "@vendure/core";
import type {
  MutationAssignProductVariantsToChannelArgs,
  MutationAssignProductsToChannelArgs,
} from "@vendure/common/lib/generated-types";
import type { Observable } from "rxjs";
import { isRestContext } from "../../shared/rest-guard";

const GUARDED_MUTATIONS = new Set([
  "assignProductsToChannel",
  "assignProductVariantsToChannel",
  "createProduct",
  "createProductVariants",
]);

type ChannelAssignmentArgs =
  MutationAssignProductsToChannelArgs | MutationAssignProductVariantsToChannelArgs;

export function storefrontChannelRefusal(
  mutation: string,
  channelIsDefault: boolean
): string | undefined {
  if (channelIsDefault) {
    return undefined;
  }

  if (mutation === "assignProductsToChannel" || mutation === "assignProductVariantsToChannel") {
    return (
      "A csatornához rendelés a forintárat változatlan számmal másolná át az áruház eladási áraként. " +
      "Ne ezt a műveletet használd: az árat a termék oldalán, az áruház árainak megadásával add meg."
    );
  }

  if (mutation === "createProduct" || mutation === "createProductVariants") {
    return (
      "Terméket és variánst csak az alapértelmezett csatornában hozz létre. " +
      "Más csatornában a Vendure a megadott ár számát az alapértelmezett csatorna áraként is rögzíti. " +
      "Válts az alapértelmezett csatornára a dashboardban."
    );
  }

  return undefined;
}

@Injectable()
export class StorefrontChannelGuardInterceptor implements NestInterceptor {
  constructor(private channelService: ChannelService) {}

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

    const req = gqlContext.getContext<{
      req: Parameters<typeof internal_getRequestContext>[0];
    }>().req;
    const ctx = internal_getRequestContext(req);
    const defaultChannel = await this.channelService.getDefaultChannel(ctx);
    let channelIsDefault: boolean;

    if (
      info.fieldName === "assignProductsToChannel" ||
      info.fieldName === "assignProductVariantsToChannel"
    ) {
      const { input } = gqlContext.getArgs<ChannelAssignmentArgs>();
      const targetChannel = await this.channelService.findOne(ctx, input.channelId);

      if (targetChannel === undefined) {
        return next.handle();
      }

      channelIsDefault = String(targetChannel.id) === String(defaultChannel.id);
    } else {
      channelIsDefault = String(ctx.channel.id) === String(defaultChannel.id);
    }

    const refusal = storefrontChannelRefusal(info.fieldName, channelIsDefault);

    if (refusal !== undefined) {
      throw new UserInputError(refusal);
    }

    return next.handle();
  }
}
