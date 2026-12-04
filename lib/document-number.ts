export type DocumentNumberType = "QUOTATION" | "INVOICE" | "RECEIPT";

export const documentPrefix = (type: DocumentNumberType) =>
  type === "INVOICE" ? "IN" : type === "RECEIPT" ? "RE" : "QT";

export function documentYearMonth(issueDate: string) {
  return /^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(issueDate)
    ? issueDate.slice(2, 4) + issueDate.slice(5, 7) : "";
}

export function documentNumberSuffix(number: string, type: DocumentNumberType, issueDate: string) {
  const current = `${documentPrefix(type)}-${documentYearMonth(issueDate)}-`;
  if (number.startsWith(current)) return number.slice(current.length);
  // Read older drafts without rewriting previously saved document numbers.
  const remainder = number.replace(/^(?:QT|INV|RC|IN|RE)-/, "");
  return remainder.replace(/^TR-/, "").replace(/^(?:\d{6}|\d{4})-/, "");
}

export function composeDocumentNumber(type: DocumentNumberType, issueDate: string, suffix: string) {
  const yearMonth = documentYearMonth(issueDate);
  return yearMonth && suffix ? `${documentPrefix(type)}-${yearMonth}-${suffix}` : "";
}

export function validDocumentNumber(number: string, type: DocumentNumberType, issueDate: string) {
  const yearMonth = documentYearMonth(issueDate);
  return Boolean(yearMonth) && new RegExp(`^${documentPrefix(type)}-${yearMonth}-\\d+$`).test(number);
}
