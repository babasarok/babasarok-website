import { Injectable, OnApplicationBootstrap } from "@nestjs/common";
import {
  Channel,
  ChannelService,
  ConfigService,
  EventBus,
  idsAreEqual,
  Logger,
  Product,
  ProductOptionGroupService,
  ProductVariant,
  ProductVariantEvent,
  ProductVariantService,
  ProductService,
  RequestContext,
  RequestContextService,
  TransactionalConnection,
  UserInputError,
} from "@vendure/core";
import { In, IsNull } from "typeorm";
import { ProductDefinition } from "./product.entity";
import { STOREFRONTS, isStorefrontCode, type StorefrontCode } from "../../shared/storefront";
import { huName } from "./native-names";
import {
  AddToStorefrontInputSchema,
  ProductStorefrontInputSchema,
  SetStorefrontPricesInputSchema,
  storefrontChannelCode,
  storefrontCodes,
  storefrontAdditionPlan,
  validateStorefrontPrices,
  validateStorefrontPriceEdits,
  type StorefrontPriceEditError,
  type StorefrontPriceError,
} from "./ready-made-storefront";
import { superadminContext } from "./system-context";

export interface StorefrontVariantMembershipGraph {
  variantId: number;
  name: string;
  sku: string;
  assigned: boolean;
  price: number | null;
}

export interface StorefrontMembershipGraph {
  storefrontCode: string;
  productAssigned: boolean;
  variants: StorefrontVariantMembershipGraph[];
}

const LOG_CONTEXT = "ready-made-storefront";

/**
 * The products' storefront membership (ADR 0025: every product is created
 * in the default channel and joins each storefront, HU included, only through
 * the storefront card) and the ready-made products' per-storefront prices
 * (ADR 0023 decision 5): the price is typed when the owner adds the product
 * to the storefront through the dashboard dialog, one transaction assigning
 * the product and its missing variants and writing the storefront currency's
 * `ProductVariantPrice` rows, and changed afterwards through the card's
 * price-edit dialog. Removal takes the product and its variants out of the
 * storefront, for both product kinds. The stock assign-to-channel mutations
 * are guarded away for storefront channels; this service is the intended
 * path.
 *
 * It also keeps the membership invariant a variant creation would otherwise
 * break: Vendure assigns a newly created variant to every non-default channel
 * its product is in, copying the default channel's price. The listener
 * removes such a variant from the storefront channels right after creation,
 * so it is not sold there until the owner adds it through the dialog with a
 * typed price.
 */
@Injectable()
export class ReadyMadeStorefrontService implements OnApplicationBootstrap {
  constructor(
    private connection: TransactionalConnection,
    private variantService: ProductVariantService,
    private optionGroupService: ProductOptionGroupService,
    private productService: ProductService,
    private channelService: ChannelService,
    private requestContextService: RequestContextService,
    private configService: ConfigService,
    private eventBus: EventBus
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    this.eventBus.ofType(ProductVariantEvent).subscribe((event) => {
      void this.onVariantsCreated(event);
    });
  }

  /** Every storefront's membership for the product, HU first; a storefront
   * whose channel is not provisioned is left out, as the sync leaves it
   * alone. */
  async memberships(
    ctx: RequestContext,
    nativeProductId: number
  ): Promise<StorefrontMembershipGraph[]> {
    const product = await this.loadProduct(ctx, nativeProductId);

    if (product === null) {
      throw new UserInputError(`A termék nem található: ${nativeProductId}.`);
    }

    const memberships: StorefrontMembershipGraph[] = [];

    for (const code of storefrontCodes()) {
      const channel = await this.storefrontChannel(ctx, code);

      if (channel === null) {
        continue;
      }

      memberships.push(this.membershipOf(code, channel, product));
    }

    return memberships;
  }

