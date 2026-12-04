import { roundMoney, reverseDiscountPercent, type PricingItem } from "./pricing";
import {validateRichFields,type RichFields} from './rich-text';
export type DocumentItem = PricingItem & { richText?:RichFields; id: string; category: string; description: string; details: string; quantityText: string; unit: string; qty: number; unitPrice: number; discount: number; amount: number; mode: "QUANTITY" | "AMOUNT" | "TEXT" };
function text(value: unknown, max: number) {
  if (value == null) return "";
  if (typeof value !== "string" || value.length > max) throw new Error("ข้อความไม่ถูกต้องหรือยาวเกินไป / Invalid text field.");
  return value;
}
export function monetaryNumber(value: unknown, max: number, integer = false): number {
  if (value == null || value === "") return 0;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max || (integer && !Number.isInteger(value))) throw new Error("ตัวเลขไม่ถูกต้อง / Invalid numeric value.");
  return value;
}
export function validDocumentDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
export function normalizeDocumentItems(value: unknown, legacyPrecision = false, quotation = false,invoice=false): DocumentItem[] {
  if (!Array.isArray(value) || !value.length || value.length > 500) throw new Error("เอกสารต้องมี 1-500 รายการ / A document must contain 1-500 items.");
  const seen = new Set<string>();
  const money = (value: unknown, max: number) => { const n = monetaryNumber(value,max); if (!legacyPrecision && roundMoney(n) !== n) throw new Error("Money and discounts support up to 2 decimal places"); return n; };
  return value.map((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error("รายการไม่ถูกต้อง / Invalid item.");
    const item = entry as Record<string, unknown>;
    if(item.amountDisplay!==undefined&&(!quotation||typeof item.amountDisplay!=='string'||!['OFFERED','INCLUDED'].includes(item.amountDisplay)))throw new Error('Offered / Included is available only for Quotation items');
    validateRichFields(item.richText,item,['description','details']);
    const mode = item.mode === undefined ? "QUANTITY" : item.mode;
    if (mode !== "QUANTITY" && mode !== "AMOUNT" && mode !== "TEXT") throw new Error("รูปแบบรายการไม่ถูกต้อง / Invalid item type.");
    const id = text(item.id, 100) || crypto.randomUUID();
    if (seen.has(id)) throw new Error("รหัสรายการซ้ำ / Duplicate item identifier.");
    seen.add(id);
    const enhanced=mode!=="TEXT" && item.discountPrecision===6;
    if(item.discountPrecision!==undefined && item.discountPrecision!==6)throw new Error("Invalid discount precision");
    if(!quotation&&!invoice && (item.discountPrecision!==undefined || item.netUnitPrice!==undefined))throw new Error("Net unit pricing is available only for Quotations and Invoices");
    if(mode!=="TEXT" && item.netUnitPrice!==undefined && (!enhanced || mode!=="QUANTITY"))throw new Error("Net unit price requires a quantity-based Quotation or Invoice item");
    const discount=mode==="TEXT"?0:enhanced?monetaryNumber(item.discount,100):money(item.discount,100);
    if(enhanced && Number(discount.toFixed(6))!==discount)throw new Error("Discount supports up to 6 decimal places");
    const enhancedFields:Pick<PricingItem,'discountPrecision'|'netUnitPrice'>={};
    if(enhanced){
      enhancedFields.discountPrecision=6;
      if(item.netUnitPrice!==undefined){
        const unitPrice=money(item.unitPrice,100000000000),net=monetaryNumber(item.netUnitPrice,100000000000);
        if(roundMoney(net)!==net)throw new Error("Net unit price supports up to 2 decimal places");
        if(net>unitPrice)throw new Error("Net unit price cannot exceed the full unit price");
        if(discount!==reverseDiscountPercent(unitPrice,net))throw new Error("Discount does not match the net unit price");
        enhancedFields.netUnitPrice=net;
      }
    }
    return { ...enhancedFields, ...(item.amountDisplay?{amountDisplay:item.amountDisplay as PricingItem['amountDisplay']}:{}), ...(item.richText?{richText:item.richText as RichFields}:{}), id, mode, category: text(item.category, 500), description: text(item.description, 5000), details: text(item.details, 50000), quantityText: text(item.quantityText, 500), unit: text(item.unit, 100),
      amount: mode === "AMOUNT" ? money(item.amount, 100000000000) : 0,
      qty: mode === "QUANTITY" ? monetaryNumber(item.qty, 1000000) : 0,
      unitPrice: mode === "QUANTITY" ? money(item.unitPrice, 100000000000) : 0,
      discount,
    };
  });
}
