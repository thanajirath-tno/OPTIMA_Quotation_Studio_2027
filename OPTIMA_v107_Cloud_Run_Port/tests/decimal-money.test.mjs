import test from 'node:test';import assert from 'node:assert/strict';import{readFile}from'node:fs/promises';
import{calculateLineGross,calculatePricing,calculateDocumentDiscount}from'../lib/pricing.ts';
test('Version 3 matches 100 independent Python Decimal ROUND_HALF_UP references, including fractional quantities, both VAT modes and withholding',async()=>{const cases=JSON.parse(await readFile('tests/fixtures/decimal-money-reference.json','utf8'));for(const [i,c]of cases.entries())assert.deepEqual(calculatePricing(c.input),c.expected,'Decimal reference '+i);});
test('Historical rounding is retained while new integer-cent arithmetic fixes half-cent boundaries',()=>{
 assert.equal(calculateLineGross({qty:10.075,unitPrice:1},2),10.07);assert.equal(calculateLineGross({qty:10.075,unitPrice:1},3),10.08);
 assert.equal(calculateDocumentDiscount(100.05,10,3),10.01);assert.equal(calculateLineGross({qty:3,unitPrice:.335},1),1.0050000000000001);
 assert.equal(calculateLineGross({qty:.000001,unitPrice:10000},3),.01);
});
