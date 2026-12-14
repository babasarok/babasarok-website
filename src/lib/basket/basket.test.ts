import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ProductDefinitionSchema } from "@babasarok/product-definition";
import { makeField } from "@/lib/configurator/__fixtures__/item";
import type { Field } from "@/lib/configurator/item.svelte";
import { HU_SELECTION } from "@/lib/storefront/policy";
import { createBasketApi, type BasketApi, type OrderCustomFieldsInput, type Result } from "./api";
import type { AddressValues, CheckoutValues } from "./checkoutValues";
import { applySelections, buildLine, buildSelections } from "./configuratorLine";
import { describeLine, lineRows } from "./lineRows";
import {
  billingCheck,
  contactCheck,
  entryStep,
  orderBlocker,
  reviewCheck,
  shippingCheck,
} from "./readiness";
import type { Order, OrderLine, ShippingQuote } from "./schemas";
import { layoutSteps, nextStep, previousStep, stepIn } from "./steps";
import { loadShownPrices, priceChange, rememberShownPrice } from "./stale";
import {
  lineSetState,
  partnerLinks,
  partnerPath,
  setMembersByGroup,
  setSection,
} from "./setDiscounts";
import { isTokenRejection, loadActiveOrder } from "./tokenRejection";
import { placeOrder, type SubmitInput } from "./submit";
import type { StorefrontSelection } from "@/lib/storefront/policy";

const definition = ProductDefinitionSchema.parse({
  id: "parna",
  basePrice: 9000,
  pricing: { kind: "unit" },
  forbiddenMaterialCombinations: [],
  fields: [
    {
      kind: "choice",
      id: "meret",
      label: { hu: "Méret" },
      presentation: "radio",
      visibility: { kind: "always" },
      options: [
        { id: "40", label: { hu: "40x40" }, price: 0 },
        { id: "50", label: { hu: "50x50" }, price: 2000 },
      ],
    },
    {
      kind: "toggle",
      id: "fodor",
      label: { hu: "Fodorral" },
      visibility: { kind: "always" },
      price: 1800,
    },
  ],
});

const fields = (): Field[] => [
  makeField({ name: "meret", type: "radio", value: { value: "50" } }),
  makeField({ name: "fodor", type: "toggle", value: { value: true } }),
];

describe("line input", () => {
  it("puts every selection on the product's one variant", () => {
    expect(buildLine(definition, fields(), "3")).toEqual({
      variantId: "3",
      selections: JSON.stringify({
        meret: { kind: "option", value: "50" },
        fodor: { kind: "option", value: "igen" },
      }),
      lengthCm: undefined,
    });
  });

  it("round-trips selections back onto the fields", () => {
    const restored = [
      makeField({ name: "meret", type: "radio" }),
      makeField({ name: "fodor", type: "toggle" }),
    ];

    applySelections(restored, buildSelections(fields()));

    expect(buildSelections(restored)).toEqual(buildSelections(fields()));
  });
});

