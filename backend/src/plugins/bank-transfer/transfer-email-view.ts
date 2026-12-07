import { messageLanguage, type MessageLanguage } from "../../shared/messages";
import { formatMoney, type EmailMoney } from "../email/order-email-view";
import type { TransferInstructions } from "./transfer-instructions";

/** The transfer table's rows, formatted in the email's language. */
export interface TransferEmailView {
  beneficiary: string;
  accountNumber: string;
  /** Only outside Hungarian: the Hungarian buyer pays to the domestic number. */
  iban: string | undefined;
  swift: string | undefined;
  amount: string;
  reference: string | null;
  deadline: string;
}

const DATE_LOCALES = {
  hu: "hu-HU",
  en: "en-GB",
  sk: "sk-SK",
} as const satisfies Record<MessageLanguage, string>;

export function transferEmailView(
  instructions: TransferInstructions,
  money: EmailMoney,
  languageCode: string
): TransferEmailView {
  const language = messageLanguage(languageCode);
  const abroad = language !== "hu";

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
