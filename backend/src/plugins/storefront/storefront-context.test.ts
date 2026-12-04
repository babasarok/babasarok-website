import { DEFAULT_CHANNEL_CODE } from "@vendure/common/lib/shared-constants";
import { Channel, LanguageCode, RequestContext } from "@vendure/core";
import { describe, expect, it } from "vitest";
import { storefrontForRequestContext } from "./storefront-context";

function contextForChannel(code: string): RequestContext {
  return new RequestContext({
    apiType: "shop",
    isAuthorized: false,
    authorizedAsOwnerOnly: false,
    channel: new Channel({ code }),
    languageCode: LanguageCode.hu,
  });
}

describe("storefrontForRequestContext", () => {
  it("maps Vendure's default channel to HU", () => {
    expect(storefrontForRequestContext(contextForChannel(DEFAULT_CHANNEL_CODE))).toBe("hu");
  });

  it("maps the EUR channel to EUR", () => {
    expect(storefrontForRequestContext(contextForChannel("eur"))).toBe("eur");
  });

  it("does not map an unknown channel", () => {
    expect(storefrontForRequestContext(contextForChannel("other"))).toBeNull();
  });
});