  async addToStorefront(ctx: RequestContext, input: unknown): Promise<StorefrontMembershipGraph> {
    const parsed = AddToStorefrontInputSchema.parse(input);
    const nativeProductId = parsed.productId;

    if (!isStorefrontCode(parsed.storefrontCode)) {
      throw new UserInputError(`Ismeretlen áruház: ${parsed.storefrontCode}.`);
    }

    const storefrontCode: StorefrontCode = parsed.storefrontCode;
    const channel = await this.storefrontChannel(ctx, storefrontCode);

    if (channel === null) {
      throw new UserInputError(
        `A(z) ${STOREFRONTS[storefrontCode].name} áruház nincs előkészítve: a csatornája nem létezik.`
      );
    }

    const product = await this.loadProduct(ctx, nativeProductId);

    if (product === null) {
      throw new UserInputError(`A termék nem található: ${nativeProductId}.`);
    }

    await this.refuseDefinitionProduct(ctx, nativeProductId);

    const membership = this.membershipOf(storefrontCode, channel, product);
    const plan = storefrontAdditionPlan(membership);

    if (plan.kind === "fully-in") {
      throw new UserInputError(
        `A termék már benne van a(z) ${STOREFRONTS[storefrontCode].name} áruházban. Az árakat a kártya „Árak módosítása” gombjával módosíthatod.`
      );
    }

    if (plan.kind === "inconsistent") {
      throw new UserInputError(
        "A termék csatorna-tagsága nem egyértelmű: a termék nincs az áruházban, de vannak változatai benne."
      );
    }

    const variantIds = new Set(membership.variants.map((variant) => variant.variantId));
    const validation = validateStorefrontPrices(plan, variantIds, parsed.prices);

    if (validation.kind === "invalid") {
      throw new UserInputError(priceErrorMessage(validation.error));
    }

    await this.connection.withTransaction(ctx, async (txCtx) => {
      await this.joinStorefront(txCtx, nativeProductId, membership, plan.variantIds, channel);

      const storefrontCtx = txCtx.copy(channel);

      for (const [variantId, price] of validation.prices) {
        await this.variantService.update(storefrontCtx, [{ id: variantId, price }]);
      }
    });

    const reloaded = await this.loadProduct(ctx, nativeProductId);

    if (reloaded === null) {
      throw new UserInputError(`A termék nem található: ${nativeProductId}.`);
    }

    return this.membershipOf(storefrontCode, channel, reloaded);
  }

  /** Takes the product and its variants out of the storefront, whatever its
   * kind; the storefront card offers it on every product the storefront
   * sells. */
  async removeFromStorefront(
    ctx: RequestContext,
    input: unknown
  ): Promise<StorefrontMembershipGraph> {
    const parsed = ProductStorefrontInputSchema.parse(input);

    if (!isStorefrontCode(parsed.storefrontCode)) {
      throw new UserInputError(`Ismeretlen áruház: ${parsed.storefrontCode}.`);
    }

    const storefrontCode: StorefrontCode = parsed.storefrontCode;
    const channel = await this.storefrontChannel(ctx, storefrontCode);

    if (channel === null) {
      throw new UserInputError(
        `A(z) ${STOREFRONTS[storefrontCode].name} áruház nincs előkészítve: a csatornája nem létezik.`
      );
    }

    const product = await this.loadProduct(ctx, parsed.productId);

    if (product === null) {
      throw new UserInputError(`A termék nem található: ${parsed.productId}.`);
    }

    if (!this.membershipOf(storefrontCode, channel, product).productAssigned) {
      throw new UserInputError(
        `A termék nincs a(z) ${STOREFRONTS[storefrontCode].name} áruházban, nincs mit eltávolítani.`
      );
    }

    await this.connection.withTransaction(ctx, async (txCtx) => {
      await this.productService.removeProductsFromChannel(await this.inDefaultChannel(txCtx), {
        productIds: [product.id],
        channelId: channel.id,
      });
    });

    const reloaded = await this.loadProduct(ctx, parsed.productId);

    if (reloaded === null) {
      throw new UserInputError(`A termék nem található: ${parsed.productId}.`);
    }

    return this.membershipOf(storefrontCode, channel, reloaded);
  }

  /** Assigns the product — or, when it is already in, its missing variants —
   * to the storefront channel, with the option groups its variants need
   * there. Runs in the default channel, where every product is visible:
   * Vendure only assigns entities the active channel can see. The prices are
   * the caller's to write. */
  async joinStorefront(
    txCtx: RequestContext,
    productId: number,
    membership: StorefrontMembershipGraph,
    variantIds: number[],
    channel: Channel
  ): Promise<void> {
    const defaultCtx = await this.inDefaultChannel(txCtx);

    if (membership.productAssigned) {
      await this.variantService.assignProductVariantsToChannel(defaultCtx, {
        productVariantIds: variantIds,
        channelId: channel.id,
        priceFactor: 0,
      });
    } else {
      await this.productService.assignProductsToChannel(defaultCtx, {
        productIds: [productId],
        channelId: channel.id,
        priceFactor: 0,
      });
    }

    await this.assignOptionGroups(
      defaultCtx,
      new Set(membership.variants.map((variant) => variant.variantId)),
      channel.id
    );
  }

