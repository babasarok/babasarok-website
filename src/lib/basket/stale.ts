import { z } from "zod";
import type { ConfiguredLine } from "./configuratorLine";
import type { Order, OrderLine } from "./schemas";
import type { StorefrontCode } from "@/lib/storefront/policy";

const SHOWN_PRICES_KEY = "babasarok-basket-shown-prices-v1";
const ShownPricesSchema = z.partialRecord(z.string(), z.number());

export type ShownPrices = z.output<typeof ShownPricesSchema>;

export type PriceStorage = Pick<Storage, "getItem" | "setItem"> | null;

export interface PriceChange {
  shown: number;
  actual: number;
}

function shownPricesKey(storefront: StorefrontCode): string {
  return `${SHOWN_PRICES_KEY}:${storefront}`;
}

export function loadShownPrices(storage: PriceStorage, storefront: StorefrontCode): ShownPrices {
  try {
    const raw = storage?.getItem(shownPricesKey(storefront));
    const parsed = ShownPricesSchema.safeParse(raw ? JSON.parse(raw) : {});

    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

export function rememberShownPrice(
  storage: PriceStorage,
  storefront: StorefrontCode,
  lineId: string,
  price: number
): void {
  try {
    storage?.setItem(
      shownPricesKey(storefront),
      JSON.stringify({ ...loadShownPrices(storage, storefront), [lineId]: price })
    );
  } catch {
    // Without storage the notice only shows on the page that added the line.
  }
}

export function priceChange(line: OrderLine, shown: ShownPrices): PriceChange | undefined {
  const shownPrice = shown[line.id];

  if (shownPrice === undefined || shownPrice === line.unitPriceWithTax) {
    return undefined;
  }

  return { shown: shownPrice, actual: line.unitPriceWithTax };
}

export function lineMatches(line: OrderLine, configured: ConfiguredLine): boolean {
  return (
    line.productVariant.id === configured.variantId &&
    (line.customFields?.selections ?? "") === configured.selections &&
    (line.customFields?.lengthCm ?? undefined) === configured.lengthCm
  );
}

export function findLine(order: Order, configured: ConfiguredLine): OrderLine | undefined {
  return order.lines.find((line) => lineMatches(line, configured));
}
