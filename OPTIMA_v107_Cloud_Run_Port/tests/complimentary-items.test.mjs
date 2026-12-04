import test from 'node:test';
import assert from 'node:assert/strict';
import {calculatePricing,calculateLineGross,calculateLineAmount,reverseDiscountPercent} from '../lib/pricing.ts';
import {normalizeDocumentItems} from '../lib/document-items.ts';
import {pricingValuesFromQuotation} from '../lib/pricing-calculator-state.ts';
import {invoiceItemsFromQuotation} from '../lib/invoice-scope.ts';
test('Offered and Included contribute zero gross, discount, VAT and total across every calculation version and price basis',()=>{
 const billable={id:'paid',qty:2,unitPrice:120000,discount:10};
 for(const calculationVersion of [1,2,3])for(const priceMode of ['INCLUDE','EXCLUDE'])for(const amountDisplay of ['OFFERED','INCLUDED'])for(const mode of ['QUANTITY','AMOUNT','TEXT']){
  const free={id:'free',mode,amountDisplay,qty:500,unitPrice:99999999,amount:55000000,discount:reverseDiscountPercent(99999999,23456),discountPrecision:6,...(mode==='QUANTITY'?{netUnitPrice:23456}:{})};
  assert.equal(calculateLineGross(free,calculationVersion),0);assert.equal(calculateLineAmount(free,calculationVersion),0);
  const context={calculationVersion,priceMode,vatRate:7,documentDiscount:1000,documentType:'QUOTATION'};
  assert.deepEqual(calculatePricing({...context,items:[billable,free]}),calculatePricing({...context,items:[billable]}));
 }
});
test('server preserves billable inputs under complimentary labels and rejects invalid types, labels and use outside Quotations',()=>{
 const original={id:'a',mode:'QUANTITY',qty:3,unitPrice:120000,discount:reverseDiscountPercent(120000,95000),discountPrecision:6,netUnitPrice:95000,description:'Training',details:'Scope',unit:'Day',amountDisplay:'OFFERED'};
 const saved=normalizeDocumentItems([original],false,true)[0];for(const key of ['qty','unitPrice','discount','discountPrecision','netUnitPrice','amountDisplay'])assert.equal(saved[key],original[key]);
 const {amountDisplay,...billable}=saved;assert.equal(calculateLineAmount(billable,3),285000);
 const direct=normalizeDocumentItems([{id:'b',mode:'AMOUNT',amount:500000,amountDisplay:'INCLUDED'}],false,true)[0];assert.equal(direct.amount,500000);assert.equal(calculateLineAmount(direct,3),0);
 for(const amountDisplay of ['CUSTOM','NUMBER','offered',true,{},['INCLUDED'],null])assert.throws(()=>normalizeDocumentItems([{...original,amountDisplay}],false,true));
 for(const quotation of [false,undefined])assert.throws(()=>normalizeDocumentItems([original],false,quotation));
});
test('Pricing import never turns stored complimentary prices into billable calculator inputs',()=>{
 const source={documentType:'QUOTATION',calculationVersion:3,clientCompany:'Client',currency:'THB',priceMode:'EXCLUDE',vatRate:7,documentDiscount:0,items:[{id:'free',category:'Training',description:'Training Delivery',qty:5,unitPrice:80000,discount:10,amountDisplay:'INCLUDED'},{id:'paid',category:'Materials',description:'Materials',qty:100,unitPrice:300,discount:0}]};
 const {values,mappedItems,unmappedItems}=pricingValuesFromQuotation(source);assert.equal(values.days,null);assert.equal(values.deliveryRate,null);assert.equal(values.materialRate,300);assert.equal(mappedItems,1);assert.equal(unmappedItems,1);
});
test('Invoice separate-scope import keeps complimentary descriptions as non-financial text and never carries Quotation-only labels',()=>{
 const source={programTitle:'Program',items:[{description:'Training',details:'Paid scope'},{description:'Coaching',details:'Included scope',amountDisplay:'INCLUDED'}]};const before=JSON.stringify(source);let n=0;
 const items=invoiceItemsFromQuotation(source,'SEPARATE','en',()=>String(++n));assert.equal(items[0].mode,'AMOUNT');assert.equal(items[1].mode,'TEXT');assert.equal(items[1].description,'Coaching');assert.equal(items[1].details,'Included scope');assert.equal(items[1].amountDisplay,undefined);assert.equal(calculatePricing({items}).total,0);assert.equal(JSON.stringify(source),before);
});