  private async inDefaultChannel(ctx: RequestContext): Promise<RequestContext> {
    return ctx.copy(await this.channelService.getDefaultChannel(ctx));
  }

  /** The price-edit dialog's server call: one transaction writing the typed
   * prices in the storefront channel's context, so each storefront's rows are
   * changed from any dashboard channel the owner works in (ADR 0025 — the
   * card is the one place ready-made prices are set). Editing targets only
   * variants the storefront already sells; adding is the other dialog's job. */
  async setStorefrontPrices(
    ctx: RequestContext,
    input: unknown
  ): Promise<StorefrontMembershipGraph> {
    const parsed = SetStorefrontPricesInputSchema.parse(input);
    const nativeProductId = parsed.productId;

    if (!isStorefrontCode(parsed.storefrontCode)) {
      throw new UserInputError(`Ismeretlen áruház: ${parsed.storefrontCode}.`);
    }

    const storefrontCode: StorefrontCode = parsed.storefrontCode;
    const channel = await this.storefrontChannel(ctx, storefrontCode);

    if (channel === null) {
      throw new UserInputError(
        `A(z) ${STOREFRONTS[storefrontCode].name} áruház nincs előkészítve: a csatornája nem létezik.`
      );
    }

    const product = await this.loadProduct(ctx, nativeProductId);

    if (product === null) {
      throw new UserInputError(`A termék nem található: ${nativeProductId}.`);
    }

    await this.refuseDefinitionProduct(ctx, nativeProductId);

    const membership = this.membershipOf(storefrontCode, channel, product);
    const variantIds = new Set(membership.variants.map((variant) => variant.variantId));
    const assignedVariantIds = new Set(
      membership.variants.filter((variant) => variant.assigned).map((variant) => variant.variantId)
    );
    const validation = validateStorefrontPriceEdits(variantIds, assignedVariantIds, parsed.prices);

    if (validation.kind === "invalid") {
      throw new UserInputError(priceEditErrorMessage(validation.error, storefrontCode));
    }

    await this.connection.withTransaction(ctx, async (txCtx) => {
      const storefrontCtx = txCtx.copy(channel);

      for (const [variantId, price] of validation.prices) {
        await this.variantService.update(storefrontCtx, [{ id: variantId, price }]);
      }
    });

    const reloaded = await this.loadProduct(ctx, nativeProductId);

    if (reloaded === null) {
      throw new UserInputError(`A termék nem található: ${nativeProductId}.`);
    }

    return this.membershipOf(storefrontCode, channel, reloaded);
  }

  /** A configurator (definition) product's prices are the definition's: its
   * membership and prices are managed on its own card and the editor, never
   * through the ready-made dialogs. */
  private async refuseDefinitionProduct(
    ctx: RequestContext,
    nativeProductId: number
  ): Promise<void> {
    const generated = await this.connection
      .getRepository(ctx, ProductDefinition)
      .findOne({ where: { nativeProductId }, select: { id: true } });

    if (generated !== null) {
      throw new UserInputError(
        "A konfigurátoros termék áruház-tagságát a termék oldalán, az áruház kártyáján kezelheted; az árait a definíció szerkesztőjében add meg."
      );
    }
  }

  /** A variant's options only serialize on a storefront whose channel can see
   * their groups: the shop API marks ProductOption.group non-nullable, and a
   * group outside the channel resolves to null there — one such option kills
   * every basket response (ADR 0022 decision 9's assignment invariant). */
  private async assignOptionGroups(
    txCtx: RequestContext,
    variantIds: ReadonlySet<number>,
    channelId: Channel["id"]
  ): Promise<void> {
    const variants = await this.connection.getRepository(txCtx, ProductVariant).find({
      where: { id: In([...variantIds]) },
      relations: { options: true },
    });

    const groupIds = new Set(
      variants.flatMap((variant) => variant.options.map((option) => option.groupId))
    );

    if (groupIds.size === 0) {
      return;
    }

    await this.optionGroupService.assignProductOptionGroupsToChannel(txCtx, {
      productOptionGroupIds: [...groupIds],
      channelId,
    });
  }

  private async onVariantsCreated(event: ProductVariantEvent): Promise<void> {
    if (event.type !== "created") {
      return;
    }

    try {
      const ctx = await superadminContext({
        connection: this.connection,
        requestContextService: this.requestContextService,
        configService: this.configService,
      });

      for (const variant of event.entity) {
        await this.undoStorefrontAutoAssign(ctx, variant);
      }
    } catch (error: unknown) {
      Logger.error(
        `Az újonnan létrehozott változat áruház-csatornákból való eltávolítása nem sikerült: ${
          error instanceof Error ? error.message : String(error)
        }`,
        LOG_CONTEXT
      );
    }
  }

