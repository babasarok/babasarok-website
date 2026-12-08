/**
 * Taking a product out of a storefront, shared by the ready-made and the
 * configurator storefront cards (ADR 0025): a confirmation dialog in front of
 * the one kind-agnostic server call, since the storefront's prices go with
 * the product.
 *
 * Type-checked by src/dashboard/tsconfig.json (`check:dashboard`); at build
 * time the dashboard's vite pipeline bundles this file. The typed graphql
 * documents come from the backend's generated schema (src/gql).
 */
import { useState, type ReactElement } from "react";
import {
  api,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@vendure/dashboard";
import { graphql } from "@/gql";
import { ErrorNotice } from "../shared";

const removeProductFromStorefrontMutation = graphql(`
  mutation RemoveProductFromStorefront($input: ProductStorefrontInput!) {
    removeProductFromStorefront(input: $input) {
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

export interface StorefrontMembership {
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

export function RemoveFromStorefrontDialog({
  productId,
  storefrontCode,
  storefrontName,
  pricesGoWithIt,
  onClose,
  onRemoved,
}: {
  productId: string;
  storefrontCode: string;
  storefrontName: string;
  pricesGoWithIt: boolean;
  onClose: () => void;
  onRemoved: (next: StorefrontMembership) => void;
}): ReactElement {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove(): Promise<void> {
    setPending(true);
    setError(null);

    try {
      const result = await api.query(removeProductFromStorefrontMutation, {
        input: { productId, storefrontCode },
      });

      onRemoved(result.removeProductFromStorefront);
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
          <DialogTitle>Eltávolítás: {storefrontName}-áruház</DialogTitle>
          <DialogDescription>
            A termék és minden változata kikerül az áruházból, ott többé nem rendelhető.
            {pricesGoWithIt &&
              " Az áruházbeli árai is törlődnek: újbóli hozzáadáskor újra meg kell adnod őket."}
          </DialogDescription>
        </DialogHeader>
        {error !== null && <ErrorNotice message={error} />}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            Mégse
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => void remove()}
            disabled={pending}
          >
            Eltávolítás
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
