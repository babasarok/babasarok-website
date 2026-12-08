export const PROMOTION_AUDIT_TYPES = [
  "set-promotion",
  "coupon-promotion",
  "other-promotion",
] as const;

export type PromotionAuditType = (typeof PROMOTION_AUDIT_TYPES)[number];

export const AUDIT_ENTITY_TYPES = [
  "material",
  "product-definition",
  "product",
  ...PROMOTION_AUDIT_TYPES,
] as const;

export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number];

const PROMOTION_AUDIT_TYPE_SET: ReadonlySet<string> = new Set(PROMOTION_AUDIT_TYPES);

export function isPromotionAuditType(entityType: string): entityType is PromotionAuditType {
  return PROMOTION_AUDIT_TYPE_SET.has(entityType);
}
