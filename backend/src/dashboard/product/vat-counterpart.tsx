/**
 * The price inputs' VAT counterpart line (ADR 0022 M10/M11): a muted companion
 * under each storefront price input showing the other side of the VAT, the way
 * Vendure's native variant editor shows "Ár" plus its gross line. The rate is
 * the edited storefront's channel effective rate (vat-rate.ts) — one admin-API
 * query fetched once per dashboard session and cached module-level; while it
 * is loading, fails or cannot resolve the line stays hidden, never guessed.
 *
 * Type-checked by src/dashboard/tsconfig.json (`check:dashboard`); at build
 * time the dashboard's vite pipeline bundles this file. The typed graphql
 * documents come from the backend's generated schema (src/gql).
 */
import { useEffect, useState, type ReactElement } from "react";
import { api } from "@vendure/dashboard";
import { formatMoney, withVatAt, withoutVat } from "../../shared/currency";
import { STOREFRONTS, type StorefrontCode } from "../../shared/storefront";
import { graphql, type ResultOf } from "@/gql";
import { parseMoneyInput } from "./product-definition-editor";
import { STOREFRONT_AUTHORED_SIDE, storefrontVatPercent } from "./vat-rate";

const storefrontVatRatesQuery = graphql(`
  query StorefrontVatRates {
    channels {
      items {
        code
        defaultTaxZone {
          id
        }
        customFields {
          vatMode
        }
      }
    }
    taxRates {
      items {
        value
        enabled
        zone {
          id
        }
        category {
          name
        }
      }
    }
  }
`);

type VatRatesData = ResultOf<typeof storefrontVatRatesQuery>;

let vatRatesCache: Promise<VatRatesData> | undefined;

function vatRates(): Promise<VatRatesData> {
  vatRatesCache ??= api.query(storefrontVatRatesQuery).catch((error: unknown) => {
    vatRatesCache = undefined;
    throw error;
  });

  return vatRatesCache;
}

/** The edited storefront's channel effective VAT percent, or null while the
 * rates are loading or cannot be resolved — the counterpart line stays hidden
 * for null. */
export function useStorefrontVatPercent(storefront: StorefrontCode | null): number | null {
  const [percent, setPercent] = useState<number | null>(null);

  useEffect(() => {
    if (storefront === null) {
      return;
    }

    let current = true;

    vatRates()
      .then((data) => {
        if (current) {
          setPercent(storefrontVatPercent(data.channels.items, data.taxRates.items, storefront));
        }
      })
      .catch(() => {
        if (current) {
          setPercent(null);
        }
      });

    return () => {
      current = false;
    };
  }, [storefront]);

  return percent;
}

const vatPercentFormat = new Intl.NumberFormat("hu-HU", { maximumFractionDigits: 2 });

/** The other side of the VAT for the text typed into a storefront price
 * input: "Nettó (X% ÁFA): …" under a gross-authoring input, "Bruttó …" under
 * a net-authoring one, hidden while the text is empty, unparseable or the
 * rate is unknown. */
export function VatCounterpart({
  storefront,
  percent,
  text,
}: {
  storefront: StorefrontCode;
  percent: number | null;
  text: string;
}): ReactElement | null {
  if (percent === null) {
    return null;
  }

  const minor = parseMoneyInput(text, STOREFRONTS[storefront].currencyCode);

  if (minor === null) {
    return null;
  }

  const currencyCode = STOREFRONTS[storefront].currencyCode;
  const authored = STOREFRONT_AUTHORED_SIDE[storefront];
  const counterpart = authored === "gross" ? withoutVat(minor, percent) : withVatAt(minor, percent);
  const label = authored === "gross" ? "Nettó" : "Bruttó";

  if (counterpart === 0) {
    return null;
  }

  return (
    <span aria-hidden className="text-muted-foreground text-xs">
      {`${label} (${vatPercentFormat.format(percent)}% ÁFA): ${formatMoney(counterpart, currencyCode, "hu-HU")}`}
    </span>
  );
}
