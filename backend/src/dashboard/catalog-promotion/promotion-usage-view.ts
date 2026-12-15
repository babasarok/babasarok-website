export interface UsageSummaryView {
  countLabel: string;
  remainingLabel: string;
  exhausted: boolean;
}

const ORDER_STATE_LABELS: Record<string, string> = {
  ArrangingPayment: "Fizetésre vár",
  PaymentAuthorized: "Fizetés jóváhagyva",
  PaymentSettled: "Fizetve",
  DepositPaid: "Előleg befizetve",
  PartiallyShipped: "Részben feladva",
  Shipped: "Feladva",
  PartiallyDelivered: "Részben kézbesítve",
  Delivered: "Kézbesítve",
  Modifying: "Módosítás alatt",
  ArrangingAdditionalPayment: "Kiegészítő fizetésre vár",
  Returned: "Visszaküldve",
  Cancelled: "Törölve",
};

export function orderStateLabel(state: string): string {
  return ORDER_STATE_LABELS[state] ?? state;
}

export function formatUsageSummary(
  usedCount: number,
  usageLimit: number | null | undefined
): UsageSummaryView {
  if (usageLimit == null) {
    return {
      countLabel: `${usedCount}`,
      remainingLabel: "Korlátlan",
      exhausted: false,
    };
  }

  const remaining = Math.max(0, usageLimit - usedCount);

  return {
    countLabel: `${usedCount} / ${usageLimit}`,
    remainingLabel: remaining === 0 ? "Kimerült" : `Még ${remaining} felhasználható`,
    exhausted: remaining === 0,
  };
}
