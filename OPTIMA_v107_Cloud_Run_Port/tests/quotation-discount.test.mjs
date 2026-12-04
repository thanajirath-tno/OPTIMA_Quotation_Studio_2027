import test from 'node:test';
import assert from 'node:assert/strict';
import {reverseDiscountPercent,calculateLineAmount,calculatePricing} from '../lib/pricing.ts';
import {normalizeDocumentItems} from '../lib/document-items.ts';
import {pricingValuesFromQuotation,pricingDraftFromValues,pricingCalculationItems,validQuotationDiscountContext} from '../lib/pricing-calculator-state.ts';
import {invoiceItemsFromQuotation} from '../lib/invoice-scope.ts';
const item=(unitPrice,netUnitPrice,qty=1)=>({id:'q',mode:'QUANTITY',description:'Training Delivery',category:'Training',details:'Scope',unit:'Day',unitPrice,qty,discount:reverseDiscountPercent(unitPrice,netUnitPrice),netUnitPrice,discountPrecision:6});
test('Quotation reverse pricing derives six decimal percent while preserving the exact entered net money',()=>{
 for(const [full,net,rate] of [[120000,95000,20.833333],[3,2,33.333333],[0.335,0.33,1.492537],[100,100,0],[100,0,100],[0,0,0],[99999999.99,99999999.98,0]]){
  const row=item(full,net,3);assert.equal(row.discount,rate);assert.equal(calculateLineAmount(row,3),Number((net*3).toFixed(2)));assert.doesNotThrow(()=>normalizeDocumentItems([row],full===0.335,true));
 }
 const row=item(120000,95000,3),totals=calculatePricing({documentType:'QUOTATION',items:[row],calculationVersion:3,priceMode:'EXCLUDE',vatRate:7});
 assert.deepEqual(totals,{gross:360000,lineDiscount:75000,documentDiscount:0,beforeVat:285000,vat:19950,total:304950,withholdingTax:0,amountDue:304950});
 assert.equal(calculatePricing({items:[item(120000,106800)],calculationVersion:3,priceMode:'INCLUDE',vatRate:7}).total,106800);
 assert.equal(calculateLineAmount(item(3,2,1.5),3),3);
});
test('Six-digit manual discount is calculated as an exact decimal, not rounded to two percentage digits',()=>{
 const row={id:'q',mode:'QUANTITY',qty:3,unitPrice:10000,discount:12.345678,discountPrecision:6};
 assert.equal(calculateLineAmount(row,3),26296.30);assert.equal(calculateLineAmount(row,2),26296.30);
 const t=calculatePricing({items:[row],calculationVersion:3,vatRate:7});assert.equal(t.lineDiscount,3703.70);assert.equal(t.vat,1840.74);assert.equal(t.total,28137.04);
 assert.equal(calculateLineAmount({...row,discountPrecision:undefined},3),26295,'Unflagged historical behavior is unchanged');
});
test('Net target remains authoritative even when rounded percent would change the result on eight-digit prices',()=>{
 const row=item(99999999.99,98765432.10,5);assert.equal(row.discount,1.234568);assert.equal(calculateLineAmount(row,3),493827160.50);assert.notEqual(calculateLineAmount({...row,netUnitPrice:undefined},3),calculateLineAmount(row,3));
});
test('Quotation validation rejects mismatched rates, over-full prices, extra decimals and use on invoice/receipt',()=>{
 const good=item(120000,95000);for(const bad of [{...good,netUnitPrice:120000.01},{...good,discount:20},{...good,discount:20.8333331},{...good,netUnitPrice:95000.001},{...good,netUnitPrice:-1},{...good,discountPrecision:5}])assert.throws(()=>normalizeDocumentItems([bad],false,true));
 assert.throws(()=>normalizeDocumentItems([good]));assert.throws(()=>normalizeDocumentItems([{mode:'AMOUNT',amount:100,discount:12.345678}],false,false));
 assert.equal(calculateLineAmount({...good,mode:'TEXT'},3),0);assert.equal(normalizeDocumentItems([{...good,mode:'TEXT'}],false,true)[0].discount,0);
});
test('Quotation to Pricing round-trip retains net targets, manual precision and VAT totals; edits invalidate stale imported targets',()=>{
 const row=item(99999999.99,98765432.10,5),source={documentType:'QUOTATION',calculationVersion:3,items:[row],clientCompany:'QA',currency:'THB',vatRate:7,priceMode:'EXCLUDE',documentDiscount:123.45};
 const {values}=pricingValuesFromQuotation(source);assert.equal(validQuotationDiscountContext(values.quotationDiscounts),true);assert.equal(calculateLineAmount(pricingCalculationItems(values)[1],3),493827160.50);
 const recreated=pricingDraftFromValues(values,'en');assert.equal(calculatePricing({...source,...recreated}).total,calculatePricing(source).total);
 values.deliveryRate=100;assert.equal(pricingCalculationItems(values)[1].netUnitPrice,undefined);
 const invoice=invoiceItemsFromQuotation(source,'SEPARATE','en',()=> 'invoice-row');assert.equal(invoice[0].amount,0);assert.equal(invoice[0].discountPrecision,undefined);assert.equal(invoice[0].netUnitPrice,undefined);
});
