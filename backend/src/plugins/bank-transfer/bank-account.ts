import { LanguageCode, type CustomFieldConfig } from "@vendure/core";
import { z } from "zod";

/** The owner's account the buyer transfers to, as entered on the channel. */
export interface BankAccount {
  beneficiary: string;
  accountNumber: string;
  /** For buyers abroad; null when the owner left it empty. */
  iban: string | null;
  swift: string | null;
}

const filled = z
  .string()
  .nullish()
  .transform((value) => {
    const trimmed = value?.trim() ?? "";

    return trimmed === "" ? null : trimmed;
  });

const ChannelBankFieldsSchema = z.object({
  transferBeneficiary: filled,
  transferAccountNumber: filled,
  transferIban: filled,
  transferSwift: filled,
});

/** The channel's account, or null while the beneficiary or the account number is missing. */
export function bankAccountOf(channel: { customFields: object }): BankAccount | null {
  const fields = ChannelBankFieldsSchema.parse(channel.customFields);

  if (fields.transferBeneficiary === null || fields.transferAccountNumber === null) {
    return null;
  }

  return {
    beneficiary: fields.transferBeneficiary,
    accountNumber: fields.transferAccountNumber,
    iban: fields.transferIban,
    swift: fields.transferSwift,
  };
}

function bankField(name: string, label: string, description: string): CustomFieldConfig {
  return {
    name,
    type: "string",
    nullable: true,
    label: [{ languageCode: LanguageCode.hu, value: label }],
    description: [{ languageCode: LanguageCode.hu, value: description }],
  };
}

/** The channel's custom fields the owner enters her account in. */
export const BANK_ACCOUNT_FIELDS: CustomFieldConfig[] = [
  bankField(
    "transferBeneficiary",
    "Átutalás – kedvezményezett",
    "A számla tulajdonosának neve, ahogy a vevő az utaláskor megadja. A név és a bankszámlaszám nélkül a vevő nem kap utalási adatokat."
  ),
  bankField(
    "transferAccountNumber",
    "Átutalás – bankszámlaszám",
    "Belföldi formátumban, pl. 12345678-12345678-12345678. A visszaigazoló e-mailben és a rendelés utáni oldalon jelenik meg az átutalást választó vevőknek."
  ),
  bankField(
    "transferIban",
    "Átutalás – IBAN",
    "Külföldről utaló vevőknek: az angol nyelvű e-mailben és oldalon jelenik meg."
  ),
  bankField(
    "transferSwift",
    "Átutalás – SWIFT/BIC",
    "A bank nemzetközi azonosítója, az IBAN mellett jelenik meg."
  ),
];
