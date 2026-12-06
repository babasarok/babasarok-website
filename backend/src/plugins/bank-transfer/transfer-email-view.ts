import { messageLanguage } from "../../shared/messages";
import { formatMoney, type EmailMoney } from "../email/order-email-view";
import type { TransferInstructions } from "./transfer-instructions";

/** The transfer table's rows, formatted in the email's language. */
export interface TransferEmailView {
  beneficiary: string;
  accountNumber: string;
  /** Only in English: the Hungarian buyer pays to the domestic number. */
  iban: string | undefined;
  swift: string | undefined;
  amount: string;
  reference: string | null;
  deadline: string;
}

const DATE_LOCALES = { hu: "hu-HU", en: "en-GB" } as const;

export function transferEmailView(
  instructions: TransferInstructions,
  money: EmailMoney,
  languageCode: string
): TransferEmailView {
  const language = messageLanguage(languageCode);
  const abroad = language === "en";

  return {
    beneficiary: instructions.beneficiary,
    accountNumber: instructions.accountNumber,
    iban: abroad ? (instructions.iban ?? undefined) : undefined,
    swift: abroad ? (instructions.swift ?? undefined) : undefined,
    amount: formatMoney(instructions.amount, money, languageCode),
    reference: instructions.reference,
    deadline: new Intl.DateTimeFormat(DATE_LOCALES[language], {
      dateStyle: "long",
      timeZone: "UTC",
    }).format(new Date(`${instructions.deadline}T00:00:00Z`)),
  };
}
