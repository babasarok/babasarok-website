const SZAMLAZZ_FORINT = "Ft";

export function szamlazzCurrencyOf(currencyCode: string): string {
  if (currencyCode === "HUF") {
    return SZAMLAZZ_FORINT;
  }

  return currencyCode;
}

export function currencyCodeOfSzamlazz(szamlazzCurrency: string): string {
  if (szamlazzCurrency === SZAMLAZZ_FORINT) {
    return "HUF";
  }

  return szamlazzCurrency;
}
