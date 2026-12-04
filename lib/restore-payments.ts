import { issuedRecord, recordedBeforeVatMinor } from "./reconciliation";
import type { documents } from "../db/schema";
type Document=typeof documents.$inferSelect;
// Preview the same amount/reference policy enforced by the database triggers.
// The triggers still decide inside the transaction if another writer races.
export function validateRestorePayments(rows:Document[],newIds:string[]) {
  const ids=new Set(newIds),byId=new Map(rows.map(row=>[row.id,row])),byNo=new Map(rows.map(row=>[row.documentNo,row]));
  for(const row of rows) {
    if(!ids.has(row.id) || row.status==="CANCELLED")continue;
    const value=JSON.parse(row.payload),quotation=value.relatedQuotationId?byId.get(value.relatedQuotationId):null;
    if(value.relatedQuotationId && (!quotation || quotation.documentType!=="QUOTATION"))throw new Error("Restore has an unavailable source quotation");
    if(row.documentType==="INVOICE" && quotation && issuedRecord(row)) {
      const billed=rows.filter(other=>other.documentType==="INVOICE"&&issuedRecord(other)&&JSON.parse(other.payload).relatedQuotationId===quotation.id).reduce((sum,other)=>sum+recordedBeforeVatMinor(other),0);
      if(billed>recordedBeforeVatMinor(quotation))throw new Error("Restore would exceed the source quotation. No database records were restored; review historical invoices in a separate recovery environment.");
    }
    const invoiceNo=String(value.relatedInvoiceNo??"").trim();
    if(row.documentType==="RECEIPT" && invoiceNo) {
      const invoice=byNo.get(invoiceNo);
      if(!invoice || invoice.documentType!=="INVOICE" || invoice.status==="CANCELLED")throw new Error("Restore has an unavailable active source invoice");
      if(invoice.currency!==row.currency || invoice.clientCompany!==row.clientCompany)throw new Error("Receipt restore customer/currency differs from its invoice");
      if(issuedRecord(row)) {
        const receipts=rows.filter(other=>other.documentType==="RECEIPT"&&issuedRecord(other)&&String(JSON.parse(other.payload).relatedInvoiceNo??"").trim()===invoiceNo);
        if(receipts.reduce((sum,other)=>sum+recordedBeforeVatMinor(other),0)>recordedBeforeVatMinor(invoice) || receipts.reduce((sum,other)=>sum+other.totalMinor,0)>invoice.totalMinor)throw new Error("Restore would exceed the invoice. No database records were restored; review historical receipts in a separate recovery environment.");
      }
    }
  }
}