  private async undoStorefrontAutoAssign(
    ctx: RequestContext,
    variant: ProductVariant
  ): Promise<void> {
    const generated = await this.connection.getRepository(ctx, ProductDefinition).findOne({
      where: { nativeProductId: Number(variant.productId) },
      select: { id: true },
    });

    if (generated === null) {
      await this.removeFromStorefrontChannels(ctx, variant.id);
    }
  }

  /** A ready-made variant enters a storefront only through the dialog; the
   * creation-time channel copies Vendure made are undone here. */
  private async removeFromStorefrontChannels(
    ctx: RequestContext,
    variantId: ProductVariant["id"]
  ): Promise<void> {
    for (const code of storefrontCodes()) {
      const channel = await this.storefrontChannel(ctx, code);

      if (channel === null) {
        continue;
      }

      const live = await this.connection.getRepository(ctx, ProductVariant).findOne({
        where: { id: variantId, deletedAt: IsNull() },
        relations: { channels: true },
      });

      if (live === null || !live.channels.some((entry) => idsAreEqual(entry.id, channel.id))) {
        continue;
      }

      await this.variantService.removeProductVariantsFromChannel(ctx, {
        productVariantIds: [live.id],
        channelId: channel.id,
      });
    }
  }

  private async loadProduct(ctx: RequestContext, nativeProductId: number): Promise<Product | null> {
    return this.connection.getRepository(ctx, Product).findOne({
      where: { id: nativeProductId, deletedAt: IsNull() },
      relations: {
        channels: true,
        variants: { channels: true, productVariantPrices: true, translations: true },
      },
    });
  }

  /** The storefront's channel with its zones on the entity — the copied
   * request context's channel decides the active tax zone of the
   * storefront-side price writes. Both channel kinds resolve by their code;
   * null for a channel that is not provisioned. */
  async storefrontChannel(ctx: RequestContext, code: StorefrontCode): Promise<Channel | null> {
    // The zones must be on the entity: the copied request context's channel
    // decides the active tax zone of the storefront-side price writes.
    return this.connection.getRepository(ctx, Channel).findOne({
      where: { code: storefrontChannelCode(code) },
      relations: { defaultShippingZone: true, defaultTaxZone: true },
    });
  }

  private membershipOf(
    storefrontCode: StorefrontCode,
    channel: Channel,
    product: Product
  ): StorefrontMembershipGraph {
    const variants = product.variants.filter((variant) => variant.deletedAt === null);

    return {
      storefrontCode,
      productAssigned: product.channels.some((entry) => idsAreEqual(entry.id, channel.id)),
      variants: variants.map((variant) => ({
        variantId: Number(variant.id),
        name: huName(variant.translations) ?? "",
        sku: variant.sku,
        assigned: variant.channels.some((entry) => idsAreEqual(entry.id, channel.id)),
        price:
          variant.productVariantPrices.find(
            (row) =>
              idsAreEqual(row.channelId, channel.id) &&
              row.currencyCode === channel.defaultCurrencyCode
          )?.price ?? null,
      })),
    };
  }
}

function priceErrorMessage(error: StorefrontPriceError): string {
  if (error.kind === "foreign-variant") {
    return `A(z) ${error.variantId} változat nem ehhez a termékhez tartozik.`;
  }

  if (error.kind === "duplicate-variant") {
    return `A(z) ${error.variantId} változat kétszer szerepel az árak között.`;
  }

  if (error.kind === "already-assigned") {
    return `A(z) ${error.variantId} változat már az áruházban van; az árát a kártya „Árak módosítása” gombjával módosíthatod.`;
  }

  return `A(z) ${error.variantId} változat árát is meg kell adni.`;
}

function priceEditErrorMessage(
  error: StorefrontPriceEditError,
  storefrontCode: StorefrontCode
): string {
  if (error.kind === "empty") {
    return "Adj meg legalább egy árat.";
  }

  if (error.kind === "foreign-variant") {
    return `A(z) ${error.variantId} változat nem ehhez a termékhez tartozik.`;
  }

  if (error.kind === "duplicate-variant") {
    return `A(z) ${error.variantId} változat kétszer szerepel az árak között.`;
  }

  return `A(z) ${error.variantId} változat nincs a(z) ${STOREFRONTS[storefrontCode].name} áruházban; először add hozzá a Hozzáadás gombbal.`;
}
