import { parseLineSelections, type LineSelections } from "@babasarok/pricing";
import type { OrderLine } from "@/lib/basket/schemas";
import { selectionMaterialParams } from "@/lib/configurator/queryParams";

export interface RelatedAddPlan {
  /** Save the on-screen item into the basket before navigating. */
  persist: boolean;
  /** The material params a configurable sibling's link carries. */
  materials: URLSearchParams;
}

export interface RelatedAddInputs {
  slug: string;
  /** `configKey(item)` of the item on screen. */
  currentKey: string;
  /** `configKey(item)` captured when the page last showed a fresh item (on arrival or after an add); null before that. */
  freshKey: string | null;
  editingLineId: string | null;
  /** The on-screen item's materials, used on the save path. */
  currentMaterials: URLSearchParams;
  lines: ReadonlyArray<OrderLine>;
}

/**
 * What clicking a set sibling's configure button does: an item untouched
 * since the page's last reset (and not editing a line) has nothing to save —
 * the sibling link carries the product's latest basket line's materials, so
 * no default line is added. Anything else keeps the save-then-navigate
 * behavior with the current item's materials.
 */
export function relatedAddPlan(inputs: RelatedAddInputs): RelatedAddPlan {
  const lineSelections = latestLineSelections(inputs.lines, inputs.slug);

  if (
    inputs.editingLineId !== null ||
    inputs.freshKey === null ||
    inputs.currentKey !== inputs.freshKey ||
    lineSelections === undefined
  ) {
    return { persist: true, materials: inputs.currentMaterials };
  }

  return { persist: false, materials: selectionMaterialParams(lineSelections) };
}

/**
 * The latest basket line of `slug`'s product and its parsed selections, or
 * undefined when the product has no line or its selections do not parse.
 * "Latest" is the highest line id: the shop API declares no line order, and
 * Vendure's default auto-increment ids grow with insertion.
 */
function latestLineSelections(
  lines: ReadonlyArray<OrderLine>,
  slug: string
): LineSelections | undefined {
  let latest: OrderLine | undefined;

  for (const line of lines) {
    if (line.productVariant.product.slug !== slug) {
      continue;
    }

    if (latest === undefined || lineId(line) > lineId(latest)) {
      latest = line;
    }
  }

  if (latest === undefined) {
    return undefined;
  }

  try {
    return parseLineSelections(latest.customFields?.selections ?? null);
  } catch {
    return undefined;
  }
}

function lineId(line: OrderLine): number {
  const parsed = Number(line.id);
  return Number.isSafeInteger(parsed) ? parsed : 0;
}
