/**
 * The ready-made products' storefront card in the product page's side column
 * (ADR 0023 decision 5, ready-made part), where it replaces the stock channels
 * card — generic channel assignment with a price factor cannot express
 * owner-set per-variant prices. Per storefront it reports the membership —
 * "nem szerepel az áruházban", "N változat nincs az áruházban" or the current
 * per-variant prices — and hosts the "Add to <storefront>" dialog, whose save
 * is one server call assigning the product and its missing variants and
 * writing the typed prices in the storefront's currency. The storefront names
 * and currencies come from the shared storefront record; definition products
 * never see this card (their prices are the sync's business — the editor's).
 *
 * Type-checked by src/dashboard/tsconfig.json (`check:dashboard`); at build
 * time the dashboard's vite pipeline bundles this file. The typed graphql
 * documents come from the backend's generated schema (src/gql).
 */
import { useEffect, useState, type ReactElement } from "react";
import {
  api,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  toast,
} from "@vendure/dashboard";
import type { PageContextValue } from "@vendure/dashboard";
import { formatMoney } from "../../shared/currency";
import { STOREFRONTS, isStorefrontCode, type StorefrontCode } from "../../shared/storefront";
import { graphql } from "@/gql";
import { useLocalFormat } from "@/vdb/hooks/use-local-format.js";
import { ErrorNotice } from "../shared";
import { entityIdOf } from "./page-context";
import { formatDefinitionMoneyInput, parseMoneyInput } from "./product-definition-editor";
import { useStorefrontVatPercent, VatCounterpart } from "./vat-counterpart";

const storefrontMembershipsQuery = graphql(`
  query ReadyMadeStorefrontMemberships($productId: ID!) {
    storefrontMemberships(productId: $productId) {
      storefrontCode
      productAssigned
      variants {
        variantId
        name
        sku
        assigned
        price
      }
    }
  }
`);

const addProductToStorefrontMutation = graphql(`
  mutation AddProductToStorefront($input: AddProductToStorefrontInput!) {
    addProductToStorefront(input: $input) {
      storefrontCode
      productAssigned
      variants {
        variantId
        name
        sku
        assigned
        price
      }
    }
  }
`);

interface StorefrontMembership {
  storefrontCode: string;
  productAssigned: boolean;
  variants: Array<{
    variantId: string;
    name: string;
    sku: string;
    assigned: boolean;
    price: number | null;
  }>;
}

