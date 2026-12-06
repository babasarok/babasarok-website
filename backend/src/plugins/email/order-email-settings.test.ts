import { describe, expect, it } from "vitest";
import { emailFromDomainOf, orderEmailFromFor } from "./email-settings";

const FROMS = [
  "Babasarok <orders@babasarok.net>",
  "Bellacot <orders@bellacot.eu>",
  "Teszt <test@példa.hu>",
];
const DOMAINS = ["babasarok.net", "bellacot.eu"];

describe("emailFromDomainOf", () => {
  it("reads the domain out of a From entry", () => {
    expect(emailFromDomainOf("Bellacot <orders@bellacot.eu>")).toBe("bellacot.eu");
    expect(emailFromDomainOf("orders@babasarok.net")).toBe("babasarok.net");
    expect(emailFromDomainOf("Teszt <test@példa.hu>")).toBe("példa.hu");
    expect(emailFromDomainOf("no address here")).toBeNull();
  });
});

describe("orderEmailFromFor", () => {
  it("sends from the entry whose address's domain the order was made on", () => {
    expect(orderEmailFromFor("bellacot.eu", FROMS, DOMAINS, "fallback")).toBe(
      "Bellacot <orders@bellacot.eu>"
    );
    expect(orderEmailFromFor("babasarok.net", FROMS, DOMAINS, "fallback")).toBe(
      "Babasarok <orders@babasarok.net>"
    );
    expect(orderEmailFromFor(null, FROMS, DOMAINS, "fallback")).toBe("fallback");
  });

  it("falls back for unknown domains", () => {
    expect(orderEmailFromFor("example.com", FROMS, DOMAINS, "fallback")).toBe("fallback");
    expect(orderEmailFromFor("példa.hu", FROMS, [], "fallback")).toBe("Teszt <test@példa.hu>");
  });

  it("ignores entries for domains outside the allowed list", () => {
    expect(orderEmailFromFor("példa.hu", FROMS, DOMAINS, "fallback")).toBe("fallback");
  });
});
