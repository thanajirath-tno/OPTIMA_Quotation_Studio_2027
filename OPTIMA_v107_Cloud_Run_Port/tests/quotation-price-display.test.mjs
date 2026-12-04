import test from 'node:test';
import assert from 'node:assert/strict';
import {quotationPricePairs} from '../lib/quotation-price-display.ts';
import {calculatePricing,reverseDiscountPercent} from '../lib/pricing.ts';
import {validateDocumentFields} from '../lib/document-validation.ts';

test('stacked unit and total prices use the existing per-line calculation for every version without changing totals',()=>{
 for(const calculationVersion of [1,2,3]){
  const item={mode:'QUANTITY',qty:2,unitPrice:120000,discount:20};const input={documentType:'QUOTATION',calculationVersion,items:[item],vatRate:7,documentDiscount:1000};const before=calculatePricing(input);
  assert.deepEqual(quotationPricePairs(item,calculationVersion),{unit:{full:120000,net:96000,discounted:true},amount:{full:240000,net:192000,discounted:true}});
  assert.deepEqual(calculatePricing({...input,discountPresentation:'PRICES'}),before);
 }
});
test('stacked prices retain exact net targets, fractional quantities and two-decimal comparison without duplicate prices',()=>{
 const item={qty:2.5,unitPrice:12000000,discount:reverseDiscountPercent(12000000,9500000),discountPrecision:6,netUnitPrice:9500000};
 assert.deepEqual(quotationPricePairs(item,3),{unit:{full:12000000,net:9500000,discounted:true},amount:{full:30000000,net:23750000,discounted:true}});
 assert.equal(quotationPricePairs({qty:1,unitPrice:30000,discount:0},3).amount.discounted,false);
 assert.equal(quotationPricePairs({qty:1,unitPrice:.01,discount:1},3).unit.discounted,false);
 assert.deepEqual(quotationPricePairs({qty:2,unitPrice:100,discount:100},3).amount,{full:200,net:0,discounted:true});
 assert.deepEqual(quotationPricePairs({mode:'AMOUNT',amount:5000,discount:10},3),{unit:null,amount:{full:5000,net:4500,discounted:true}});
});
test('discount presentation validates strictly and remains optional for all existing documents',()=>{
 for(const discountPresentation of ['PERCENT','PRICES'])validateDocumentFields({documentType:'QUOTATION',discountPresentation});
 for(const discountPresentation of [['PRICES'],{},false,null,'prices','HTML'])assert.throws(()=>validateDocumentFields({documentType:'QUOTATION',discountPresentation}));
 for(const documentType of ['INVOICE','RECEIPT']){validateDocumentFields({documentType});assert.doesNotThrow(()=>validateDocumentFields({documentType,discountPresentation:'PRICES'}));}
 validateDocumentFields({documentType:'QUOTATION'});
});
