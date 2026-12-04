import { calculatePricing } from "./pricing";

export type FinancialRecord = {id: string; documentNo: string; documentType: string; status: string; totalMinor: number; payload: string};
export type PaymentSummary = {
  status: "UNPAID" | "PARTIAL" | "PAID"; currency: string;
  invoiceBeforeVatMinor: number; receivedBeforeVatMinor: number;
  invoiceTotalMinor: number; settledTotalMinor: number; cashReceivedMinor: number; withholdingMinor: number;
  outstandingMinor: number; excessMinor: number; receiptCount: number; warnings: string[];
};
export const issuedRecord = (record: FinancialRecord) => !["DRAFT", "SAVED", "CANCELLED"].includes(record.status);
export function recordedBeforeVatMinor(record: FinancialRecord): number {
  const payload = JSON.parse(record.payload);
  const vat = Math.min(100, Math.max(0, Number(payload.vatRate) || 0));
  // Both VAT modes save an integer total of base cents + VAT cents. Inverting
  // that recorded total avoids recalculating historical line-rounding rules.
  return Math.round(record.totalMinor / (1 + vat / 100));
}
export function paymentSummary(invoice: FinancialRecord, records: FinancialRecord[]): PaymentSummary {
  const payload = JSON.parse(invoice.payload);
  const receipts = records.filter(record => record.documentType === "RECEIPT" && issuedRecord(record) && String(JSON.parse(record.payload).relatedInvoiceNo??"").trim() === invoice.documentNo);
  let cash = 0, withholding = 0, receivedBase = 0;
  const warnings = new Set<string>();
  for (const receipt of receipts) {
    const value = JSON.parse(receipt.payload);
    const base = recordedBeforeVatMinor(receipt);
    const withheld = value.withholdingTaxRate === 3 ? Math.round(base * 3 / 100) : 0;
    withholding += withheld; cash += receipt.totalMinor - withheld; receivedBase += base;
    if ((Number(value.vatRate) || 0) !== (Number(payload.vatRate) || 0)) warnings.add("Receipt VAT rate differs from the invoice. Review the tax amounts.");
    const computed = calculatePricing({...value,calculationVersion:value.calculationVersion??1});
    if (Math.round(computed.total * 100) !== receipt.totalMinor) warnings.add("A receipt's recorded total differs from its payload. Review the original document.");
  }
  const settled = cash + withholding;
  if (receivedBase > recordedBeforeVatMinor(invoice) || settled > invoice.totalMinor) warnings.add("Existing receipts exceed the invoice. No historical documents have been changed.");
  return {status: settled <= 0 ? "UNPAID" : settled >= invoice.totalMinor ? "PAID" : "PARTIAL",currency:String(payload.currency??"THB"),invoiceBeforeVatMinor:recordedBeforeVatMinor(invoice),receivedBeforeVatMinor:receivedBase,invoiceTotalMinor:invoice.totalMinor,settledTotalMinor:settled,cashReceivedMinor:cash,withholdingMinor:withholding,outstandingMinor:Math.max(0,invoice.totalMinor-settled),excessMinor:Math.max(0,settled-invoice.totalMinor),receiptCount:receipts.length,warnings:[...warnings]};
}