describe("line rows", () => {
  it("labels selections from the definition", () => {
    const rows = describeLine(
      definition,
      JSON.stringify(buildSelections(fields())),
      {
        materials: {},
        threadColors: {},
      },
      "hu"
    );

    expect(rows).toEqual([
      { label: "Méret", value: "50x50" },
      { label: "Fodorral", value: "Igen" },
    ]);
  });

  it("returns no rows for unreadable selections", () => {
    expect(describeLine(definition, "nope", { materials: {}, threadColors: {} }, "hu")).toEqual([]);
  });

  it("resolves option labels in the requested language", () => {
    const bilingual = ProductDefinitionSchema.parse({
      id: "parna",
      basePrice: 9000,
      pricing: { kind: "unit" },
      forbiddenMaterialCombinations: [],
      fields: [
        {
          kind: "choice",
          id: "meret",
          label: { hu: "Méret", en: "Size" },
          presentation: "radio",
          visibility: { kind: "always" },
          options: [{ id: "50", label: { hu: "50x50", en: "50 by 50" }, price: 2000 }],
        },
      ],
    });
    const selections = JSON.stringify({ meret: { kind: "option", value: "50" } });
    const labels = { materials: {}, threadColors: {} };

    expect(describeLine(bilingual, selections, labels, "hu")).toEqual([
      { label: "Méret", value: "50x50" },
    ]);
    expect(describeLine(bilingual, selections, labels, "en")).toEqual([
      { label: "Size", value: "50 by 50" },
    ]);
  });

  it("lists a ready-made line's variant options", () => {
    const readyMade = line({
      productVariant: {
        id: "3",
        name: "v",
        options: [{ name: "L", group: { name: "Méret" } }],
        product: {
          slug: "kosar",
          name: "Kosár",
          featuredAsset: null,
          productDefinition: null,
          productionTimeDays: 7,
        },
      },
    });

    expect(lineRows(readyMade, { materials: {}, threadColors: {} }, "hu")).toEqual([
      { label: "Méret", value: "L" },
    ]);
  });

  it("lists a configurator line's configuration from its definition", () => {
    const configured = line({
      customFields: { selections: JSON.stringify(buildSelections(fields())), lengthCm: null },
      productVariant: {
        id: "3",
        name: "v",
        options: [],
        product: {
          slug: "parna",
          name: "Párna",
          featuredAsset: null,
          productDefinition: definition,
          productionTimeDays: 21,
        },
      },
    });

    expect(lineRows(configured, { materials: {}, threadColors: {} }, "hu")).toEqual([
      { label: "Méret", value: "50x50" },
      { label: "Fodorral", value: "Igen" },
    ]);
  });
});

const line = (over: Partial<OrderLine> = {}): OrderLine => ({
  id: "10",
  quantity: 1,
  unitPriceWithTax: 11_000,
  linePriceWithTax: 11_000,
  discountedLinePriceWithTax: 11_000,
  discounts: [],
  customFields: null,
  invalidReason: null,
  productVariant: {
    id: "3",
    name: "v",
    options: [],
    product: {
      slug: "parna",
      name: "Párna",
      featuredAsset: null,
      productDefinition: null,
      productionTimeDays: 7,
    },
  },
  ...over,
});

const order = (lines: OrderLine[]): Order => ({
  id: "1",
  code: "ABC",
  state: "AddingItems",
  currencyCode: "HUF",
  totalQuantity: lines.length,
  subTotalWithTax: 0,
  shippingWithTax: 0,
  totalWithTax: 0,
  discounts: [],
  couponCodes: [],
  promotions: [],
  shippingLines: [],
  customer: null,
  shippingAddress: null,
  billingAddress: null,
  customFields: null,
  lines,
});

const pickup: ShippingQuote = {
  id: "7",
  name: "Személyes",
  description: "",
  priceWithTax: 0,
  customFields: {
    requiresAddress: false,
    requiresPickupPoint: false,
    deposit: 0,
    estimatedDeliveryDaysMin: null,
    estimatedDeliveryDaysMax: null,
  },
};
const gls: ShippingQuote = {
  ...pickup,
  id: "8",
  customFields: {
    requiresAddress: true,
    requiresPickupPoint: false,
    deposit: 0,
    estimatedDeliveryDaysMin: 1,
    estimatedDeliveryDaysMax: 2,
  },
};
const EMPTY_ADDRESS: AddressValues = {
  street: "",
  houseNumber: "",
  postalCode: "",
  city: "",
  country: "HU",
};
const EMPTY_VALUES: CheckoutValues = {
  contact: { lastName: "", firstName: "", email: "", phone: "" },
  address: EMPTY_ADDRESS,
  billing: {
    sameAsShipping: true,
    fullName: "",
    address: EMPTY_ADDRESS,
  },
  message: "",
};
const values: CheckoutValues = {
  contact: { lastName: "A", firstName: "B", email: "a@b.hu", phone: "" },
  address: {
    street: "Fő u.",
    houseNumber: "1.",
    postalCode: "3894",
    city: "Telkibánya",
    country: "HU",
  },
  billing: {
    sameAsShipping: true,
    fullName: "",
    address: EMPTY_ADDRESS,
  },
  message: "",
};

