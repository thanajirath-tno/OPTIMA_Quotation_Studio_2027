import { calculateLineAmount, calculateDocumentDiscount, reverseDiscountPercent, roundMoney, isComplimentary, type PricingItem } from "./pricing";
export type QuotationDiscountContext = Partial<Record<"prep"|"delivery"|"material", {unitPrice:number;discount:number;discountPrecision:6;netUnitPrice?:number}>> & {documentDiscount?:{subtotal:number;amount:number;percent:number}};
export function validQuotationDiscountContext(value:unknown):value is QuotationDiscountContext {
 if(!value||typeof value!=="object"||Array.isArray(value))return false;
 return Object.entries(value).every(([key,row])=>{
  if(!row||typeof row!=="object"||Array.isArray(row))return false;
  const r=row as Record<string,unknown>;
  if(key==="documentDiscount")return Object.keys(r).length===3&&Object.keys(r).every(k=>["subtotal","amount","percent"].includes(k))&&[r.subtotal,r.amount,r.percent].every(n=>typeof n==="number"&&Number.isFinite(n)&&n>=0)&&Number(r.amount)<=Number(r.subtotal)&&Number(r.percent)<=100&&Number(Number(r.amount).toFixed(2))===r.amount&&["prep","delivery","material"].some(k=>k in value);
  if(!["prep","delivery","material"].includes(key))return false;
  if(Object.keys(r).some(k=>!["unitPrice","discount","discountPrecision","netUnitPrice"].includes(k)))return false;
  const n=(x:unknown,max:number,digits:number)=>typeof x==="number"&&Number.isFinite(x)&&x>=0&&x<=max&&Number(x.toFixed(digits))===x;
  if(r.discountPrecision!==6||!n(r.unitPrice,1e11,12)||!n(r.discount,100,6))return false;
  return r.netUnitPrice===undefined||n(r.netUnitPrice,1e11,2)&&Number(r.netUnitPrice)<=Number(r.unitPrice)&&r.discount===reverseDiscountPercent(Number(r.unitPrice),Number(r.netUnitPrice));
 });
}
export type PricingValues = {
  quotationDiscounts?: QuotationDiscountContext;
  calculationVersion?: number;
  client: string;
  days: number | null;
  participants: number | null;
  prepUnits: number | null;
  prepRate: number | null;
  prepDiscount: number | null;
  deliveryRate: number | null;
  deliveryDiscount: number | null;
  materialRate: number | null;
  materialDiscount: number | null;
  extraDiscount: number | null;
  vatRate: number | null;
  currency: string;
  priceMode: "EXCLUDE" | "INCLUDE";
  trainerCost: number | null;
  preparationCost: number | null;
  materialCost: number | null;
  travelCost: number | null;
  otherCost: number | null;
  targetMargin: number | null;
  minimumMargin: number | null;
};

export const blankPricingValues = (): PricingValues => ({
  calculationVersion:3, client: "", days: null, participants: null, prepUnits: null,
  prepRate: null, prepDiscount: null, deliveryRate: null, deliveryDiscount: null,
  materialRate: null, materialDiscount: null, extraDiscount: null, vatRate: null,
  currency: "", priceMode: "EXCLUDE", trainerCost: null, preparationCost: null,
  materialCost: null, travelCost: null, otherCost: null, targetMargin: null,
  minimumMargin: null,
});

export type PricingQuotationSource = {
  documentType: string;
  calculationVersion?: number;
  pricingContext?: Partial<PricingValues>;
  clientCompany: string;
  currency: string;
  vatRate: number;
  priceMode: "EXCLUDE" | "INCLUDE";
  documentDiscount: number;
  items: Array<PricingItem & { category: string; description: string; qty: number; unitPrice: number; discount: number }>;
};

export type PricingQuotationDraft = {
  clientCompany: string;
  currency: string;
  vatRate: number;
  priceMode: "EXCLUDE" | "INCLUDE";
  documentDiscount: number;
  items: Array<{ category: string; description: string; details: string; qty: number; unit: string; unitPrice: number; discount: number; discountPrecision?:6; netUnitPrice?:number }>;
};

const amount = (value: unknown) => Math.max(0, Number(value) || 0);
const percent = (value: unknown) => Math.min(100, amount(value));

export function pricingCalculationItems(values:PricingValues):PricingItem[] {
 const keys=["prep","delivery","material"] as const;
 const rows=[{qty:amount(values.prepUnits),unitPrice:amount(values.prepRate),discount:percent(values.prepDiscount)}, {qty:amount(values.days),unitPrice:amount(values.deliveryRate),discount:percent(values.deliveryDiscount)}, {qty:amount(values.participants),unitPrice:amount(values.materialRate),discount:percent(values.materialDiscount)}];
 return rows.map((row,i)=>{
  const context=values.quotationDiscounts?.[keys[i]];
  return context&&context.unitPrice===row.unitPrice&&context.discount===row.discount?{...row,discountPrecision:6 as const,...(context.netUnitPrice===undefined?{}:{netUnitPrice:context.netUnitPrice})}:row;
 });
}

export function pricingDocumentDiscount(values:PricingValues,subtotal:number):number {
 const context=values.quotationDiscounts?.documentDiscount;
 return context&&context.subtotal===roundMoney(subtotal)&&context.percent===percent(values.extraDiscount)?Math.min(context.amount,roundMoney(subtotal)):calculateDocumentDiscount(subtotal,percent(values.extraDiscount),values.calculationVersion);
}

