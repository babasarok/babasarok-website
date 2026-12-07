import type { PageContextValue } from "@vendure/dashboard";

/** PageContextValue.entity is typed `any` by the dashboard's own contract
 * (page-provider.tsx); the product page's blocks narrow it here, once. */

export function entityIdOf(context: PageContextValue): string | null {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access -- PageContextValue.entity is typed `any` by the dashboard's own contract (page-provider.tsx); there is no typed alternative for extension blocks
  const entityId: unknown = context.entity?.id;

  return typeof entityId === "string" ? entityId : null;
}

export function definitionIdOf(context: PageContextValue): string | null {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access -- PageContextValue.entity is typed `any` by the dashboard's own contract (page-provider.tsx); there is no typed alternative for extension blocks
  const productId: unknown = context.entity?.productDefinition?.productId;

  return typeof productId === "string" ? productId : null;
}

/** The page's loaded entity: a new value whenever the page refetches it
 * (after a save, a variant change or a finished sync). */
export function loadedEntityOf(context: PageContextValue): unknown {
  const entity: unknown = context.entity;

  return entity;
}
