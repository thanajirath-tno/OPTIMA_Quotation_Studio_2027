export type PricingItem = { amountDisplay?: "OFFERED" | "INCLUDED"; qty?: number; unitPrice?: number; discount?: number; mode?: "QUANTITY" | "AMOUNT" | "TEXT"; amount?: number; discountPrecision?: 6; netUnitPrice?: number };
export const isComplimentary=(item:Pick<PricingItem,'amountDisplay'>)=>item.amountDisplay==='OFFERED'||item.amountDisplay==='INCLUDED';
export const complimentaryLabel=(item:Pick<PricingItem,'amountDisplay'>)=>item.amountDisplay==='OFFERED'?'Offered':item.amountDisplay==='INCLUDED'?'Included':'';
export type PricingInput = { items?: unknown; priceMode?: "EXCLUDE" | "INCLUDE"; vatRate?: number; documentDiscount?: number; documentType?: string; withholdingTaxRate?: number; calculationVersion?: number };
export type PricingSummary = { gross: number; lineDiscount: number; documentDiscount: number; beforeVat: number; vat: number; total: number; withholdingTax: number; amountDue: number };

const nonNegative = (value: unknown) => Math.max(0, Number(value) || 0);
export const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const percentage = (value: unknown) => Math.min(100, nonNegative(value));

// Version 3 uses decimal fractions and integer cents. Versions 1–2 remain
// unchanged so opening historical records cannot change recorded money.
const roundedRatio=(n:bigint,d:bigint)=>(n+d/2n)/d;
function fraction(value:unknown):[bigint,bigint]{
 const n=nonNegative(value);if(!Number.isFinite(n))return [0n,1n];
 const [mantissa,exponent='0']=String(n).toLowerCase().split('e');const [whole,decimal='']=mantissa.split('.');
 const scale=decimal.length-Number(exponent),digits=BigInt(whole+decimal);
 return scale>=0?[digits,10n**BigInt(scale)]:[digits*10n**BigInt(-scale),1n];
}
const cents=(value:unknown)=>{const[n,d]=fraction(value);return roundedRatio(n*100n,d);};
const fromCents=(value:bigint)=>Number(value)/100;
function grossCents(item:PricingItem){if(isComplimentary(item)||item.mode==='TEXT')return 0n;if(item.mode==='AMOUNT')return cents(item.amount);const[q,d]=fraction(item.qty);return roundedRatio(q*cents(item.unitPrice),d);}
/** Explicit per-line opt-in keeps every historical calculation version unchanged. */
export function reverseDiscountPercent(unitPrice:number,netUnitPrice:number):number {
 const [fullN,fullD]=fraction(unitPrice),[netN,netD]=fraction(netUnitPrice);
 if(fullN===0n)return 0;
 const full=fullN*netD,net=netN*fullD;
 return Number(roundedRatio((full-(net>full?full:net))*100000000n,full))/1000000;
}
function netCents(item:PricingItem){
 if(isComplimentary(item))return 0n;
 if(item.mode==='TEXT')return 0n;
 if(item.discountPrecision===6&&item.mode!=='AMOUNT'&&item.netUnitPrice!==undefined){const[q,d]=fraction(item.qty);return roundedRatio(q*cents(item.netUnitPrice),d);}
 if(item.discountPrecision===6){const[n,d]=fraction(percentage(item.discount));return roundedRatio(grossCents(item)*(100n*d-n),100n*d);}
 return roundedRatio(grossCents(item)*(10000n-cents(percentage(item.discount))),10000n);
}
export function calculateDocumentDiscount(amount:number,percent:number,calculationVersion=2){return calculationVersion===3?fromCents(roundedRatio(cents(amount)*cents(percentage(percent)),10000n)):roundMoney(amount*percentage(percent)/100);}
function calculateExactPricing(input:PricingInput,items:PricingItem[]):PricingSummary{
 const gross=items.reduce((sum,item)=>sum+grossCents(item),0n),net=items.reduce((sum,item)=>sum+netCents(item),0n);
 const requestedDiscount=cents(input.documentDiscount),discount=requestedDiscount>net?net:requestedDiscount,after=net-discount,rate=cents(percentage(input.vatRate));
 const before=input.priceMode==='INCLUDE'?roundedRatio(after*10000n,10000n+rate):after;
 const vat=input.priceMode==='INCLUDE'?after-before:roundedRatio(before*rate,10000n),total=before+vat;
 const withheld=['INVOICE','RECEIPT'].includes(input.documentType??'')&&input.withholdingTaxRate===3?roundedRatio(before*3n,100n):0n;
 return {gross:fromCents(gross),lineDiscount:fromCents(gross-net),documentDiscount:fromCents(discount),beforeVat:fromCents(before),vat:fromCents(vat),total:fromCents(total),withholdingTax:fromCents(withheld),amountDue:fromCents(total-withheld)};
}

