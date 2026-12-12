import { Injectable, OnApplicationBootstrap } from "@nestjs/common";
import {
  Channel,
  ChannelService,
  DefaultSlugStrategy,
  EventBus,
  idsAreEqual,
  LanguageCode,
  Logger,
  Product,
  ProductEvent,
  ProductService,
  ProductVariant,
  ProductVariantService,
  RequestContext,
  RequestContextService,
  TransactionalConnection,
  UserInputError,
} from "@vendure/core";
import type { InspectableJobQueueStrategy, Job, JobQueue } from "@vendure/core";
import type {
  JobFilterParameter,
  UpdateProductVariantInput,
} from "@vendure/common/lib/generated-types";
import { CurrencyCode, GlobalFlag } from "@vendure/common/lib/generated-types";
import {
  ConfigService,
  isInspectableJobQueueStrategy,
  JobQueueService,
  PollingJobQueueStrategy,
  ProcessContext,
} from "@vendure/core";
import { In, IsNull } from "typeorm";
import type { LocalizedText, StoredProductDefinition } from "../../shared/product-definition/index";
import {
  definitionForStorefront,
  LabelSchema,
  StoredProductDefinitionSchema,
} from "../../shared/product-definition/index";
import { STOREFRONTS, isStorefrontCode, type StorefrontCode } from "../../shared/storefront";
// The node-only entry: productRevision needs node:crypto, which must not reach
// the dashboard's browser bundle through the main barrel.
import { productRevision } from "../../shared/product-definition/node";
import { materialReferenceSlugs, toLanguageCode } from "../material/material.service";
import { superadminContext } from "./system-context";
import { Material } from "../material/material.entity";
import { lockMaterials } from "../material/material-lock";
import { AuditEntryEvent, auditActor } from "../audit/audit.event";
import { definitionDetails, truncate, type AuditDetail } from "../audit/details";
import { sortDefinitions } from "./definition-sort";
import { deletedNativeProductId, updatedNativeProductId } from "./product-event";
import { SyncJobDataSchema, updateInputCarriesName, type SyncJobData } from "./sync-job";
import { validateStoredProductDefinition } from "./product-definition";
import { ProductDefinition } from "./product.entity";
import { memoPerRequest } from "./request-memo";
import { definitionsToRequeue } from "./sync-recovery";
import { huName, nativeProductNames, nativeProductTexts, textOf } from "./native-names";
import {
  plannedVariant,
  storefrontPriceDrift,
  storefrontSyncPlan,
  variantDrift,
  type StorefrontPriceRow,
  type VariantDrift,
  type VariantState,
} from "./single-variant";
import { requireMissingEurPriceList } from "./product-definition-storefront";
import {
  ProductStorefrontInputSchema,
  storefrontAdditionPlan,
  storefrontCodes,
} from "./ready-made-storefront";
import {
  ReadyMadeStorefrontService,
  type StorefrontMembershipGraph,
  type StorefrontVariantMembershipGraph,
} from "./ready-made-storefront.service";

interface LiveVariant {
  state: VariantState;
  storefrontPrices: StorefrontPriceRow[];
}

interface PriceReference {
  channelId: Channel["id"];
  currencyCode: CurrencyCode;
}

function nameTranslations(
  text: LocalizedText
): Array<{ languageCode: LanguageCode; name: string }> {
  return Object.entries(text).map(([language, name]) => ({
    languageCode: toLanguageCode(language),
    name,
  }));
}

/** Jobs per page when inspecting the queue, within Vendure's list-query limit. */
const JOB_PAGE_SIZE = 100;

const DRIFT_FIELD: Record<VariantDrift["kind"], string> = {
  presence: "Változat",
  sku: "SKU",
  rename: "Név",
  price: "Ár",
};

/** What the sync applied, as the row's details; the label covers the
 * presence kinds whose change has no from/to pair. */
function driftDetails(drift: VariantDrift[]): AuditDetail[] {
  return drift.map((entry) => ({
    field: DRIFT_FIELD[entry.kind],
    from: entry.from,
    to: entry.to ?? entry.label,
  }));
}

/** The job queue processes jobs strictly sequentially (Vendure's default concurrency 1),
 * so a re-save while a sync is running simply queues a second pass. */
const SYNC_QUEUE_NAME = "product-definition-sync";

/** Every job matching `filter`, paged within Vendure's list-query limit. */
async function allJobs(
  strategy: InspectableJobQueueStrategy,
  filter: JobFilterParameter
): Promise<Job[]> {
  const jobs: Job[] = [];

  for (;;) {
    const page = await strategy.findMany({ filter, skip: jobs.length, take: JOB_PAGE_SIZE });
    jobs.push(...page.items);

    if (page.items.length < JOB_PAGE_SIZE) {
      return jobs;
    }
  }
}

@Injectable()
export class ProductDefinitionService implements OnApplicationBootstrap {
  private syncQueue: JobQueue<SyncJobData> | null = null;
  private readonly slugStrategy = new DefaultSlugStrategy();

