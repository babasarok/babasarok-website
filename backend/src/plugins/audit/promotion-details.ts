import type { AuditDetail } from "./details";
import { truncate } from "./details";
import type { PromotionAuditType } from "./entity-types";

type NonSetPromotionAuditType = Exclude<PromotionAuditType, "set-promotion">;

interface PromotionOperation {
  code: string;
  args: ReadonlyArray<{ name: string; value: string }>;
}

/** The parts of a saved Promotion its audit row describes. */
export interface PromotionSource {
  translations: ReadonlyArray<{ languageCode: string; name: string }>;
  enabled: boolean;
  couponCode: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  usageLimit: number | null;
  perCustomerUsageLimit: number | null;
  conditions: ReadonlyArray<PromotionOperation>;
  actions: ReadonlyArray<PromotionOperation>;
}

export interface PromotionSnapshot {
  name: string | null;
  enabled: boolean;
  couponCode: string | null;
  startsAt: string | null;
  endsAt: string | null;
  usageLimit: number | null;
  perCustomerUsageLimit: number | null;
  conditions: string;
  actions: string;
}

const DATE_FORMAT = new Intl.DateTimeFormat("hu-HU", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Europe/Budapest",
});

const LABELS: ReadonlyArray<[keyof PromotionSnapshot, string]> = [
  ["name", "Név"],
  ["enabled", "Engedélyezve"],
  ["couponCode", "Kuponkód"],
  ["startsAt", "Kezdete"],
  ["endsAt", "Vége"],
  ["usageLimit", "Felhasználási korlát"],
  ["perCustomerUsageLimit", "Ügyfelenkénti korlát"],
  ["conditions", "Feltételek"],
  ["actions", "Műveletek"],
];

function argValue(operation: PromotionOperation, name: string): string | undefined {
  return operation.args.find((arg) => arg.name === name)?.value;
}

function operationText(operation: PromotionOperation): string {
  const discount = argValue(operation, "discount");

  if (operation.code === "order_percentage_discount" && discount !== undefined) {
    return `rendelés −${discount}%`;
  }

  if (operation.args.length === 0) {
    return operation.code;
  }

  const args = operation.args.map((arg) => `${arg.name}: ${arg.value}`).join(", ");

  return `${operation.code} (${args})`;
}

function operationsText(operations: ReadonlyArray<PromotionOperation>): string {
  return operations.map(operationText).join("; ");
}

function dateText(date: Date | null): string | null {
  if (date === null) {
    return null;
  }

  return DATE_FORMAT.format(date);
}

function emptyToNull(value: string | null): string | null {
  if (value === null || value.trim() === "") {
    return null;
  }

  return value;
}

function displayValue(value: string | number | boolean | null): string | null {
  if (value === null || value === "") {
    return null;
  }

  if (typeof value === "boolean") {
    return value ? "igen" : "nem";
  }

  return truncate(String(value));
}

export function promotionSnapshot(promotion: PromotionSource): PromotionSnapshot {
  return {
    name: promotion.translations.find((t) => t.languageCode === "hu")?.name ?? null,
    enabled: promotion.enabled,
    couponCode: emptyToNull(promotion.couponCode),
    startsAt: dateText(promotion.startsAt),
    endsAt: dateText(promotion.endsAt),
    usageLimit: promotion.usageLimit,
    perCustomerUsageLimit: promotion.perCustomerUsageLimit,
    conditions: operationsText(promotion.conditions),
    actions: operationsText(promotion.actions),
  };
}

export function promotionAuditType(snapshot: PromotionSnapshot): NonSetPromotionAuditType {
  if (snapshot.couponCode === null) {
    return "other-promotion";
  }

  return "coupon-promotion";
}

/** The promotion's name, with its coupon code when it has one. */
export function promotionSummary(snapshot: PromotionSnapshot): string | null {
  if (snapshot.couponCode === null) {
    return snapshot.name;
  }

  if (snapshot.name === null) {
    return snapshot.couponCode;
  }

  return `${snapshot.name} (${snapshot.couponCode})`;
}

export function promotionDetails(
  before: PromotionSnapshot,
  after: PromotionSnapshot
): AuditDetail[] {
  return LABELS.flatMap(([key, field]) => {
    const from = displayValue(before[key]);
    const to = displayValue(after[key]);

    if (from === to) {
      return [];
    }

    return [{ field, from, to }];
  });
}