export function calculateLineGross(item: PricingItem, calculationVersion = 2) {
  if(isComplimentary(item))return 0;
  if(calculationVersion===3)return fromCents(grossCents(item));
  const rate = calculationVersion === 1 ? nonNegative(item.unitPrice) : roundMoney(nonNegative(item.unitPrice));
  const gross = item.mode === "TEXT" ? 0 : item.mode === "AMOUNT" ? nonNegative(item.amount) : nonNegative(item.qty) * rate;
  return calculationVersion === 1 ? gross : roundMoney(gross);
}
export function calculateLineAmount(item: PricingItem, calculationVersion = 2) {
  if(isComplimentary(item))return 0;
  if(calculationVersion===3 || item.discountPrecision===6 && (item.mode==='TEXT'||item.netUnitPrice!==undefined))return fromCents(netCents(item));
  if(item.discountPrecision===6&&calculationVersion===1)return calculateLineGross(item,1)*(1-percentage(item.discount)/100);
  if(item.discountPrecision===6){const gross=calculateLineGross(item,calculationVersion);const[n,d]=fraction(percentage(item.discount));return fromCents(roundedRatio(cents(gross)*(100n*d-n),100n*d));}
  const gross = calculateLineGross(item, calculationVersion);
  const net = gross * (1 - (calculationVersion === 1 ? percentage(item.discount) : roundMoney(percentage(item.discount))) / 100);
  return calculationVersion === 1 ? net : roundMoney(net);
}

export function calculatePricing(input: PricingInput): PricingSummary {
  const sourceItems: PricingItem[] = Array.isArray(input.items)
    ? input.items.filter((item): item is PricingItem => Boolean(item) && typeof item === "object")
    : [];
  const items = sourceItems;
  if(input.calculationVersion===3)return calculateExactPricing(input,items);
  const gross = items.reduce((sum, item) => sum + calculateLineGross(item, input.calculationVersion), 0);
  const lineDiscount = items.reduce((sum, item) => {
    const base = calculateLineGross(item, input.calculationVersion);
    return sum + base - calculateLineAmount(item, input.calculationVersion);
  }, 0);
  const documentDiscount = input.calculationVersion === 1 ? Math.min(nonNegative(input.documentDiscount), Math.max(0, gross - lineDiscount)) : Math.min(roundMoney(nonNegative(input.documentDiscount)), roundMoney(Math.max(0, gross - lineDiscount)));
  const afterDiscount = Math.max(0, gross - lineDiscount - documentDiscount);
  const rate = percentage(input.vatRate) / 100;
  const beforeVat = Math.round((input.priceMode === "INCLUDE" && rate ? afterDiscount / (1 + rate) : afterDiscount) * 100) / 100;
  const vat = input.priceMode === "INCLUDE"
    ? (Math.round(afterDiscount * 100) - Math.round(beforeVat * 100)) / 100
    : Math.round(beforeVat * rate * 100) / 100;
  const total = (Math.round(beforeVat * 100) + Math.round(vat * 100)) / 100;
  // The withholding base is the discounted service amount exclusive of VAT.
  // Round monetary values to cents before computing the actual payment amount.
  const withholdingTax = (input.documentType === "INVOICE" || input.documentType === "RECEIPT") && input.withholdingTaxRate === 3
    ? Math.round(Math.round(beforeVat * 100) * 3 / 100) / 100 : 0;
  const amountDue = (Math.round(total * 100) - Math.round(withholdingTax * 100)) / 100;
  return { gross, lineDiscount, documentDiscount, beforeVat, vat, total, withholdingTax, amountDue };
}