  constructor(
    private connection: TransactionalConnection,
    private productService: ProductService,
    private variantService: ProductVariantService,
    private jobQueueService: JobQueueService,
    private configService: ConfigService,
    private requestContextService: RequestContextService,
    private channelService: ChannelService,
    private eventBus: EventBus,
    private processContext: ProcessContext,
    private readyMadeStorefront: ReadyMadeStorefrontService
  ) {}

  /** The server process only enqueues; the worker process runs the syncs. */
  async onApplicationBootstrap(): Promise<void> {
    this.syncQueue = await this.jobQueueService.createQueue({
      name: SYNC_QUEUE_NAME,
      process: async (job) => {
        await this.processSyncJob(SyncJobDataSchema.parse(job.data));
      },
    });

    this.eventBus.ofType(ProductEvent).subscribe((event) => {
      void this.onProductEvent(event);
    });

    if (this.processContext.isWorker) {
      try {
        await this.recoverUnfinishedSyncs();
      } catch (error: unknown) {
        Logger.error(
          `A megszakadt szinkronizálások helyreállítása nem sikerült: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
  }

  /**
   * Heals the syncs a previous worker left unfinished, on boot: its RUNNING
   * jobs are failed, and every pending or failed definition without a queued
   * job is re-queued. An interrupted transaction rolled back, so a fresh run
   * restarts from zero; a failed sync retries so an error whose cause a
   * deploy removed clears itself without a new save.
   */
  async recoverUnfinishedSyncs(): Promise<void> {
    const strategy = this.configService.jobQueueOptions.jobQueueStrategy;

    if (
      !(strategy instanceof PollingJobQueueStrategy) ||
      !isInspectableJobQueueStrategy(strategy) ||
      this.syncQueue === null
    ) {
      return;
    }

    // ponytail: assumes a single worker, so every RUNNING job is orphaned; overlapping workers would need a heartbeat to tell live syncs from dead ones
    const running = await allJobs(strategy, {
      queueName: { eq: SYNC_QUEUE_NAME },
      state: { eq: "RUNNING" },
    });

    for (const job of running) {
      job.fail(new Error("Worker stopped while the sync was running."));
      await strategy.update(job);
    }

    const queued = await allJobs(strategy, {
      queueName: { eq: SYNC_QUEUE_NAME },
      state: { in: ["PENDING", "RETRYING"] },
    });
    const pending = await this.connection.rawConnection.getRepository(ProductDefinition).find({
      where: { syncState: In(["pending", "failed"]) },
      select: { productId: true },
    });

    const productIds = definitionsToRequeue(
      pending.map((row) => row.productId),
      queued.map((job): unknown => job.data)
    );

    for (const productId of productIds) {
      await this.syncQueue.add({ productId, actor: null });
    }
  }

  async productDefinitions(
    ctx: RequestContext,
    options: {
      skip?: number | null;
      take?: number | null;
      sort?: unknown;
      // ponytail: the table contract always sends filter, but no filter UI is configured for this table — ignored
      filter?: unknown;
    } | null
  ): Promise<{ items: ProductDefinition[]; totalItems: number }> {
    const rows = await this.connection
      .getRepository(ctx, ProductDefinition)
      .find({ order: { productId: "ASC" } });

    for (const row of rows) {
      row.definition = StoredProductDefinitionSchema.parse(row.definition);
    }

    await this.withNativeLabels(ctx, rows);
    const sorted = sortDefinitions(rows, options?.sort);
    const skip = Math.max(options?.skip ?? 0, 0);
    const take = Math.min(Math.max(options?.take ?? 20, 1), 100);

    return { items: sorted.slice(skip, skip + take), totalItems: rows.length };
  }

  async productDefinition(
    ctx: RequestContext,
    productId: string
  ): Promise<ProductDefinition | null> {
    const row = await this.connection
      .getRepository(ctx, ProductDefinition)
      .findOneBy({ productId });

    if (row === null) {
      return null;
    }

    row.definition = StoredProductDefinitionSchema.parse(row.definition);
    await this.withNativeLabels(ctx, [row]);

    return row;
  }

  async createProductDefinition(
    ctx: RequestContext,
    input: unknown,
    name: string
  ): Promise<ProductDefinition> {
    const parsedName = LabelSchema.safeParse(name);

    if (!parsedName.success) {
      throw new UserInputError("A terméknév megadása kötelező.");
    }

    const preliminary = await this.validated(input, ctx);
    const repo = this.connection.getRepository(ctx, ProductDefinition);

    if ((await repo.findOneBy({ productId: preliminary.id })) !== null) {
      throw new UserInputError(`Már létezik termék ezzel az azonosítóval: ${preliminary.id}`);
    }

    const row = await this.connection.withTransaction(ctx, async (txCtx) => {
      const definition = await this.validatedUnderMaterialLocks(input, txCtx, preliminary);
      const txRepo = this.connection.getRepository(txCtx, ProductDefinition);
      const nativeProductId = await this.createNativeProduct(txCtx, definition.id, parsedName.data);
      await txRepo.insert({
        productId: definition.id,
        definition,
        nativeProductId,
        syncState: "pending",
      });

      return txRepo.findOneByOrFail({ productId: definition.id });
    });

    row.label = parsedName.data;
    await this.enqueueSync(ctx, row.productId);
    await this.publishDefinitionAudit(ctx, row.productId, "created", parsedName.data);

    return row;
  }

  async updateProductDefinition(
    ctx: RequestContext,
    productId: string,
    input: unknown
  ): Promise<ProductDefinition> {
    const repo = this.connection.getRepository(ctx, ProductDefinition);
    const existing = await repo.findOneBy({ productId });

    if (existing === null) {
      throw new UserInputError(`Nincs termék ezzel az azonosítóval: ${productId}`);
    }

    const existingDefinition = StoredProductDefinitionSchema.parse(existing.definition);
    const preliminary = await this.validated(input, ctx, existingDefinition);

    if (preliminary.id !== productId) {
      throw new UserInputError("A termékazonosító nem módosítható.");
    }

    await this.refuseIncompleteEurPricesWhileAssigned(ctx, existing.nativeProductId, preliminary);

    const row = await this.connection.withTransaction(ctx, async (txCtx) => {
      const definition = await this.validatedUnderMaterialLocks(
        input,
        txCtx,
        preliminary,
        existingDefinition
      );
      const txRepo = this.connection.getRepository(txCtx, ProductDefinition);
      await txRepo.update({ productId }, { definition, syncState: "pending", syncError: null });

      if (existing.nativeProductId === null) {
        // Recovery path for a definition that lost its native product: no
        // stored name exists, so the id seeds the name too — rename it on
        // the stock product form.
        const nativeProductId = await this.createNativeProduct(txCtx, definition.id, definition.id);
        await txRepo.update({ productId }, { nativeProductId });
      }

      return txRepo.findOneByOrFail({ productId });
    });

    const details = definitionDetails(
      existingDefinition,
      row.definition,
      ctx.channel.defaultCurrencyCode
    );

    await this.withNativeLabels(ctx, [row]);
    await this.enqueueSync(ctx, row.productId);
    await this.publishDefinitionAudit(ctx, row.productId, "updated", row.label, details);

    return row;
  }

  async deleteProductDefinition(ctx: RequestContext, productId: string): Promise<boolean> {
    const repo = this.connection.getRepository(ctx, ProductDefinition);
    const existing = await repo.findOneBy({ productId });

    if (existing === null) {
      throw new UserInputError(`Nincs termék ezzel az azonosítóval: ${productId}`);
    }

    await this.connection.withTransaction(ctx, async (txCtx) => {
      await this.connection.getRepository(txCtx, ProductDefinition).delete({ productId });

      if (existing.nativeProductId !== null) {
        await this.productService.softDelete(txCtx, existing.nativeProductId);
      }
    });

    await this.publishDefinitionAudit(ctx, productId, "deleted", existing.label);

    return true;
  }

  /**
   * The configurator products' storefront membership (ADR 0022 decision 9,
   * revised): assignment is the owner's card act — one transaction assigning
   * the product and its variant and writing the EUR variant price from the
   * fully priced definition. The sync never assigns; it only rewrites the
   * price while the membership exists.
   */
  async assignConfiguratorToStorefront(
    ctx: RequestContext,
    input: unknown
  ): Promise<StorefrontMembershipGraph> {
    const parsed = ProductStorefrontInputSchema.parse(input);

    if (!isStorefrontCode(parsed.storefrontCode)) {
      throw new UserInputError(`Ismeretlen áruház: ${parsed.storefrontCode}.`);
    }

    const storefrontCode: StorefrontCode = parsed.storefrontCode;
    const storefront = STOREFRONTS[storefrontCode];
    const channel = await this.provisionedStorefrontChannel(ctx, storefrontCode);
    const membership = await this.storefrontMembership(ctx, parsed.productId, storefrontCode);
    const row = await this.productDefinitionByNativeProduct(ctx, parsed.productId);

    if (row === null) {
      throw new UserInputError(
        "A konfigurátoros áruház-tagság csak konfigurátoros termékhez kezelhető."
      );
    }

    const storefrontDefinition = definitionForStorefront(row.definition, storefrontCode);

    if (storefrontDefinition === null) {
      throw new UserInputError(
        `Az ${storefront.currencyCode} árak hiányosak: ${requireMissingEurPriceList(row.definition)}. ` +
          `Minden ${storefront.currencyCode} árat adj meg a definícióban, mielőtt a terméket az áruházba helyezed.`
      );
    }

    const plan = storefrontAdditionPlan(membership);

    if (plan.kind === "fully-in") {
      throw new UserInputError(
        `A termék már a(z) ${storefront.name} áruházban van; az árát a definíció mentése frissíti.`
      );
    }

    if (plan.kind === "inconsistent") {
      throw new UserInputError(
        "A termék csatorna-tagsága nem egyértelmű: a termék nincs az áruházban, de vannak változatai benne."
      );
    }

    const variant = this.singleVariantOf(row, membership);

    await this.connection.withTransaction(ctx, async (txCtx) => {
      await this.readyMadeStorefront.joinStorefront(
        txCtx,
        parsed.productId,
        membership,
        plan.variantIds,
        channel
      );
      await this.updateStorefrontVariantPrice(
        txCtx.copy(channel),
        variant.variantId,
        channel,
        storefrontDefinition.basePrice
      );
    });

    return this.storefrontMembership(ctx, parsed.productId, storefrontCode);
  }

  private async provisionedStorefrontChannel(
    ctx: RequestContext,
    code: StorefrontCode
  ): Promise<Channel> {
    const channel = await this.readyMadeStorefront.storefrontChannel(ctx, code);

    if (channel === null) {
      throw new UserInputError(
        `A(z) ${STOREFRONTS[code].name} áruház nincs előkészítve: a csatornája nem létezik.`
      );
    }

    return channel;
  }

  private async storefrontMembership(
    ctx: RequestContext,
    nativeProductId: number,
    storefrontCode: StorefrontCode
  ): Promise<StorefrontMembershipGraph> {
    const memberships = await this.readyMadeStorefront.memberships(ctx, nativeProductId);
    const membership = memberships.find((entry) => entry.storefrontCode === storefrontCode);

    if (membership === undefined) {
      throw new Error(`Az áruház-tagság nem olvasható: ${storefrontCode}`);
    }

    return membership;
  }

  /** The generated product carries exactly one variant (ADR 0016); a missing
   * or surplus one is the sync's broken state, not something to guess about. */
  private singleVariantOf(
    row: ProductDefinition,
    membership: StorefrontMembershipGraph
  ): StorefrontVariantMembershipGraph {
    if (membership.variants.length > 1) {
      throw new UserInputError(
        `A(z) "${row.productId}" termékhez ${membership.variants.length} élő változat tartozik egy helyett.`
      );
    }

    const variant = membership.variants.at(0);

    if (variant === undefined) {
      throw new UserInputError(`A(z) "${row.productId}" terméknek nincs élő változata.`);
    }

    return variant;
  }

  /** ADR 0022 decision 9 (revised): an assigned product's EUR pricing must
   * stay complete — a definition update that would leave amounts missing is
   * refused, naming them. Unassigned definitions may save incomplete pricing;
   * the card's assign stays disabled instead. */
  private async refuseIncompleteEurPricesWhileAssigned(
    ctx: RequestContext,
    nativeProductId: number | null,
    definition: StoredProductDefinition
  ): Promise<void> {
    if (nativeProductId === null) {
      return;
    }

    const eurChannel = await this.connection.getRepository(ctx, Channel).findOne({
      where: { code: STOREFRONTS.eur.channel.code },
    });

    if (eurChannel === null) {
      return;
    }

    const product = await this.connection.getRepository(ctx, Product).findOne({
      where: { id: nativeProductId, deletedAt: IsNull() },
      relations: { channels: true },
    });

    if (
      product === null ||
      !product.channels.some((channel) => idsAreEqual(channel.id, eurChannel.id))
    ) {
      return;
    }

    const eurDefinition = definitionForStorefront(definition, "eur");

    if (eurDefinition !== null) {
      return;
    }

    throw new UserInputError(
      `A termék az EUR áruházban van, a definíció EUR árai viszont hiányosak: ` +
        `${requireMissingEurPriceList(definition)}. ` +
        "Előbb egészítsd ki az árakat, vagy vedd ki a terméket az áruházból."
    );
  }

  /** The definition row's label, resolved on the admin request that writes it. */
  private async publishDefinitionAudit(
    ctx: RequestContext,
    productId: string,
    action: "created" | "updated" | "deleted",
    label: string | null,
    details: AuditDetail[] | null = null
  ): Promise<void> {
    await this.eventBus.publish(
      new AuditEntryEvent(ctx, {
        entityType: "product-definition",
        entityKey: productId,
        action,
        summary: label,
        details,
        source: "admin",
        actor: auditActor(ctx),
      })
    );
  }

  async productDefinitionByNativeProduct(
    ctx: RequestContext,
    nativeProductId: number
  ): Promise<ProductDefinition | null> {
    const row = await this.connection
      .getRepository(ctx, ProductDefinition)
      .findOneBy({ nativeProductId });

    if (row === null) {
      return null;
    }

    row.definition = StoredProductDefinitionSchema.parse(row.definition);
    await this.withNativeLabels(ctx, [row]);

    return row;
  }

  /** Every stored definition by native product id, loaded once per request
   * so a product list does not query per product. */
  definitionsByNativeProduct = memoPerRequest(
    async (ctx: RequestContext): Promise<ReadonlyMap<number, StoredProductDefinition>> => {
      const rows = await this.connection.getRepository(ctx, ProductDefinition).find({
        select: { nativeProductId: true, definition: true },
      });

      return new Map(
        rows.flatMap((row) =>
          row.nativeProductId === null
            ? []
            : [[row.nativeProductId, StoredProductDefinitionSchema.parse(row.definition)] as const]
        )
      );
    }
  );

  /** Whether a sync would change the native variant right now. */
  async staleness(ctx: RequestContext, rows: ProductDefinition[]): Promise<Map<string, boolean>> {
    const analysis = await this.driftAnalysis(ctx, rows);

    return new Map([...analysis].map(([productId, drift]) => [productId, drift.length > 0]));
  }

  /**
   * What a sync would change on each definition's native variant right now:
   * the definition, the product's name or the variant itself moved since the
   * last sync. Empty when the native variant matches the plan.
   */
  async driftAnalysis(
    ctx: RequestContext,
    rows: ProductDefinition[]
  ): Promise<Map<string, VariantDrift[]>> {
    const nativeIds = rows.flatMap((row) =>
      row.nativeProductId === null ? [] : [row.nativeProductId]
    );
    const names = await nativeProductTexts(this.connection, ctx, nativeIds);
    const reference = await this.referencePrice(ctx);
    const storefronts = await this.storefrontChannels(ctx);
    const variants = await this.liveVariants(ctx, reference, storefronts, nativeIds);
    const analysis = new Map<string, VariantDrift[]>();

    for (const row of rows) {
      if (row.nativeProductId === null) {
        analysis.set(row.productId, []);
        continue;
      }

      const definition = StoredProductDefinitionSchema.parse(row.definition);
      const huDefinition = definitionForStorefront(definition, "hu");
      const planned = plannedVariant(huDefinition, names.get(row.nativeProductId) ?? { hu: "" });

      const live = variants.get(row.nativeProductId) ?? [];
      const drift = variantDrift(
        planned,
        live.map((variant) => variant.state),
        reference.currencyCode
      );
      const single = live.length === 1 ? live.at(0) : undefined;

      analysis.set(row.productId, [
        ...drift,
        ...storefrontPriceDrift(definition, single?.storefrontPrices ?? []),
      ]);
    }

    return analysis;
  }

  /**
   * Stock product writes find their generated definition: a delete cascades
   * to it (ADR 0011 decision 4 — the configurator's own delete removes the
   * definition first, so this finds nothing to do there), and a rename
   * re-enqueues its sync, since the variant is named after the product
   * (ADR 0011 decision 1: the native Product owns the name; the sync only
   * reads it).
   */
  private async onProductEvent(event: ProductEvent): Promise<void> {
    const nativeProductId = deletedNativeProductId(event) ?? updatedNativeProductId(event);

    if (nativeProductId === undefined) {
      return;
    }

    if (event.type === "updated" && !updateInputCarriesName(event.input)) {
      return;
    }

    try {
      if (event.type === "deleted") {
        await this.connection.getRepository(event.ctx, ProductDefinition).delete({
          nativeProductId,
        });
        return;
      }

      const row = await this.connection
        .getRepository(event.ctx, ProductDefinition)
        .findOneBy({ nativeProductId });

      if (row !== null) {
        await this.enqueueSync(event.ctx, row.productId);
      }
    } catch (error: unknown) {
      Logger.error(
        `A natív termék eseménye utáni definíció-frissítés sikertelen (${nativeProductId}): ` +
          (error instanceof Error ? error.message : String(error))
      );
    }
  }

  /**
   * Whether a not-yet-started sync job for the product sits in the queue.
   * Uninspectable strategies fail open: enqueue unconditionally, as before.
   */
  private async hasQueuedSync(productId: string): Promise<boolean> {
    const strategy = this.configService.jobQueueOptions.jobQueueStrategy;

    if (
      !(strategy instanceof PollingJobQueueStrategy) ||
      !isInspectableJobQueueStrategy(strategy)
    ) {
      return false;
    }

    const jobs = await allJobs(strategy, {
      queueName: { eq: SYNC_QUEUE_NAME },
      state: { in: ["PENDING", "RETRYING"] },
    });

    return jobs.some((job) => SyncJobDataSchema.parse(job.data).productId === productId);
  }

  /** Queues a sync after the definition write committed. */
  private async enqueueSync(ctx: RequestContext, productId: string): Promise<void> {
    if (this.syncQueue === null) {
      throw new Error("A termékszinkronizáló sor még nem áll rendelkezésre.");
    }

    // One queued job covers any number of later changes: the job re-reads the
    // definition and the materials when it runs. Without this, a material
    // write burst enqueues the same product once per referencing material and
    // the sequential worker chews through duplicate heavy syncs. A RUNNING job
    // must not swallow the follow-up (it read its state at start, so a save
    // that lands mid-run still queues its own pass) — hence not-started only.
    if (await this.hasQueuedSync(productId)) {
      return;
    }

    try {
      // The actor rides the job data: the worker's synthetic context has no
      // user, so the enqueueing admin is only known here.
      await this.syncQueue.add({ productId, actor: auditActor(ctx) });
    } catch (error: unknown) {
      await this.connection
        .getRepository(ctx, ProductDefinition)
        .update({ productId }, { syncState: "failed", syncError: String(error) });

      throw error;
    }
  }

  /** The worker-side sync of a definition's current stored state. */
  private async processSyncJob({ productId, actor }: SyncJobData): Promise<void> {
    const ctx = await this.jobContext();
    const repo = this.connection.getRepository(ctx, ProductDefinition);
    const row = await repo.findOneBy({ productId });

    // The definition write may have been rolled back after the job was queued.
    if (row === null) {
      return;
    }

    row.definition = StoredProductDefinitionSchema.parse(row.definition);

    try {
      let drift: VariantDrift[] = [];
      let nativeProductId = row.nativeProductId;

      await this.connection.withTransaction(ctx, async (txCtx) => {
        if (nativeProductId === null) {
          // Recovery path for a definition that lost its native product: no
          // stored name exists, so the id seeds the name too — rename it on
          // the stock product form.
          nativeProductId = await this.createNativeProduct(
            txCtx,
            row.definition.id,
            row.definition.id
          );
          await this.connection
            .getRepository(txCtx, ProductDefinition)
            .update({ productId }, { nativeProductId });
        }

        drift = await this.sync(txCtx, nativeProductId, row.definition);
      });

      if (nativeProductId === null) {
        throw new Error(`A(z) "${productId}" definícióhoz nem jött létre natív termék.`);
      }

      row.nativeProductId = nativeProductId;
      await this.syncStorefrontPrices(ctx, nativeProductId, row.definition);
      await repo.update({ productId }, { syncState: "synced", syncError: null });

      const summary = await this.syncSummary(ctx, row);

      await this.publishSyncAudit(ctx, productId, "synced", summary, actor, driftDetails(drift));
    } catch (error: unknown) {
      // The stored syncError carries only the message; the job queue's own
      // error line drops the stack, so the full trace is logged here.
      Logger.error(
        `A(z) "${productId}" termék szinkronizálása meghiúsult:\n` +
          (error instanceof Error ? (error.stack ?? error.message) : String(error)),
        undefined,
        SYNC_QUEUE_NAME
      );
      await repo.update(
        { productId },
        {
          syncState: "failed",
          syncError: error instanceof Error ? error.message : String(error),
        }
      );
      const message = error instanceof Error ? error.message : String(error);
      const summary = await this.syncSummary(ctx, row);

      await this.publishSyncAudit(ctx, productId, "sync-failed", summary, actor, [
        { field: "Hiba", from: null, to: truncate(message) },
      ]);

      throw error;
    }
  }

  /** The synced row's summary: the product's human name, resolved on the worker. */
  private async syncSummary(ctx: RequestContext, row: ProductDefinition): Promise<string | null> {
    if (row.nativeProductId === null) {
      return row.productId;
    }

    const names = await nativeProductNames(this.connection, ctx, [row.nativeProductId]);

    return names.get(row.nativeProductId) ?? row.productId;
  }

  /** One audit row per sync job, attributed to the enqueueing admin (ADR 0027). */
  private async publishSyncAudit(
    ctx: RequestContext,
    productId: string,
    action: "synced" | "sync-failed",
    summary: string | null,
    actor: SyncJobData["actor"],
    details: AuditDetail[] | null
  ): Promise<void> {
    await this.eventBus.publish(
      new AuditEntryEvent(ctx, {
        entityType: "product-definition",
        entityKey: productId,
        action,
        summary,
        details,
        source: "sync",
        actor,
      })
    );
  }

  private async jobContext(): Promise<RequestContext> {
    return superadminContext({
      connection: this.connection,
      requestContextService: this.requestContextService,
      configService: this.configService,
    });
  }

  /** Creates the native Vendure Product the definition generates, in the
   * default channel whatever channel the editor is in: it joins the
   * storefronts through the storefront card (ADR 0025). The
   * slug is seeded from the definition id at creation only (ADR 0011
   * decision 1) — afterwards the stock form owns name and slug. */
  private async createNativeProduct(
    ctx: RequestContext,
    id: string,
    name: string
  ): Promise<number> {
    const defaultChannel = await this.channelService.getDefaultChannel(ctx);
    const product = await this.productService.create(ctx.copy(defaultChannel), {
      // description: "" — the column is NOT NULL and the admin UI always
      // sends the empty string; CreateProductInput leaves it optional.
      translations: [
        {
          languageCode: LanguageCode.hu,
          name,
          slug: this.slugStrategy.generate(ctx, { value: id }),
          description: "",
        },
      ],
    });

    return Number(product.id);
  }

  /**
   * Writes the one variant the definition plans (ADR 0016): creates it when
   * missing, otherwise updates what differs and drops translations of
   * languages the product no longer has. A generated product with more than
   * one live variant is a broken state the sync refuses to guess about.
   */
  private async sync(
    ctx: RequestContext,
    nativeProductId: number,
    storedDefinition: StoredProductDefinition
  ): Promise<VariantDrift[]> {
    const product = await this.connection.getRepository(ctx, Product).findOne({
      where: { id: nativeProductId, deletedAt: IsNull() },
      relations: { translations: true },
    });

    if (product === null) {
      throw new Error(`A szinkronizált natív termék eltűnt: ${nativeProductId}`);
    }

    // The variant name reads the native product's names (ADR 0011 decision
    // 1); the sync never writes the product's own name or slug.
    if (huName(product.translations) === undefined) {
      throw new Error(`A natív terméknek nincs magyar nyelvű neve: ${nativeProductId}`);
    }

    const definition = definitionForStorefront(storedDefinition, "hu");
    const planned = plannedVariant(definition, textOf(product.translations, ""));
    const reference = await this.referencePrice(ctx);
    const variants = await this.connection.getRepository(ctx, ProductVariant).find({
      where: { productId: nativeProductId, deletedAt: IsNull() },
      relations: { translations: true, productVariantPrices: true },
    });

    if (variants.length > 1) {
      throw new Error(
        `A(z) "${definition.id}" termékhez ${variants.length} élő változat tartozik egy helyett.`
      );
    }

    const existing = variants.at(0);

    if (existing === undefined) {
      await this.variantService.create(ctx, [
        {
          productId: nativeProductId,
          sku: planned.sku,
          price: planned.price,
          trackInventory: GlobalFlag.FALSE,
          translations: nameTranslations(planned.name),
        },
      ]);

      return variantDrift(planned, [], reference.currencyCode);
    }

    const current = this.variantState(reference, existing);
    const update: UpdateProductVariantInput = { id: existing.id };
    let changed = existing.trackInventory !== GlobalFlag.FALSE;

    if (changed) {
      update.trackInventory = GlobalFlag.FALSE;
    }

    const drift = variantDrift(planned, [current], reference.currencyCode);

    for (const entry of drift) {
      changed = true;

      if (entry.kind === "sku") {
        update.sku = planned.sku;
      }

      if (entry.kind === "price") {
        update.price = planned.price;
      }

      if (entry.kind === "rename") {
        update.translations = nameTranslations(planned.name);
      }
    }

    if (changed) {
      await this.variantService.update(ctx, [update]);
    }

    await this.connection
      .getRepository(ctx, ProductVariant)
      .manager.query(
        `delete from product_variant_translation where "baseId" = $1 and not ("languageCode" = any($2))`,
        [existing.id, Object.keys(planned.name)]
      );

    return drift;
  }

  /**
   * The sync's storefront duty (ADR 0022 decision 9, ADR 0025): for every
   * storefront the product and its variant are assigned to, each definition
   * save rewrites the variant's price row there from the definition.
   * Membership itself is never touched here — adding and removing are the
   * storefront card's mutations.
   */
  private async syncStorefrontPrices(
    ctx: RequestContext,
    nativeProductId: number,
    definition: StoredProductDefinition
  ): Promise<void> {
    const product = await this.connection.getRepository(ctx, Product).findOne({
      where: { id: nativeProductId, deletedAt: IsNull() },
      relations: {
        channels: true,
        variants: { channels: true, productVariantPrices: true },
      },
    });

    if (product === null) {
      throw new Error(`A szinkronizált natív termék eltűnt: ${nativeProductId}`);
    }

    const liveVariants = product.variants.filter((entry) => entry.deletedAt === null);

    if (liveVariants.length > 1) {
      throw new Error(
        `A(z) "${definition.id}" termékhez ${liveVariants.length} élő változat tartozik egy helyett.`
      );
    }

    const variant = liveVariants.at(0);

    if (variant === undefined) {
      throw new Error(`A(z) "${definition.id}" terméknek nincs élő változata.`);
    }

    for (const code of storefrontCodes()) {
      const channel = await this.readyMadeStorefront.storefrontChannel(ctx, code);

      if (channel === null) {
        continue;
      }

      const plan = storefrontSyncPlan(definition, code);

      if (plan.kind === "skip") {
        continue;
      }

      const productAssigned = product.channels.some((entry) => idsAreEqual(entry.id, channel.id));
      const variantAssigned = variant.channels.some((entry) => idsAreEqual(entry.id, channel.id));

      if (!productAssigned || !variantAssigned) {
        continue;
      }

      await this.connection.withTransaction(ctx, async (txCtx) => {
        await this.updateStorefrontVariantPrice(
          txCtx.copy(channel),
          variant.id,
          channel,
          plan.price
        );
      });
    }
  }

  private async updateStorefrontVariantPrice(
    ctx: RequestContext,
    variantId: ProductVariant["id"],
    channel: Channel,
    price: number
  ): Promise<void> {
    const variant = await this.connection.getRepository(ctx, ProductVariant).findOne({
      where: { id: variantId, deletedAt: IsNull() },
      relations: { productVariantPrices: true },
    });

    if (variant === null) {
      throw new Error(
        `A(z) ${channel.code} csatornán nem található a változat: ${String(variantId)}`
      );
    }

    const currentPrice = variant.productVariantPrices.find(
      (row) =>
        idsAreEqual(row.channelId, channel.id) && row.currencyCode === channel.defaultCurrencyCode
    );

    if (currentPrice?.price === price) {
      return;
    }

    await this.variantService.update(ctx, [{ id: variantId, price }]);
  }

  /** The live variants of the native products, keyed by product id. */
  private async liveVariants(
    ctx: RequestContext,
    reference: PriceReference,
    storefronts: ReadonlyArray<{ code: StorefrontCode; channel: Channel }>,
    nativeProductIds: readonly number[]
  ): Promise<Map<number, LiveVariant[]>> {
    const byProduct = new Map<number, LiveVariant[]>();

    if (nativeProductIds.length === 0) {
      return byProduct;
    }

    const variants = await this.connection.getRepository(ctx, ProductVariant).find({
      where: { productId: In(nativeProductIds), deletedAt: IsNull() },
      relations: { translations: true, productVariantPrices: true },
    });

    for (const variant of variants) {
      const productId = Number(variant.productId);
      const storefrontPrices = storefronts.flatMap(({ code, channel }) =>
        variant.productVariantPrices
          .filter(
            (price) =>
              idsAreEqual(price.channelId, channel.id) &&
              price.currencyCode === channel.defaultCurrencyCode
          )
          .map((price) => ({
            storefront: code,
            currencyCode: price.currencyCode,
            price: price.price,
          }))
      );

      byProduct.set(productId, [
        ...(byProduct.get(productId) ?? []),
        { state: this.variantState(reference, variant), storefrontPrices },
      ]);
    }

    return byProduct;
  }

  private async storefrontChannels(
    ctx: RequestContext
  ): Promise<Array<{ code: StorefrontCode; channel: Channel }>> {
    const channels: Array<{ code: StorefrontCode; channel: Channel }> = [];

    for (const code of storefrontCodes()) {
      const channel = await this.readyMadeStorefront.storefrontChannel(ctx, code);

      if (channel !== null) {
        channels.push({ code, channel });
      }
    }

    return channels;
  }

  /** The default channel's price row is the variant's reference price: the
   * sync writes it with the HU price, whichever storefronts sell the product. */
  private async referencePrice(ctx: RequestContext): Promise<PriceReference> {
    const channel = await this.channelService.getDefaultChannel(ctx);

    return { channelId: channel.id, currencyCode: channel.defaultCurrencyCode };
  }

  private variantState(reference: PriceReference, variant: ProductVariant): VariantState {
    return {
      sku: variant.sku,
      name: textOf(variant.translations, variant.sku),
      price:
        variant.productVariantPrices.find(
          (price) =>
            idsAreEqual(price.channelId, reference.channelId) &&
            price.currencyCode === reference.currencyCode
        )?.price ?? 0,
    };
  }

  /** The native products' hu names keyed by their id, batched — the list and
   * the drift analysis must not query per row. */
  private async nativeNames(
    ctx: RequestContext,
    rows: ProductDefinition[]
  ): Promise<Map<number, LocalizedText>> {
    const ids = rows.flatMap((row) => (row.nativeProductId === null ? [] : [row.nativeProductId]));

    return nativeProductTexts(this.connection, ctx, ids);
  }

  /** Fills the definitions' transient `label` from their native products' hu
   * names (ADR 0011 decision 1) — the table column's value and the sort key. */
  private async withNativeLabels(ctx: RequestContext, rows: ProductDefinition[]): Promise<void> {
    const names = await this.nativeNames(ctx, rows);

    for (const row of rows) {
      const nativeName = row.nativeProductId === null ? undefined : names.get(row.nativeProductId);

      row.label = nativeName?.hu ?? row.productId;
    }
  }

  private async validatedUnderMaterialLocks(
    input: unknown,
    txCtx: RequestContext,
    preliminary: StoredProductDefinition,
    existing?: StoredProductDefinition
  ): Promise<StoredProductDefinition> {
    await lockMaterials(this.connection, txCtx, materialReferenceSlugs(preliminary), "shared");

    return this.validated(input, txCtx, existing);
  }

  private async validated(
    input: unknown,
    ctx: RequestContext,
    existing?: StoredProductDefinition
  ): Promise<StoredProductDefinition> {
    const materials = await this.connection.getRepository(ctx, Material).find();
    const result = validateStoredProductDefinition(
      input,
      new Set(materials.map((material) => material.slug)),
      ctx.channel.defaultCurrencyCode,
      existing
    );

    if (!result.success) {
      throw new UserInputError(result.errors.join("\n"));
    }

    // The revision is the server's determination: the caller's value (if any)
    // is replaced with the canonical hash over the commerce-relevant facts.
    const { revision: _clientRevision, ...facts } = result.definition;

    return { ...facts, revision: productRevision(result.definition) };
  }
}