export function pricingValuesFromQuotation(source: PricingQuotationSource) {
  const values = blankPricingValues();
  values.client = source.clientCompany;
  values.currency = source.currency;
  values.vatRate = percent(source.vatRate);
  values.priceMode = source.priceMode === "INCLUDE" ? "INCLUDE" : "EXCLUDE";
  values.calculationVersion = source.calculationVersion ?? 2;

  const used = new Set<number>();
  const locate = (descriptions: string[], categories: string[]) => {
    let index = source.items.findIndex((item, i) => !isComplimentary(item) && !used.has(i) && (!item.mode || item.mode === 'QUANTITY') && descriptions.includes(item.description.trim().toLowerCase()));
    if (index < 0) index = source.items.findIndex((item, i) => !isComplimentary(item) && !used.has(i) && (!item.mode || item.mode === 'QUANTITY') && categories.includes(item.category.trim().toLowerCase()));
    if (index >= 0) used.add(index);
    return index >= 0 ? source.items[index] : null;
  };

  const prep = locate(["preparation / customization"], ["design", "ออกแบบหลักสูตร"]);
  const delivery = locate(["training delivery"], ["training", "อบรม"]);
  const materials = locate(["materials"], ["materials", "เอกสารประกอบ"]);
  if (prep) { values.prepUnits = amount(prep.qty); values.prepRate = amount(prep.unitPrice); values.prepDiscount = percent(prep.discount); }
  if (delivery) { values.days = amount(delivery.qty); values.deliveryRate = amount(delivery.unitPrice); values.deliveryDiscount = percent(delivery.discount); }
  if (materials) { values.participants = amount(materials.qty); values.materialRate = amount(materials.unitPrice); values.materialDiscount = percent(materials.discount); }

  const contexts:QuotationDiscountContext={};
  for(const [key,item] of [["prep",prep],["delivery",delivery],["material",materials]] as const)if(item?.discountPrecision===6)contexts[key]={unitPrice:item.unitPrice,discount:item.discount,discountPrecision:6,...(item.netUnitPrice===undefined?{}:{netUnitPrice:item.netUnitPrice})};
  if(Object.keys(contexts).length)values.quotationDiscounts=contexts;
  const allLineNet = source.items.reduce((sum, item) => sum + calculateLineAmount(item, source.calculationVersion), 0);
  values.extraDiscount = allLineNet > 0 ? percent(amount(source.documentDiscount) / allLineNet * 100) : 0;
  if(values.quotationDiscounts&&source.documentDiscount>0)values.quotationDiscounts.documentDiscount={subtotal:roundMoney(allLineNet),amount:amount(source.documentDiscount),percent:values.extraDiscount};
  for (const key of ["trainerCost", "preparationCost", "materialCost", "travelCost", "otherCost", "targetMargin", "minimumMargin"] as const) {
    const value = source.pricingContext?.[key];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) values[key] = value;
  }
  return { values, mappedItems: used.size, unmappedItems: source.items.length - used.size };
}

export function pricingDraftFromValues(values: PricingValues, lang: "th" | "en"): PricingQuotationDraft {
  const rows=pricingCalculationItems(values);
  const prepNet = calculateLineAmount(rows[0], values.calculationVersion);
  const deliveryNet = calculateLineAmount(rows[1], values.calculationVersion);
  const materialsNet = calculateLineAmount(rows[2], values.calculationVersion);
  const discountFields = (rawDiscount: unknown, row: PricingItem) => {
    const d = percent(rawDiscount);
    if (row.discountPrecision === 6) {
      return { discount: d, discountPrecision: 6 as const, ...(row.netUnitPrice === undefined ? {} : { netUnitPrice: row.netUnitPrice }) };
    }
    if (roundMoney(d) !== d) {
      return { discount: Number(d.toFixed(6)), discountPrecision: 6 as const };
    }
    return { discount: d };
  };
  return {
    clientCompany: values.client,
    currency: values.currency || "THB",
    vatRate: roundMoney(percent(values.vatRate)),
    priceMode: values.priceMode,
    documentDiscount: roundMoney(pricingDocumentDiscount(values,prepNet+deliveryNet+materialsNet)),
    items: [
      { category: lang === "th" ? "ออกแบบหลักสูตร" : "Design", description: "Preparation / Customization", details: "Course design & project preparation", qty: amount(values.prepUnits), unit: lang === "th" ? "โครงการ" : "Project", unitPrice: amount(values.prepRate), ...discountFields(values.prepDiscount, rows[0]) },
      { category: lang === "th" ? "อบรม" : "Training", description: "Training Delivery", details: "Standard delivery rate / training day", qty: amount(values.days), unit: lang === "th" ? "วัน" : "Day", unitPrice: amount(values.deliveryRate), ...discountFields(values.deliveryDiscount, rows[1]) },
      { category: lang === "th" ? "เอกสารประกอบ" : "Materials", description: "Materials", details: "Training materials / participant", qty: amount(values.participants), unit: lang === "th" ? "คน" : "Participant", unitPrice: amount(values.materialRate), ...discountFields(values.materialDiscount, rows[2]) },
    ],
  };
}