describe("stale prices", () => {
  it("reports a line whose server price differs from the shown one", () => {
    expect(priceChange(line(), { "10": 10_000 })).toEqual({ shown: 10_000, actual: 11_000 });
    expect(priceChange(line(), { "10": 11_000 })).toBeUndefined();
    expect(priceChange(line(), {})).toBeUndefined();
  });

  it("remembers shown prices in the given storage and survives corrupt data", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    };

    rememberShownPrice(storage, "hu", "10", 5);
    expect(loadShownPrices(storage, "hu")).toEqual({ "10": 5 });

    for (const key of store.keys()) {
      store.set(key, "{bad");
    }

    expect(loadShownPrices(storage, "hu")).toEqual({});
  });

  it("keeps shown-price snapshots separate for each storefront", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
    };

    rememberShownPrice(storage, "hu", "10", 100);
    rememberShownPrice(storage, "eur", "10", 200);

    expect(loadShownPrices(storage, "hu")).toEqual({ "10": 100 });
    expect(loadShownPrices(storage, "eur")).toEqual({ "10": 200 });
  });
});

describe("checkout readiness", () => {
  it("checks each step's own fields only", () => {
    expect(contactCheck(values.contact)).toBeUndefined();
    expect(contactCheck({ ...values.contact, lastName: "" })?.field).toBe("name");
    expect(contactCheck({ ...values.contact, email: "" })?.field).toBe("email");

    expect(shippingCheck(values.address, pickup)).toBeUndefined();
    expect(shippingCheck(values.address)?.field).toBe("method");
    expect(shippingCheck({ ...values.address, street: "" }, gls)?.field).toBe("street");
    expect(shippingCheck({ ...values.address, houseNumber: "" }, gls)?.field).toBe("houseNumber");
    expect(shippingCheck({ ...values.address, postalCode: "" }, gls)?.field).toBe("postalCode");
    expect(shippingCheck({ ...values.address, city: "" }, gls)?.field).toBe("city");
    expect(shippingCheck(EMPTY_ADDRESS, pickup)).toBeUndefined();

    expect(billingCheck(values.billing, gls)).toBeUndefined();
    expect(billingCheck({ ...values.billing, sameAsShipping: false }, gls)?.field).toBe("fullName");
    expect(
      billingCheck({ ...values.billing, sameAsShipping: false, fullName: "A B" }, gls)?.field
    ).toBe("street");
    expect(billingCheck(values.billing, pickup)?.field).toBe("fullName");
    expect(reviewCheck(false)?.field).toBe("terms");
    expect(reviewCheck(true)).toBeUndefined();
  });

  it("blocks placement on order-level problems first", () => {
    expect(orderBlocker(null)?.message).toBe("blockers.empty");
    expect(orderBlocker(order([]))?.message).toBe("blockers.empty");
    expect(
      orderBlocker(
        order([line({ invalidReason: { code: "VARIANT_UNAVAILABLE", productName: "Párna" } })])
      )?.message
    ).toBe("blockers.invalid");
    expect(orderBlocker(order([line()]))).toBeUndefined();
  });

  it("derives the entry step from what the order already has", () => {
    const wide = layoutSteps(true);

    expect(entryStep(EMPTY_VALUES, wide, pickup)).toBe("contact");
    expect(entryStep(values, wide, pickup)).toBe("billing");
    expect(entryStep(values, wide, gls, undefined, "bank-transfer")).toBe("review");
    expect(entryStep(values, wide)).toBe("shipping");
    expect(entryStep(values, wide, gls, "contact")).toBe("contact");
    expect(entryStep(EMPTY_VALUES, wide, pickup, "review")).toBe("contact");
    expect(entryStep({ ...values, address: EMPTY_ADDRESS }, wide, gls, "billing")).toBe("shipping");
  });

  it("stops a returning buyer at the payment step while no method is chosen", () => {
    const wide = layoutSteps(true);

    // The choice is never saved onto the order, so a reload always re-asks.
    expect(entryStep(values, wide, gls)).toBe("payment");
    expect(entryStep(values, wide, gls, "review")).toBe("payment");
    expect(entryStep(values, wide, gls, "contact")).toBe("contact");
    expect(entryStep(values, wide, gls, undefined, "bank-transfer")).toBe("review");
  });

  it("opens a narrow layout on the basket step until contact details are saved", () => {
    const narrow = layoutSteps(false);
    const wide = layoutSteps(true);

    expect(entryStep(EMPTY_VALUES, narrow, pickup)).toBe("basket");
    expect(entryStep(EMPTY_VALUES, narrow, pickup, "billing")).toBe("basket");
    expect(entryStep(values, narrow, gls, undefined, "barion")).toBe("review");
    expect(entryStep(values, narrow, gls, "basket")).toBe("basket");
    expect(entryStep(values, wide, gls, "basket")).toBe("contact");
    expect(entryStep(EMPTY_VALUES, wide, pickup, "basket")).toBe("contact");
  });

  it("moves between the steps the layout shows", () => {
    const narrow = layoutSteps(false);
    const wide = layoutSteps(true);

    expect(nextStep(narrow, "basket")).toBe("contact");
    expect(previousStep(narrow, "contact")).toBe("basket");
    expect(previousStep(wide, "contact")).toBeUndefined();
    expect(nextStep(wide, "billing")).toBe("payment");
    expect(nextStep(wide, "payment")).toBe("review");
    expect(nextStep(wide, "review")).toBeUndefined();
    expect(stepIn(wide, "basket")).toBe("contact");
    expect(stepIn(narrow, "basket")).toBe("basket");
  });
});

