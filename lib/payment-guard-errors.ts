export class QuotationDependencyError extends Error {
  constructor(code: "OPTIMA_QUOTATION_HAS_INVOICES" | "OPTIMA_QUOTATION_BELOW_INVOICES" | "OPTIMA_QUOTATION_IDENTITY_IN_USE", readonly documentNumbers: string[]) { super(code); }
}

export function paymentGuardError(error: unknown): string | null {
  const message = String(error);
  const guards: Array<[string,string]> = [
    ["OPTIMA_SOURCE_NOT_ISSUED","ต้นฉบับยังเป็น Draft เตรียมร่างได้ แต่ต้องออกต้นฉบับก่อนยืนยันเอกสารนี้ / Issue the source document before issuing this document."],
    ["OPTIMA_INVOICE_LIMIT","ยอด Invoice รวมเกิน Quotation ต้นทาง บันทึกได้เฉพาะ Draft / Combined invoices exceed the source quotation. Save as Draft only."],
    ["OPTIMA_RECEIPT_LIMIT","ยอด Receipt รวมเกิน Invoice ต้นทาง บันทึกได้เฉพาะ Draft / Combined receipts exceed the invoice. Save as Draft only."],
    ["OPTIMA_QUOTATION_HAS_INVOICES","ยกเลิก Quotation ไม่ได้ เพราะมี Invoice ที่ออกแล้วอ้างอิงอยู่ / Cannot cancel a quotation referenced by issued invoices."],
    ["OPTIMA_QUOTATION_BELOW_INVOICES","ลดมูลค่า Quotation ก่อน VAT ต่ำกว่ายอด Invoice ที่ออกแล้วไม่ได้ / Quotation value before VAT cannot fall below issued invoices."],
    ["OPTIMA_QUOTATION_IDENTITY_IN_USE","เปลี่ยนลูกค้าหรือสกุลเงินไม่ได้ เพราะมี Invoice ที่ออกแล้วอ้างอิงอยู่ / Cannot change the customer or currency while issued invoices reference this quotation."],
    ["OPTIMA_ACTIVE_RECEIPTS","ยกเลิก Invoice ไม่ได้ เนื่องจากยังมี Receipt ใช้งานอยู่ / Cannot cancel an invoice with active receipts."],
    ["OPTIMA_INVOICE_REFERENCE_IN_USE","เปลี่ยนเลข Invoice ลูกค้า หรือสกุลเงินไม่ได้ เนื่องจากยังมี Receipt อ้างอิงอยู่ / Cannot change the invoice number, customer or currency while active receipts reference it."],
    ["OPTIMA_INVOICE_BELOW_RECEIPTS","ยอด Invoice ต้องไม่ต่ำกว่า Receipt ที่ออกแล้ว / Invoice amount cannot be reduced below issued receipts."],
    ["OPTIMA_SOURCE_QUOTATION_UNAVAILABLE","ไม่พบ Quotation ต้นทาง / Source quotation is unavailable."],
    ["OPTIMA_SOURCE_INVOICE_UNAVAILABLE","Invoice ต้นทางไม่มีหรือถูกยกเลิกแล้ว / Source invoice is unavailable or cancelled."],
  ];
  const description = guards.find(([code]) => message.includes(code))?.[1];
  if (!description) return null;
  if (!(error instanceof QuotationDependencyError)) return description;
  const shown = error.documentNumbers.slice(0, 5).join(", ");
  const extra = error.documentNumbers.length - 5;
  return `${description} Invoice: ${shown}${extra > 0 ? ` (+${extra})` : ""}`;
}
