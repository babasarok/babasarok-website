import { describe, expect, it } from "vitest";
import { defaultChannelRefusal } from "./default-channel";

const ADMIN_REFUSAL =
  "Az alapértelmezett csatorna az áruházak közös nézete: ami itt jön létre vagy itt kap árat, egyik áruházba sem kerül. " +
  "Válts a dashboardban a(z) „hu” vagy „eur” csatornára, és ott hozd létre.";

describe("default channel refusal", () => {
  it("refuses every shop request outside a storefront channel", () => {
    expect(
      defaultChannelRefusal({
        apiType: "shop",
        operation: "Query",
        fieldName: "activeOrder",
        storefront: null,
      })
    ).toBe(
      "This request names no storefront channel: send the vendure-token header of a storefront channel (hu, eur)."
    );
  });

  it.each(["hu", "eur"] as const)("allows shop requests in the %s storefront", (storefront) => {
    expect(
      defaultChannelRefusal({
        apiType: "shop",
        operation: "Query",
        fieldName: "activeOrder",
        storefront,
      })
    ).toBeUndefined();
  });

  it.each(["createPromotion", "createAssets", "createDraftOrder", "updateProductVariants"])(
    "refuses %s in the default channel",
    (fieldName) => {
      expect(
        defaultChannelRefusal({
          apiType: "admin",
          operation: "Mutation",
          fieldName,
          storefront: null,
        })
      ).toBe(ADMIN_REFUSAL);
    }
  );

  it("allows reading and order work in the default channel", () => {
    expect(
      defaultChannelRefusal({
        apiType: "admin",
        operation: "Query",
        fieldName: "orders",
        storefront: null,
      })
    ).toBeUndefined();
    expect(
      defaultChannelRefusal({
        apiType: "admin",
        operation: "Mutation",
        fieldName: "transitionOrderToState",
        storefront: null,
      })
    ).toBeUndefined();
  });

  it("allows creating in a storefront channel", () => {
    expect(
      defaultChannelRefusal({
        apiType: "admin",
        operation: "Mutation",
        fieldName: "createPromotion",
        storefront: "eur",
      })
    ).toBeUndefined();
  });
});