function fakeApi(failAt?: keyof BasketApi): {
  api: BasketApi;
  calls: string[];
  customFieldsInputs: unknown[];
} {
  const calls: string[] = [];
  const customFieldsInputs: unknown[] = [];
  const result = (name: keyof BasketApi): Promise<Result<Order>> => {
    calls.push(name);

    if (name === failAt) {
      return Promise.resolve({ ok: false, failure: { reason: "nem megy", detail: "d" } });
    }

    return Promise.resolve({ ok: true, value: order([line()]) });
  };

  return {
    calls,
    customFieldsInputs,
    api: {
      setCustomer: () => result("setCustomer"),
      setShippingAddress: () => result("setShippingAddress"),
      setBillingAddress: () => result("setBillingAddress"),
      unsetBillingAddress: () => result("unsetBillingAddress"),
      setShippingMethod: () => result("setShippingMethod"),
      setOrderCustomFields: (input: OrderCustomFieldsInput) => {
        customFieldsInputs.push(input);

        return result("setOrderCustomFields");
      },
      transitionToArrangingPayment: () => result("transitionToArrangingPayment"),
    } as unknown as BasketApi,
  };
}

const submitInput: SubmitInput = {
  values,
  shippingMethod: gls,
  paymentChoice: "bank-transfer",
  termsAccepted: true,
  orderCode: "12345678-aaaa",
};

describe("placeOrder", () => {
  it("runs the native sequence in order, address included when required", async () => {
    const { api, calls } = fakeApi();

    expect((await placeOrder(api, submitInput, vi.fn())).ok).toBe(true);
    expect(calls).toEqual([
      "setCustomer",
      "setShippingAddress",
      "setShippingMethod",
      "unsetBillingAddress",
      "setOrderCustomFields",
      "transitionToArrangingPayment",
    ]);
  });

  it("saves the payment step's choice onto the order with the custom fields", async () => {
    const { api, customFieldsInputs } = fakeApi();

    expect((await placeOrder(api, submitInput, vi.fn())).ok).toBe(true);
    expect(customFieldsInputs).toEqual([
      { message: values.message, termsAccepted: true, paymentChoice: "bank-transfer" },
    ]);
  });

  it("skips the address for pickup and stops at the first failure with a reference", async () => {
    const pick = fakeApi("setShippingMethod");
    const report = vi.fn();
    const result = await placeOrder(pick.api, { ...submitInput, shippingMethod: pickup }, report);

    expect(pick.calls).toEqual(["setCustomer", "setShippingMethod"]);
    expect(result).toEqual({
      ok: false,
      failure: { reason: "nem megy", reference: "12345678-aaaa" },
    });
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ reference: "12345678-aaaa" }));
  });

  it("sends the split billing address when the buyer split the addresses", async () => {
    const { api, calls } = fakeApi();
    const split: CheckoutValues = {
      ...values,
      billing: {
        sameAsShipping: false,
        fullName: "Minta Kft.",
        address: { ...EMPTY_ADDRESS, street: "Piac tér", houseNumber: "2." },
      },
    };

    await placeOrder(api, { ...submitInput, values: split }, vi.fn());

    expect(calls).toContain("setBillingAddress");
    expect(calls).not.toContain("unsetBillingAddress");
  });
});