export function ReadyMadeStorefrontBlock({ context }: { context: PageContextValue }): ReactElement {
  const productId = entityIdOf(context);
  const [memberships, setMemberships] = useState<StorefrontMembership[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [adding, setAdding] = useState<StorefrontMembership | null>(null);

  useEffect(() => {
    if (productId === null) {
      setMemberships(null);
      setLoadError(null);
      return;
    }

    let current = true;

    api
      .query(storefrontMembershipsQuery, { productId })
      .then((result) => {
        if (current) {
          setMemberships(result.storefrontMemberships);
        }
      })
      .catch((err: unknown) => {
        if (current) {
          setLoadError(err instanceof Error ? err.message : String(err));
        }
      });

    return () => {
      current = false;
    };
  }, [productId]);

  if (productId === null) {
    return <></>;
  }

  if (loadError !== null) {
    return <ErrorNotice message={loadError} />;
  }

  if (memberships === null) {
    return <></>;
  }

  return (
    <div className="flex flex-col gap-3">
      {memberships.map((membership) => (
        <StorefrontRow
          key={membership.storefrontCode}
          membership={membership}
          onAdd={() => {
            setAdding(membership);
          }}
        />
      ))}
      {adding !== null && (
        <AddToStorefrontDialog
          productId={productId}
          membership={adding}
          onClose={() => {
            setAdding(null);
          }}
          onSaved={(next) => {
            setMemberships((current) =>
              current === null
                ? null
                : current.map((entry) =>
                    entry.storefrontCode === next.storefrontCode ? next : entry
                  )
            );
            setAdding(null);
            toast.success("Hozzáadva az áruházhoz.");
          }}
        />
      )}
    </div>
  );
}

interface StorefrontRecord {
  code: StorefrontCode;
  name: string;
  currencyCode: string;
}

function storefrontOf(membership: StorefrontMembership): StorefrontRecord | null {
  if (!isStorefrontCode(membership.storefrontCode)) {
    return null;
  }

  const record = STOREFRONTS[membership.storefrontCode];

  return {
    code: membership.storefrontCode,
    name: record.name,
    currencyCode: record.currencyCode,
  };
}

function missingVariants(membership: StorefrontMembership): StorefrontMembership["variants"] {
  return membership.variants.filter((variant) => !variant.assigned);
}

function StorefrontRow({
  membership,
  onAdd,
}: {
  membership: StorefrontMembership;
  onAdd: () => void;
}): ReactElement {
  const storefront = storefrontOf(membership);

  if (storefront === null) {
    return <></>;
  }

  const missing = missingVariants(membership);

  if (missing.length > 0) {
    return (
      <div className="flex items-center justify-between gap-4" data-testid="storefront-row">
        <span>
          <span className="font-medium">{storefront.name}-áruház</span>
          <span className="text-sm text-gray-600">
            {" "}
            —{" "}
            {membership.productAssigned
              ? `${missing.length} változat nincs az áruházban`
              : "nem szerepel az áruházban"}
          </span>
        </span>
        <Button type="button" variant="outline" onClick={onAdd}>
          Hozzáadás…
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1" data-testid="storefront-row">
      <span className="font-medium">{storefront.name}-áruház</span>
      <ul className="text-sm text-gray-600">
        {membership.variants.map((variant) => (
          <li key={variant.variantId}>
            {variant.name || variant.sku} —{" "}
            {variant.price === null
              ? "nincs ára"
              : formatMoney(variant.price, storefront.currencyCode, "hu-HU")}
          </li>
        ))}
      </ul>
    </div>
  );
}

function AddToStorefrontDialog({
  productId,
  membership,
  onClose,
  onSaved,
}: {
  productId: string;
  membership: StorefrontMembership;
  onClose: () => void;
  onSaved: (next: StorefrontMembership) => void;
}): ReactElement {
  const { formatCurrencyName } = useLocalFormat();
  const storefrontCode = isStorefrontCode(membership.storefrontCode)
    ? membership.storefrontCode
    : null;
  const percent = useStorefrontVatPercent(storefrontCode);
  const [texts, setTexts] = useState<Record<string, string>>(() =>
    Object.fromEntries(missingVariants(membership).map((variant) => [variant.variantId, ""]))
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const storefront = storefrontOf(membership);

  if (storefront === null) {
    return <></>;
  }

  const currencyLabel = formatCurrencyName(storefront.currencyCode, "symbol");
  const typed = missingVariants(membership).map((variant) => ({
    variantId: variant.variantId,
    price: parseMoneyInput(texts[variant.variantId] ?? "", storefront.currencyCode),
  }));
  const complete = typed.every((entry) => entry.price !== null);

  function savePayload(): {
    productId: string;
    storefrontCode: string;
    prices: Array<{ variantId: string; price: number }>;
  } | null {
    const prices: Array<{ variantId: string; price: number }> = [];

    for (const entry of typed) {
      if (entry.price === null) {
        return null;
      }

      prices.push({ variantId: entry.variantId, price: entry.price });
    }

    return { productId, storefrontCode: membership.storefrontCode, prices };
  }

  async function save(): Promise<void> {
    const payload = savePayload();

    if (payload === null) {
      return;
    }

    setPending(true);
    setError(null);

    try {
      const result = await api.query(addProductToStorefrontMutation, { input: payload });

      onSaved(result.addProductToStorefront);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
      setPending(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>Hozzáadás a(z) {storefront.name} áruházhoz</DialogTitle>
          <DialogDescription>
            Minden hiányzó változathoz adj meg árat — a termék a megadott áron kel el az áruházban.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          {membership.variants.map((variant) => (
            <div key={variant.variantId} className="flex items-center justify-between gap-4">
              <span>
                {variant.name || variant.sku}
                <span className="text-sm text-gray-600"> ({variant.sku})</span>
              </span>
              {variant.assigned ? (
                <span className="text-sm text-gray-600">
                  már az áruházban
                  {variant.price === null
                    ? ""
                    : ` — ${formatMoney(variant.price, storefront.currencyCode, "hu-HU")}`}
                </span>
              ) : (
                <label className="flex items-center gap-2 text-sm">
                  <span>Ár ({currencyLabel})</span>
                  <span className="flex flex-col items-end">
                    <PriceInput
                      text={texts[variant.variantId] ?? ""}
                      currencyCode={storefront.currencyCode}
                      counterpart={
                        <VatCounterpart
                          storefront={storefront.code}
                          percent={percent}
                          text={texts[variant.variantId] ?? ""}
                        />
                      }
                      onText={(text) => {
                        setTexts((current) => ({ ...current, [variant.variantId]: text }));
                      }}
                    />
                  </span>
                </label>
              )}
            </div>
          ))}
        </div>
        {error !== null && <ErrorNotice message={error} />}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            Mégse
          </Button>
          <Button type="button" onClick={() => void save()} disabled={pending || !complete}>
            Hozzáadás
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The M5 currency input pattern: free typing with Hungarian comma decimals,
 * committed on blur — a valid value re-renders in the currency's digits, with
 * the typed amount's other VAT side underneath (VatCounterpart). */
function PriceInput({
  text,
  currencyCode,
  counterpart,
  onText,
}: {
  text: string;
  currencyCode: string;
  counterpart: ReactElement | null;
  onText: (text: string) => void;
}): ReactElement {
  return (
    <>
      <Input
        type="text"
        inputMode="decimal"
        className="w-28 text-right"
        value={text}
        placeholder="0,00"
        onChange={(e) => {
          onText(e.target.value);
        }}
        onBlur={() => {
          const minor = parseMoneyInput(text, currencyCode);

          if (minor !== null) {
            onText(formatDefinitionMoneyInput(minor, currencyCode));
          }
        }}
      />
      {counterpart}
    </>
  );
}
