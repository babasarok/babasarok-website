/**
 * The configurator products' storefront card in the product page's side column
 * (ADR 0022 decision 9, revised 2026-12-05): assignment is the owner's act —
 * the Hozzáadás button places the fully priced definition's product into the
 * EUR storefront at the definition's own EUR prices, and stays disabled with
 * the missing amounts named while the pricing is incomplete; Eltávolítás is
 * always available. The sync keeps the membership alone and only rewrites the
 * EUR price row while assigned. Membership state comes from the same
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
} from "../../shared/product-definition/index";
import { STOREFRONTS } from "../../shared/storefront";
import { formatMoney } from "../../shared/currency";
import { graphql } from "@/gql";
import { ErrorNotice } from "../shared";
import { definitionIdOf, entityIdOf } from "./page-context";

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
  mutation AssignConfiguratorToStorefront($input: ConfiguratorStorefrontInput!) {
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

const removeConfiguratorMutation = graphql(`
  mutation RemoveConfiguratorFromStorefront($input: ConfiguratorStorefrontInput!) {
    removeConfiguratorFromStorefront(input: $input) {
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

interface CardState {
  membership: StorefrontMembership | null;
  missingItems: string[];
}

export function ConfiguratorStorefrontBlock({
  context,
}: {
  context: PageContextValue;
}): ReactElement {
  const productId = entityIdOf(context);
  const definitionId = definitionIdOf(context);
  const [card, setCard] = useState<CardState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (productId === null || definitionId === null) {
      setCard(null);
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
        const missing = missingStorefrontPrices(stored, "eur");

        setCard({
          membership:
            memberships.storefrontMemberships.find((entry) => entry.storefrontCode === "eur") ??
            null,
          missingItems: missing === null ? [] : missingStorefrontPriceItems(stored, missing),
        });
      })
      .catch((err: unknown) => {
        if (current) {
          setLoadError(err instanceof Error ? err.message : String(err));
        }
      });

    return () => {
      current = false;
    };
  }, [productId, definitionId]);

  if (loadError !== null) {
    return <ErrorNotice message={loadError} />;
  }

  const membership = card?.membership ?? null;

  if (membership === null) {
    return <></>;
  }

  async function runMutation(
    query: Promise<StorefrontMembership>,
    successMessage: string
  ): Promise<StorefrontMembership | null> {
    setPending(true);
    setActionError(null);

    try {
      const result = await query;

      toast.success(successMessage);
      return result;
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setPending(false);
    }
  }

  async function assign(): Promise<void> {
    const current = card?.membership ?? null;

    if (productId === null || current === null) {
      return;
    }

    const next = await runMutation(
      api
        .query(assignConfiguratorMutation, {
          input: { productId, storefrontCode: current.storefrontCode },
        })
        .then((result) => result.assignConfiguratorToStorefront),
      "Hozzáadva az áruházhoz."
    );

    if (next !== null && card !== null) {
      setCard({ ...card, membership: next });
    }
  }

  async function remove(): Promise<void> {
    const current = card?.membership ?? null;

    if (productId === null || current === null) {
      return;
    }

    const next = await runMutation(
      api
        .query(removeConfiguratorMutation, {
          input: { productId, storefrontCode: current.storefrontCode },
        })
        .then((result) => result.removeConfiguratorFromStorefront),
      "Eltávolítva az áruházból."
    );

    if (next !== null && card !== null) {
      setCard({ ...card, membership: next });
    }
  }

  const price = membership.variants.at(0)?.price ?? null;

  if (membership.productAssigned) {
    return (
      <div className="flex flex-col gap-1" data-testid="configurator-storefront-row">
        <div className="flex items-center justify-between gap-4">
          <span>
            <span className="font-medium">{STOREFRONTS.eur.name}-áruház</span>
            <span className="text-sm text-gray-600">
              {" "}
              —{" "}
              {price === null
                ? "nincs ára"
                : formatMoney(price, STOREFRONTS.eur.currencyCode, "hu-HU")}
            </span>
          </span>
          <Button type="button" variant="outline" disabled={pending} onClick={() => void remove()}>
            Eltávolítás
          </Button>
        </div>
        {actionError !== null && <ErrorNotice message={actionError} />}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1" data-testid="configurator-storefront-row">
      <div className="flex items-center justify-between gap-4">
        <span>
          <span className="font-medium">{STOREFRONTS.eur.name}-áruház</span>
          <span className="text-sm text-gray-600"> — nem szerepel az áruházban</span>
        </span>
        <Button
          type="button"
          variant="outline"
          disabled={pending || card === null || card.missingItems.length > 0}
          onClick={() => void assign()}
        >
          Hozzáadás
        </Button>
      </div>
      {card !== null && card.missingItems.length > 0 && (
        <p className="text-sm text-gray-600" data-testid="configurator-storefront-missing">
          {card.missingItems.length} hiányzó EUR ár: {card.missingItems.join("; ")}
        </p>
      )}
      {actionError !== null && <ErrorNotice message={actionError} />}
    </div>
  );
}