describe("createBasketApi", () => {
  const RequestBodySchema = z.object({ query: z.string() });

  function apiWith(
    body: unknown,
    headers: Record<string, string> = {}
  ): {
    api: BasketApi;
    fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
    token: () => string | null;
  } {
    let token: string | null = "old";
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { headers })));
    const api = createBasketApi({
      fetch: fetchMock,
      apiUrl: "http://x",
      languageCode: "hu",
      getStorefront: () => Promise.resolve(HU_SELECTION),
      tokens: {
        get: () => token,
        set: (_storefront, value) => void (token = value),
        clear: () => void (token = null),
      },
    });

    return { api, fetchMock, token: () => token };
  }

  it("maps the vendure defaults buyers can hit to a locale dictionary key", async () => {
    const { api } = apiWith({
      data: {
        setCustomerForOrder: {
          __typename: "EmailAddressConflictError",
          errorCode: "EMAIL_ADDRESS_CONFLICT_ERROR",
          message: "The email address is not available.",
        },
      },
    });
    const result = await api.setCustomer({
      emailAddress: "regisztralt@example.com",
      firstName: "A",
      lastName: "B",
      phoneNumber: "",
    });

    expect(result).toMatchObject({
      ok: false,
      failure: {
        reason: "errorCodes.EMAIL_ADDRESS_CONFLICT_ERROR",
      },
    });
  });

  it("maps the insufficient-stock error to a locale dictionary key", async () => {
    const { api } = apiWith({
      data: {
        addItemToOrder: {
          __typename: "InsufficientStockError",
          errorCode: "INSUFFICIENT_STOCK_ERROR",
          message: "Only 0 items left.",
        },
      },
    });
    const result = await api.addItem({
      productVariantId: "1",
      quantity: 2,
      customFields: { selections: "{}" },
    });

    expect(result).toMatchObject({
      ok: false,
      failure: { reason: "errorCodes.INSUFFICIENT_STOCK_ERROR" },
    });
  });

  it("maps each coupon-code error to a locale dictionary key", async () => {
    const errors = [
      { __typename: "CouponCodeInvalidError", errorCode: "COUPON_CODE_INVALID_ERROR" },
      { __typename: "CouponCodeExpiredError", errorCode: "COUPON_CODE_EXPIRED_ERROR" },
      { __typename: "CouponCodeLimitError", errorCode: "COUPON_CODE_LIMIT_ERROR" },
    ];

    for (const error of errors) {
      const { api } = apiWith({
        data: {
          applyCouponCode: {
            ...error,
            message: "The coupon code is invalid.",
            couponCode: "TEVE10",
          },
        },
      });
      const result = await api.applyCouponCode("TEVE10");

      expect(result).toMatchObject({
        ok: false,
        failure: { reason: `errorCodes.${error.errorCode}` },
      });
    }
  });

  it("returns the updated order when a coupon code is applied", async () => {
    const { api, fetchMock } = apiWith({
      data: {
        applyCouponCode: {
          __typename: "Order",
          id: "1",
          code: "ABC",
          state: "AddingItems",
          currencyCode: "HUF",
          totalQuantity: 1,
          subTotalWithTax: 9000,
          shippingWithTax: 0,
          totalWithTax: 9000,
          discounts: [],
          couponCodes: ["TEVE10"],
          promotions: [{ id: "5", couponCode: "TEVE10" }],
          shippingLines: [],
          customer: null,
          shippingAddress: null,
          billingAddress: null,
          customFields: null,
          lines: [],
        },
      },
    });
    const result = await api.applyCouponCode("TEVE10");

    expect(result).toMatchObject({ ok: true, value: { couponCodes: ["TEVE10"] } });

    const init = fetchMock.mock.calls[0]?.[1];
    const body = RequestBodySchema.safeParse(
      typeof init?.body === "string" ? JSON.parse(init.body) : null
    );

    expect(body.success && body.data.query.includes("applyCouponCode(couponCode: $code)")).toBe(
      true
    );
  });

  it("removes a coupon code with a plain Order selection (no ErrorResult fragment)", async () => {
    const { api, fetchMock } = apiWith({
      data: {
        removeCouponCode: {
          id: "1",
          code: "ABC",
          state: "AddingItems",
          currencyCode: "HUF",
          totalQuantity: 1,
          subTotalWithTax: 10_000,
          shippingWithTax: 0,
          totalWithTax: 10_000,
          discounts: [],
          couponCodes: [],
          promotions: [],
          shippingLines: [],
          customer: null,
          shippingAddress: null,
          billingAddress: null,
          customFields: null,
          lines: [],
        },
      },
    });
    const result = await api.removeCouponCode("TEVE10");

    expect(result).toMatchObject({ ok: true, value: { couponCodes: [] } });

    const init = fetchMock.mock.calls[0]?.[1];
    const body = RequestBodySchema.safeParse(
      typeof init?.body === "string" ? JSON.parse(init.body) : null
    );

    expect(body.success && body.data.query.includes("removeCouponCode(couponCode: $code)")).toBe(
      true
    );
    expect(body.success && body.data.query.includes("ErrorResult")).toBe(false);
  });

  it("reports a failure when the coupon removal answers no order", async () => {
    const { api } = apiWith({ data: { removeCouponCode: null } });
    const result = await api.removeCouponCode("TEVE10");

    expect(result).toMatchObject({
      ok: false,
      failure: { reason: "errors.server", detail: "missing removeCouponCode" },
    });
  });

  it("sends the bearer token, stores the issued one and prefers the interceptor text", async () => {
    const { api, fetchMock, token } = apiWith(
      {
        data: {
          addItemToOrder: {
            __typename: "OrderInterceptorError",
            message: "generic",
            interceptorError: "Magyar ok",
          },
        },
      },
      { "vendure-auth-token": "new" }
    );
    const result = await api.addItem({
      productVariantId: "1",
      quantity: 1,
      customFields: { selections: "{}" },
    });

    expect(result).toMatchObject({ ok: false, failure: { reason: "Magyar ok" } });
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get("vendure-token")).toBe(
      "babasarok-hu"
    );
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get("authorization")).toBe(
      "Bearer old"
    );
    expect(token()).toBe("new");
  });

  it("sends the selected channel token with the storefront's basket session", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(Response.json({ data: { activeOrder: null } }))
    );
    const api = createBasketApi({
      fetch,
      apiUrl: "http://x",
      languageCode: "en",
      getStorefront: () =>
        Promise.resolve({ storefront: "eur", currency: "EUR", token: "eur-channel-token" }),
      tokens: {
        get: () => "eur-session-token",
        set: vi.fn(),
        clear: vi.fn(),
      },
    });

    await api.activeOrder();

    const headers = new Headers(fetch.mock.calls[0]?.[1]?.headers);
    expect(headers.get("vendure-token")).toBe("eur-channel-token");
    expect(headers.get("authorization")).toBe("Bearer eur-session-token");
  });

  it("does not contact the shop API before storefront selection resolves", async () => {
    let resolveSelection = (_selection: StorefrontSelection): void => {};
    const selection = new Promise<StorefrontSelection>((resolve) => {
      resolveSelection = resolve;
    });
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(Response.json({ data: { activeOrder: null } }))
    );
    const api = createBasketApi({
      fetch,
      apiUrl: "http://x",
      languageCode: "hu",
      getStorefront: () => selection,
      tokens: { get: () => null, set: vi.fn(), clear: vi.fn() },
    });
    const pending = api.activeOrder();

    await Promise.resolve();
    expect(fetch).not.toHaveBeenCalled();

    resolveSelection(HU_SELECTION);
    await pending;

    expect(fetch).toHaveBeenCalledOnce();
  });

  it("decodes a refusal the interceptor sends as JSON", async () => {
    const refusal = { code: "LENGTH_MISSING", productName: "Szalag" };
    const { api } = apiWith({
      data: {
        addItemToOrder: {
          __typename: "OrderInterceptorError",
          message: "generic",
          interceptorError: JSON.stringify(refusal),
        },
      },
    });
    const result = await api.addItem({
      productVariantId: "1",
      quantity: 1,
      customFields: { selections: "{}" },
    });

    expect(result).toMatchObject({ ok: false, failure: { reason: refusal } });
  });

  it("reads the product's one variant id through the stock product query", async () => {
    const { api, fetchMock } = apiWith({
      data: { product: { variants: [{ id: "7" }] } },
    });

    expect(await api.configuratorVariantId("parna")).toEqual({ ok: true, value: "7" });

    const init = fetchMock.mock.calls[0]?.[1];
    const body = RequestBodySchema.safeParse(
      typeof init?.body === "string" ? JSON.parse(init.body) : null
    );

    expect(body.success && body.data.query.includes("product(slug: $slug)")).toBe(true);
  });

  it("reports no variant for a product the shop does not serve", async () => {
    const { api } = apiWith({ data: { product: null } });

    expect(await api.configuratorVariantId("rejtett")).toEqual({ ok: true, value: undefined });
  });

  it("returns the updated order carrying the stored pickup point", async () => {
    const storedPoint = {
      id: "1052-NOGROUPGRP01",
      type: "parcel-shop",
      name: "SPAR",
      street: "Váci utca",
      houseNumber: "10",
      houseNumberInfo: null,
      city: "Budapest",
      zipCode: "1052",
      countryCode: "HU",
    };
    const { api } = apiWith({
      data: {
        setOrderPickupPoint: {
          order: {
            ...order([]),
            customFields: { message: null, taxNumber: null, pickupPoint: storedPoint },
          },
          refusal: null,
        },
      },
    });
    const result = await api.setOrderPickupPoint("1052-NOGROUPGRP01");

    expect(result).toMatchObject({ ok: true, value: { id: "1" } });

    if (result.ok) {
      expect(result.value.customFields?.pickupPoint).toEqual(storedPoint);
    }
  });

  it("refuses without an order, naming the reason in the failure detail", async () => {
    const { api } = apiWith({
      data: {
        setOrderPickupPoint: {
          order: null,
          refusal: { reason: "UNKNOWN_POINT" },
        },
      },
    });
    const result = await api.setOrderPickupPoint("nincs-ilyen");

    expect(result).toEqual({
      ok: false,
      failure: {
        reason: "errors.changeFailed",
        detail: "SetPickupPointRefusal: UNKNOWN_POINT",
      },
    });
  });

  it("reports malformed responses instead of throwing", async () => {
    const { api } = apiWith({ data: { activeOrder: { id: 1 } } });

    expect((await api.activeOrder()).ok).toBe(false);
  });
});

