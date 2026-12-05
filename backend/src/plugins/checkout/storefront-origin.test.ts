import { describe, expect, it } from "vitest";
import { captureStorefrontOrigin, currentOriginDomain, originDomainOf } from "./storefront-origin";

describe("originDomainOf", () => {
  it("reads the hostname of a site origin", () => {
    expect(originDomainOf("https://bellacot.eu")).toBe("bellacot.eu");
    expect(originDomainOf("https://babasarok.net/checkout")).toBe("babasarok.net");
    expect(originDomainOf("https://www.babasarok.net")).toBe("babasarok.net");
  });

  it("strips the port", () => {
    expect(originDomainOf("http://localhost:4321")).toBe("localhost");
  });

  it("answers null for garbage and absence", () => {
    expect(originDomainOf()).toBeNull();
    expect(originDomainOf("")).toBeNull();
    expect(originDomainOf("bellacot.eu")).toBeNull();
  });
});

describe("captureStorefrontOrigin", () => {
  function capture(origin: unknown): string | null {
    let stored: string | null = null;

    captureStorefrontOrigin()({ headers: { origin } }, null, () => {
      stored = currentOriginDomain();
    });

    return stored;
  }

  it("holds the request's origin domain for the handler chain", () => {
    expect(capture("https://bellacot.eu")).toBe("bellacot.eu");
    expect(capture("not a url")).toBeNull();
  });

  it("holds nothing outside the middleware's chain", () => {
    expect(currentOriginDomain()).toBeNull();
  });
});
