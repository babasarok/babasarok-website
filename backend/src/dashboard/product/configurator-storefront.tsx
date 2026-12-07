/**
 * The configurator products' storefront card in the product page's side column
 * (ADR 0022 decision 9, ADR 0025): every storefront, HU and EUR alike, is a
 * row, and membership is the owner's act — Hozzáadás places the product into
 * the storefront at the definition's own prices there, and stays disabled
 * with the missing amounts named while that pricing is incomplete;
 * Eltávolítás takes it out. The sync keeps the membership alone and only
 * rewrites the price rows of the storefronts the product is in. Membership
 * state comes from the same
 * storefrontMemberships query the ready-made card reads (its service path is
 * product-kind-agnostic); the definition's stored JSON comes from the
 * productDefinition query the editor uses.
 *
 * Type-checked by src/dashboard/tsconfig.json (`check:dashboard`); at build
 * time the dashboard's vite pipeline bundles this file. The typed graphql
 * documents come from the backend's generated schema (src/gql).
 */
import { useEffect, useState, type ReactElement } from "react";
import { api, Button, toast } from "@vendure/dashboard";
import type { PageContextValue } from "@vendure/dashboard";
import {
  missingStorefrontPriceItems,
  missingStorefrontPrices,
  StoredProductDefinitionSchema,
  type StoredProductDefinition,
} from "../../shared/product-definition/index";
import { STOREFRONTS, isStorefrontCode, type StorefrontCode } from "../../shared/storefront";
import { formatMoney } from "../../shared/currency";
import { graphql } from "@/gql";
import { ErrorNotice } from "../shared";
import { definitionIdOf, entityIdOf, loadedEntityOf } from "./page-context";
import { useConfiguratorSavedRevision } from "./product-definition-save-store";
import { RemoveFromStorefrontDialog, type StorefrontMembership } from "./storefront-removal";

const membershipsQuery = graphql(`
  query ConfiguratorStorefrontMemberships($productId: ID!) {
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

const definitionQuery = graphql(`
  query ConfiguratorStorefrontDefinition($productId: String!) {
    productDefinition(productId: $productId) {
      definition
    }
  }
`);

const assignConfiguratorMutation = graphql(`
  mutation AssignConfiguratorToStorefront($input: ProductStorefrontInput!) {
    assignConfiguratorToStorefront(input: $input) {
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

interface StorefrontRowState {
  code: StorefrontCode;
  membership: StorefrontMembership;
  missingItems: string[];
}

export function ConfiguratorStorefrontBlock({
  context,
}: {
  context: PageContextValue;
}): ReactElement {
  const productId = entityIdOf(context);
  const definitionId = definitionIdOf(context);
  const loadedEntity = loadedEntityOf(context);
  const savedRevision = useConfiguratorSavedRevision(definitionId);
  const [rows, setRows] = useState<StorefrontRowState[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<StorefrontCode | null>(null);

  useEffect(() => {
    if (productId === null || definitionId === null) {
      setRows(null);
      setLoadError(null);
      return;
    }

    let current = true;

    void Promise.all([
      api.query(membershipsQuery, { productId }),
      api.query(definitionQuery, { productId: definitionId }),
    ])
      .then(([memberships, definitionResult]) => {
        if (!current || definitionResult.productDefinition === null) {
          return;
        }

        const stored = StoredProductDefinitionSchema.parse(
          definitionResult.productDefinition.definition
        );

        setRows(
          memberships.storefrontMemberships.flatMap((membership) => {
            if (!isStorefrontCode(membership.storefrontCode)) {
              return [];
            }

            return [
              {
                code: membership.storefrontCode,
                membership,
                missingItems: missingPriceItems(stored, membership.storefrontCode),
              },
            ];
          })
        );
      })
      .catch((err: unknown) => {
        if (current) {
          setLoadError(err instanceof Error ? err.message : String(err));
        }
      });

    return () => {
      current = false;
    };
  }, [productId, definitionId, loadedEntity, savedRevision]);

  if (loadError !== null) {
    return <ErrorNotice message={loadError} />;
  }

  if (productId === null || rows === null) {
    return <></>;
  }

  function applyMembership(next: StorefrontMembership): void {
    setRows((current) =>
      current === null
        ? null
        : current.map((row) =>
            row.code === next.storefrontCode ? { ...row, membership: next } : row
          )
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {rows.map((row) => (
        <ConfiguratorStorefrontRow
          key={row.code}
          productId={productId}
          row={row}
          onAssigned={applyMembership}
          onRemove={() => {
            setRemoving(row.code);
          }}
        />
      ))}
      {removing !== null && (
        <RemoveFromStorefrontDialog
          productId={productId}
          storefrontCode={removing}
          storefrontName={STOREFRONTS[removing].name}
          pricesGoWithIt={false}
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

function missingPriceItems(stored: StoredProductDefinition, code: StorefrontCode): string[] {
  if (code === "hu") {
    return [];
  }

  const missing = missingStorefrontPrices(stored, code);

  if (missing === null) {
    return [];
  }

  return missingStorefrontPriceItems(stored, missing);
}

function ConfiguratorStorefrontRow({
  productId,
  row,
  onAssigned,
  onRemove,
}: {
  productId: string;
  row: StorefrontRowState;
  onAssigned: (next: StorefrontMembership) => void;
  onRemove: () => void;
}): ReactElement {
  const [pending, setPending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const storefront = STOREFRONTS[row.code];
  const price = row.membership.variants.at(0)?.price ?? null;

  async function assign(): Promise<void> {
    setPending(true);
    setActionError(null);

    try {
      const result = await api.query(assignConfiguratorMutation, {
        input: { productId, storefrontCode: row.code },
      });

      onAssigned(result.assignConfiguratorToStorefront);
      toast.success("Hozzáadva az áruházhoz.");
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }

  if (row.membership.productAssigned) {
    return (
      <div className="flex flex-col gap-1" data-testid="configurator-storefront-row">
        <div className="flex items-center justify-between gap-4">
          <span>
            <span className="font-medium">{storefront.name}-áruház</span>
            <span className="text-sm text-gray-600">
              {" "}
              —{" "}
              {price === null ? "nincs ára" : formatMoney(price, storefront.currencyCode, "hu-HU")}
            </span>
          </span>
          <Button type="button" variant="outline" onClick={onRemove}>
            Eltávolítás…
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1" data-testid="configurator-storefront-row">
      <div className="flex items-center justify-between gap-4">
        <span>
          <span className="font-medium">{storefront.name}-áruház</span>
          <span className="text-sm text-gray-600"> — nem szerepel az áruházban</span>
        </span>
        <Button
          type="button"
          variant="outline"
          disabled={pending || row.missingItems.length > 0}
          onClick={() => void assign()}
        >
          Hozzáadás
        </Button>
      </div>
      {row.missingItems.length > 0 && (
        <p className="text-sm text-gray-600" data-testid="configurator-storefront-missing">
          {row.missingItems.length} hiányzó {storefront.currencyCode} ár:{" "}
          {row.missingItems.join("; ")}
        </p>
      )}
      {actionError !== null && <ErrorNotice message={actionError} />}
    </div>
  );
}