describe("set discount adapter", () => {
  const fixtureOrder = {
    ...order([
      line({
        id: "1",
        setState: {
          kind: "ACTIVE",
          groupId: "g",
          title: "Alap",
          coveredUnits: 2,
          materialSyncFromLineId: null,
        },
      }),
      line({
        id: "2",
        setState: {
          kind: "PENDING_MATERIAL",
          groupId: "g",
          title: "Alap",
          coveredUnits: 0,
          materialSyncFromLineId: "1",
        },
      }),
      line({
        id: "3",
        setState: {
          kind: "PENDING_PARTNER",
          groupId: "g",
          title: "Alap",
          coveredUnits: 0,
          materialSyncFromLineId: null,
        },
      }),
    ]),
    setDiscounts: [
      {
        groupId: "g",
        title: "Fészek szett",
        amount: -1000,
        lines: [
          { orderLineId: "1", units: 2 },
          { orderLineId: "9", units: 1 },
        ],
      },
    ],
  };

  it("lists set instances with their member lines, dropping unknown lines", () => {
    expect(setSection(fixtureOrder)).toEqual([
      {
        groupId: "g",
        title: "Fészek szett",
        amount: -1000,
        members: [{ lineId: "1", name: "Párna", units: 2 }],
      },
    ]);
  });

  it("renders no set section and no line state when the API has no set fields", () => {
    expect(setSection(order([line()]))).toEqual([]);
    expect(lineSetState(line())).toBeUndefined();
  });

  it("maps each line state kind", () => {
    const [active, material, partner] = fixtureOrder.lines.map(lineSetState);

    expect(active?.kind).toBe("active");
    expect(material).toMatchObject({ kind: "pending-material", syncFromLineId: "1" });
    expect(partner?.kind).toBe("pending-partner");
  });

  it("offers a pending-partner line the set's members that are not yet in the basket", () => {
    const members = setMembersByGroup(
      [
        { id: "g", kind: "set", productIds: ["a", "b", "c", "gone"] },
        { id: "rel", kind: "related", productIds: ["a", "z"] },
      ],
      [
        { slug: "parna", name: "Párna", definitionId: "a" },
        { slug: "takaro", name: "Takaró", definitionId: "b" },
        { slug: "kosar", name: "Kosár", definitionId: "c" },
      ]
    );
    const [active, , partner] = fixtureOrder.lines;

    expect(members).toEqual({
      g: [
        { slug: "parna", name: "Párna" },
        { slug: "takaro", name: "Takaró" },
        { slug: "kosar", name: "Kosár" },
      ],
    });
    expect(partnerLinks(partner, fixtureOrder, members)).toEqual([
      { slug: "takaro", name: "Takaró" },
      { slug: "kosar", name: "Kosár" },
    ]);
    expect(partnerLinks(active, fixtureOrder, members)).toEqual([]);
  });

  it("links a partner with the line's materials preselected", () => {
    const partner = { slug: "takaro", name: "Takaró" };
    const material = JSON.stringify({
      anyag: { kind: "material", materialId: "alfa", colors: ["feher"] },
      meret: { kind: "option", value: "50x50" },
    });

    expect(
      partnerPath(partner, line({ customFields: { selections: material, lengthCm: null } }), "hu")
    ).toBe("/hu/product/takaro/?anyag=alfa&anyag_colors=feher");
    expect(partnerPath(partner, line(), "hu")).toBe("/hu/product/takaro/");
    expect(
      partnerPath(partner, line({ customFields: { selections: material, lengthCm: null } }), "en")
    ).toBe("/product/takaro/?anyag=alfa&anyag_colors=feher");
    expect(
      partnerPath(partner, line({ customFields: { selections: "{", lengthCm: null } }), "hu")
    ).toBe("/hu/product/takaro/");
  });
});

