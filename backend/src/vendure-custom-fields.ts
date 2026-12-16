// Declaration merging for the custom fields defined in vendure-config.ts:
// Vendure augments these classes at runtime, TS sees only the declared shape.
// Locale-typed custom fields live on the *Translation interfaces. The process
// entry points import this module so ts-node (`vendure dev`) merges the
// declarations into the program — tsc sees them through the tsconfig include.
declare module "@vendure/core/dist/entity/custom-entity-fields" {
  interface CustomChannelFields {
    configuratorProductionDays: number | null;
    readyMadeProductionDays: number | null;
    vatMode: string;
    transferBeneficiary: string | null;
    transferAccountNumber: string | null;
    transferIban: string | null;
    transferSwift: string | null;
  }

  interface CustomGlobalSettingsFields {
    orderEmailFroms: string[] | null;
    shopOwnerEmail: string | null;
    maintainerEmail: string | null;
    glsSender: Partial<
      Record<
        "name" | "street" | "houseNumber" | "city" | "zipCode" | "countryCode" | "phone" | "email",
        string | null
      >
    > | null;
  }

  interface CustomOrderFields {
    termsAccepted: boolean | null;
    taxNumber: string | null;
    paymentChoice: string | null;
    languageCode: string | null;
    originDomain: string | null;
    placementSessionId: string | null;
    accessToken: string | null;
    vatMode: string | null;
    pickupPoint: PickupPointSnapshot | null;
    metaFbp: string | null;
    metaFbc: string | null;
    metaUserAgent: string | null;
  }

  interface CustomShippingMethodFields {
    requiresAddress: boolean;
    requiresPickupPoint: boolean;
    deposit: number;
    estimatedDeliveryDaysMin: number | null;
    estimatedDeliveryDaysMax: number | null;
  }

  interface CustomProductFields {
    date: Date | null;
    icon: Asset | null;
    iconId: number | null;
    popularityRank: number | null;
    productionDays: number | null;
  }

  interface CustomProductFieldsTranslation {
    shortDescription: string | null;
    tagline: string | null;
  }

  interface CustomFacetValueFields {
    hex: string | null;
    swatch: Asset | null;
    swatchId: number | null;
  }

  interface CustomAssetFieldsTranslation {
    galleryDescription: string | null;
  }

  interface CustomOrderLineFields {
    configText?: string | null;
    lengthCm?: number | null;
    selections?: string | null;
  }
}

import "@vendure/core/dist/entity/custom-entity-fields.js";
import type { Asset } from "@vendure/core";
import type { PickupPointSnapshot } from "./plugins/gls/gls-pickup-point";
