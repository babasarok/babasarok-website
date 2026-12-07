import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from "@nestjs/common";
import { GqlExecutionContext } from "@nestjs/graphql";
import { ChannelService, internal_getRequestContext, UserInputError } from "@vendure/core";
import type {
  MutationAssignProductVariantsToChannelArgs,
  MutationAssignProductsToChannelArgs,
} from "@vendure/common/lib/generated-types";
import type { Observable } from "rxjs";
import { isRestContext } from "../../shared/rest-guard";
import { DEFAULT_CHANNEL_CODE } from "@vendure/common/lib/shared-constants";
import { DuplicateEntityArgsSchema } from "../storefront/default-channel";

const GUARDED_MUTATIONS = new Set([
  "assignProductsToChannel",
  "assignProductVariantsToChannel",
  "createProduct",
  "createProductDefinition",
  "createProductVariants",
  "duplicateEntity",
]);

type ChannelAssignmentArgs =
  MutationAssignProductsToChannelArgs | MutationAssignProductVariantsToChannelArgs;

export const PRODUCT_ASSIGNMENT_REFUSAL =
  "A csatornához rendelés a forintárat változatlan számmal másolná át az áruház eladási áraként. " +
  "Ne ezt a műveletet használd: a terméket a termék oldalán, az „Áruházak” kártyán add hozzá az áruházhoz, az áruház áraival.";

export const PRODUCT_CREATION_REFUSAL =
  "Terméket és változatot az alapértelmezett csatornában hozz létre: onnan a termék oldalán, " +
  "az „Áruházak” kártyán kerül az áruházakba, az áruház áraival. " +
  "Válts a dashboardban az alapértelmezett csatornára.";

/** Products are created in the default channel and reach any other channel
 * only through the storefront card (ADR 0025). */
export function storefrontChannelRefusal(
  mutation: string,
  channelIsDefault: boolean
): string | undefined {
  if (channelIsDefault) {
    return undefined;
  }

  if (mutation === "assignProductsToChannel" || mutation === "assignProductVariantsToChannel") {
    return PRODUCT_ASSIGNMENT_REFUSAL;
  }

  if (
    mutation === "createProduct" ||
    mutation === "createProductDefinition" ||
    mutation === "createProductVariants" ||
    mutation === "duplicateEntity"
  ) {
    return PRODUCT_CREATION_REFUSAL;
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
    let channelCode: string;

    if (
      info.fieldName === "duplicateEntity" &&
      DuplicateEntityArgsSchema.parse(gqlContext.getArgs()).input.entityName !== "Product"
    ) {
      return next.handle();
    }

    if (
      info.fieldName === "assignProductsToChannel" ||
      info.fieldName === "assignProductVariantsToChannel"
    ) {
      const { input } = gqlContext.getArgs<ChannelAssignmentArgs>();
      const targetChannel = await this.channelService.findOne(ctx, input.channelId);

      if (targetChannel === undefined) {
        return next.handle();
      }

      channelCode = targetChannel.code;
    } else {
      channelCode = ctx.channel.code;
    }

    const refusal = storefrontChannelRefusal(info.fieldName, channelCode === DEFAULT_CHANNEL_CODE);

    if (refusal !== undefined) {
      throw new UserInputError(refusal);
    }

    return next.handle();
  }
}