describe("rejected basket token", () => {
  it("only auth/session rejections count as a rejected token", () => {
    expect(isTokenRejection(200, ["FORBIDDEN"])).toBe(true);
    expect(isTokenRejection(200, ["UNAUTHORIZED"])).toBe(true);
    expect(isTokenRejection(401, [])).toBe(true);
    expect(isTokenRejection(503, [])).toBe(false);
    expect(isTokenRejection(200, ["INTERNAL_SERVER_ERROR"])).toBe(false);
  });

  it("discards the token and starts empty when the load is rejected", async () => {
    const discardToken = vi.fn();
    const load = await loadActiveOrder({
      activeOrder: () =>
        Promise.resolve({ ok: false, failure: { reason: "x", detail: "x", tokenRejected: true } }),
      discardToken,
    });

    expect(load).toEqual({ order: null, loadFailed: false });
    expect(discardToken).toHaveBeenCalledOnce();
  });

  it("keeps the token on transient failures", async () => {
    const discardToken = vi.fn();
    const load = await loadActiveOrder({
      activeOrder: () => Promise.resolve({ ok: false, failure: { reason: "x", detail: "x" } }),
      discardToken,
    });

    expect(load).toBeNull();
    expect(discardToken).not.toHaveBeenCalled();
  });
});
