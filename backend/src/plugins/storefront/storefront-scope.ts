export type AmountScopedEntity = "promotion" | "shipping-method";

const ENTITY_WORDING = {
  promotion: { subject: "A promóció", object: "promóciót" },
  "shipping-method": { subject: "A szállítási mód", object: "szállítási módot" },
} as const satisfies Record<AmountScopedEntity, { subject: string; object: string }>;

/**
 * Refuses copying a promotion or shipping method into a channel of another
 * currency: its amounts are bare numbers the target channel would read in its
 * own currency (ADR 0022 decision 13).
 */
export function crossCurrencyAssignmentRefusal(
  entity: AmountScopedEntity,
  activeCurrency: string,
  targetCurrency: string
): string | undefined {
  if (activeCurrency === targetCurrency) {
    return undefined;
  }

  const wording = ENTITY_WORDING[entity];

  return (
    `${wording.subject} összegei ${activeCurrency} pénznemben vannak megadva, a célcsatornáé ${targetCurrency}: ` +
    `ott ugyanazok a számok ${targetCurrency} összegként érvényesülnének. ` +
    `Ne rendeld hozzá: hozz létre külön ${wording.object} a célcsatornában, ${targetCurrency} összegekkel.`
  );
}
