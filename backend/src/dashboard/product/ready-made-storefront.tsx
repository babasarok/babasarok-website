/**
 * The ready-made products' storefront card in the product page's side column
 * (ADR 0023 decision 5, ready-made part), where it replaces the stock channels
 * card — generic channel assignment with a price factor cannot express
 * owner-set per-variant prices. It is the one place ready-made prices are set:
 * every storefront lists its membership — "nem szerepel az áruházban",
 * "N változat nincs az áruházban" or the current per-variant prices — and
 * hosts three dialogs. "Hozzáadás" assigns the product and its missing
 * variants with typed prices, HU and EUR alike (products are created in the
 * default channel and reach a storefront only from here); "Árak módosítása"
 * edits the assigned variants' prices — both are one server call writing the
 * storefront channel's price rows, working from any dashboard channel (ADR
 * 0025); "Eltávolítás" takes the product out. The storefront names and currencies
 * come from the shared storefront record; definition products never see this
 * card (their prices are the sync's business — the editor's).
 *
 * Type-checked by src/dashboard/tsconfig.json (`check:dashboard`); at build
 * time the dashboard's vite pipeline bundles this file. The typed graphql
 * documents come from the backend's generated schema (src/gql).
 */
import { useEffect, useState, type ReactElement, type ReactNode } from "react";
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
import { entityIdOf, loadedEntityOf } from "./page-context";
import { RemoveFromStorefrontDialog, type StorefrontMembership } from "./storefront-removal";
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

const setStorefrontPricesMutation = graphql(`
  mutation SetStorefrontPrices($input: SetStorefrontPricesInput!) {
    setStorefrontPrices(input: $input) {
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

export function ReadyMadeStorefrontBlock({ context }: { context: PageContextValue }): ReactElement {
  const productId = entityIdOf(context);
  const loadedEntity = loadedEntityOf(context);
  const [memberships, setMemberships] = useState<StorefrontMembership[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [adding, setAdding] = useState<StorefrontMembership | null>(null);
  const [editing, setEditing] = useState<StorefrontMembership | null>(null);
  const [removing, setRemoving] = useState<StorefrontRecord | null>(null);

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
  }, [productId, loadedEntity]);

  if (productId === null) {
    return <></>;
  }

  if (loadError !== null) {
    return <ErrorNotice message={loadError} />;
  }

  if (memberships === null) {
    return <></>;
  }

  function applyMembership(next: StorefrontMembership): void {
    setMemberships((current) =>
      current === null
        ? null
        : current.map((entry) => (entry.storefrontCode === next.storefrontCode ? next : entry))
    );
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
          onEditPrices={() => {
            setEditing(membership);
          }}
          onRemove={(storefront) => {
            setRemoving(storefront);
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
            applyMembership(next);
            setAdding(null);
            toast.success("Hozzáadva az áruházhoz.");
          }}
        />
      )}
      {editing !== null && (
        <EditStorefrontPricesDialog
          productId={productId}
          membership={editing}
          onClose={() => {
            setEditing(null);
          }}
          onSaved={(next) => {
            applyMembership(next);
            setEditing(null);
            toast.success("Árak mentve.");
          }}
        />
      )}
      {removing !== null && (
        <RemoveFromStorefrontDialog
          productId={productId}
          storefrontCode={removing.code}
          storefrontName={removing.name}
          pricesGoWithIt
          onClose={() => {
            setRemoving(null);
          }}
          onRemoved={(next) => {
            applyMembership(next);
            setRemoving(null);
            toast.success("Eltávolítva az áruházból.");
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

function assignedVariants(membership: StorefrontMembership): StorefrontMembership["variants"] {
  return membership.variants.filter((variant) => variant.assigned);
}

function StorefrontRow({
  membership,
  onAdd,
  onEditPrices,
  onRemove,
}: {
  membership: StorefrontMembership;
  onAdd: () => void;
  onEditPrices: () => void;
  onRemove: (storefront: StorefrontRecord) => void;
}): ReactElement {
  const storefront = storefrontOf(membership);

  if (storefront === null) {
    return <></>;
  }

  const missing = missingVariants(membership);
  const assigned = assignedVariants(membership);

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
        <div className="flex flex-wrap items-center justify-end gap-2">
          {assigned.length > 0 && (
            <Button type="button" variant="outline" onClick={onEditPrices}>
              Árak módosítása…
            </Button>
          )}
          <Button type="button" variant="outline" onClick={onAdd}>
            Hozzáadás…
          </Button>
          {membership.productAssigned && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onRemove(storefront);
              }}
            >
              Eltávolítás…
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1" data-testid="storefront-row">
      <div className="flex items-center justify-between gap-4">
        <span className="font-medium">{storefront.name}-áruház</span>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {assigned.length > 0 && (
            <Button type="button" variant="outline" onClick={onEditPrices}>
              Árak módosítása…
            </Button>
          )}
          {membership.productAssigned && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onRemove(storefront);
              }}
            >
              Eltávolítás…
            </Button>
          )}
        </div>
      </div>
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

function StorefrontDialog({
  title,
  description,
  error,
  pending,
  saveLabel,
  saveEnabled,
  onCancel,
  onSave,
  children,
}: {
  title: string;
  description: string;
  error: string | null;
  pending: boolean;
  saveLabel: string;
  saveEnabled: boolean;
  onCancel: () => void;
  onSave: () => void;
  children: ReactNode;
}): ReactElement {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onCancel();
        }
      }}
    >
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">{children}</div>
        {error !== null && <ErrorNotice message={error} />}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
            Mégse
          </Button>
          <Button type="button" onClick={onSave} disabled={pending || !saveEnabled}>
            {saveLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function VariantRow({
  variant,
  children,
}: {
  variant: { name: string; sku: string };
  children: ReactNode;
}): ReactElement {
  return (
    <div className="flex items-center justify-between gap-4">
      <span>
        {variant.name || variant.sku}
        <span className="text-sm text-gray-600"> ({variant.sku})</span>
      </span>
      {children}
    </div>
  );
}

function PriceField({
  text,
  currencyLabel,
  currencyCode,
  storefrontCode,
  percent,
  onText,
}: {
  text: string;
  currencyLabel: string;
  currencyCode: string;
  storefrontCode: StorefrontCode;
  percent: number | null;
  onText: (text: string) => void;
}): ReactElement {
  return (
    <label className="flex items-center gap-2 text-sm">
      <span>Ár ({currencyLabel})</span>
      <span className="flex flex-col items-end">
        <PriceInput
          text={text}
          currencyCode={currencyCode}
          counterpart={<VatCounterpart storefront={storefrontCode} percent={percent} text={text} />}
          onText={onText}
        />
      </span>
    </label>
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

  function savePayload(): Array<{ variantId: string; price: number }> | null {
    const prices: Array<{ variantId: string; price: number }> = [];

    for (const entry of typed) {
      if (entry.price === null) {
        return null;
      }

      prices.push({ variantId: entry.variantId, price: entry.price });
    }

    return prices;
  }

  async function save(): Promise<void> {
    const prices = savePayload();

    if (prices === null) {
      return;
    }

    setPending(true);
    setError(null);

    try {
      const result = await api.query(addProductToStorefrontMutation, {
        input: { productId, storefrontCode: membership.storefrontCode, prices },
      });

      onSaved(result.addProductToStorefront);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
      setPending(false);
    }
  }

  return (
    <StorefrontDialog
      title={`Hozzáadás a(z) ${storefront.name} áruházhoz`}
      description="Minden hiányzó változathoz adj meg árat — a termék a megadott áron kel el az áruházban."
      error={error}
      pending={pending}
      saveLabel="Hozzáadás"
      saveEnabled={complete}
      onCancel={onClose}
      onSave={() => {
        void save();
      }}
    >
      {membership.variants.map((variant) => (
        <VariantRow key={variant.variantId} variant={variant}>
          {variant.assigned ? (
            <span className="text-sm text-gray-600">
              már az áruházban
              {variant.price === null
                ? ""
                : ` — ${formatMoney(variant.price, storefront.currencyCode, "hu-HU")}`}
            </span>
          ) : (
            <PriceField
              text={texts[variant.variantId] ?? ""}
              currencyLabel={currencyLabel}
              currencyCode={storefront.currencyCode}
              storefrontCode={storefront.code}
              percent={percent}
              onText={(text) => {
                setTexts((current) => ({ ...current, [variant.variantId]: text }));
              }}
            />
          )}
        </VariantRow>
      ))}
    </StorefrontDialog>
  );
}

function EditStorefrontPricesDialog({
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
  const storefront = storefrontOf(membership);
  const storefrontCode = isStorefrontCode(membership.storefrontCode)
    ? membership.storefrontCode
    : null;
  const percent = useStorefrontVatPercent(storefrontCode);
  const [texts, setTexts] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      assignedVariants(membership).map((variant) => [
        variant.variantId,
        variant.price === null || storefront === null
          ? ""
          : formatDefinitionMoneyInput(variant.price, storefront.currencyCode),
      ])
    )
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (storefront === null) {
    return <></>;
  }

  const currencyLabel = formatCurrencyName(storefront.currencyCode, "symbol");
  const edited = assignedVariants(membership).map((variant) => ({
    variantId: variant.variantId,
    current: variant.price,
    price: parseMoneyInput(texts[variant.variantId] ?? "", storefront.currencyCode),
  }));
  const valid = edited.every((entry) => entry.price !== null);
  const changed = edited.some((entry) => entry.price !== null && entry.price !== entry.current);

  function savePayload(): Array<{ variantId: string; price: number }> | null {
    const prices: Array<{ variantId: string; price: number }> = [];

    for (const entry of edited) {
      if (entry.price === null) {
        return null;
      }

      if (entry.price !== entry.current) {
        prices.push({ variantId: entry.variantId, price: entry.price });
      }
    }

    return prices.length > 0 ? prices : null;
  }

  async function save(): Promise<void> {
    const prices = savePayload();

    if (prices === null) {
      return;
    }

    setPending(true);
    setError(null);

    try {
      const result = await api.query(setStorefrontPricesMutation, {
        input: { productId, storefrontCode: membership.storefrontCode, prices },
      });

      onSaved(result.setStorefrontPrices);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
      setPending(false);
    }
  }

  return (
    <StorefrontDialog
      title={`Árak módosítása a(z) ${storefront.name} áruházban`}
      description="A módosított árak a változatok mentésekor az áruház eladási árai lesznek."
      error={error}
      pending={pending}
      saveLabel="Mentés"
      saveEnabled={valid && changed}
      onCancel={onClose}
      onSave={() => {
        void save();
      }}
    >
      {assignedVariants(membership).map((variant) => (
        <VariantRow key={variant.variantId} variant={variant}>
          <PriceField
            text={texts[variant.variantId] ?? ""}
            currencyLabel={currencyLabel}
            currencyCode={storefront.currencyCode}
            storefrontCode={storefront.code}
            percent={percent}
            onText={(text) => {
              setTexts((current) => ({ ...current, [variant.variantId]: text }));
            }}
          />
        </VariantRow>
      ))}
    </StorefrontDialog>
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
