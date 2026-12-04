import assert from "node:assert/strict";
import test from "node:test";
import { blankPricingValues, pricingDraftFromValues, pricingValuesFromQuotation } from "../lib/pricing-calculator-state.ts";
import { calculatePricing, calculateLineAmount, roundMoney } from "../lib/pricing.ts";

test("a new login begins with blank Pricing fields", () => {
  const values = blankPricingValues();
  assert.equal(values.client, "");
  assert.equal(values.currency, "");
  assert.equal(values.calculationVersion,3);
  for (const [key, value] of Object.entries(values)) {
    if (!["client", "currency", "priceMode", "calculationVersion"].includes(key)) assert.equal(value, null, key);
  }
});

test("reopening a reordered quotation restores line inputs and totals", () => {
  const values = { ...blankPricingValues(), client: "MFEC", currency: "THB", vatRate: 7,
    prepUnits: 1, prepRate: 40000, prepDiscount: 50, days: 5, deliveryRate: 80000,
    deliveryDiscount: 10, participants: 100, materialRate: 250, materialDiscount: 0,
    extraDiscount: 5 };
  const draft = pricingDraftFromValues(values, "th");
  const source = { ...draft, documentType: "QUOTATION", items: [...draft.items].reverse() };
  const restored = pricingValuesFromQuotation(source);
  assert.equal(restored.mappedItems, 3);
  assert.equal(restored.unmappedItems, 0);
  for (const key of ["client", "currency", "vatRate", "prepUnits", "prepRate", "prepDiscount", "days", "deliveryRate", "deliveryDiscount", "participants", "materialRate", "materialDiscount"]) {
    assert.equal(restored.values[key], values[key], key);
  }
  assert.ok(Math.abs(restored.values.extraDiscount - 5) < 1e-9);
  const recreated = pricingDraftFromValues(restored.values, "en");
  assert.ok(Math.abs(calculatePricing({ ...source, priceMode: "EXCLUDE" }).total - calculatePricing({ ...recreated, documentType: "QUOTATION" }).total) < .01);
  assert.equal(restored.values.trainerCost, null);
});

test("VAT included pricing survives quotation import", () => {
  const values = { ...blankPricingValues(), currency: "THB", priceMode: "INCLUDE", vatRate: 7, days: 1,
    deliveryRate: 107000, deliveryDiscount: 10, extraDiscount: 5 };
  const draft = pricingDraftFromValues(values, "en");
  const restored = pricingValuesFromQuotation({ ...draft, documentType: "QUOTATION" });
  assert.equal(restored.values.priceMode, "INCLUDE");
  assert.equal(restored.values.extraDiscount, 5);
  assert.equal(calculatePricing({ ...draft, documentType: "QUOTATION" }).total,
    calculatePricing({ ...pricingDraftFromValues(restored.values, "th"), documentType: "QUOTATION" }).total);
});

test("custom quotation items are not silently substituted into standard rows", () => {
  const restored = pricingValuesFromQuotation({ documentType: "QUOTATION", clientCompany: "Client", currency: "THB", vatRate: 7,
    priceMode: "EXCLUDE", documentDiscount: 0,
    items: [{ category: "Custom", description: "Special project", qty: 2, unitPrice: 50000, discount: 5 }] });
  assert.equal(restored.unmappedItems, 1);
  assert.equal(restored.values.days, null);
  assert.equal(restored.values.client, "Client");
});
test("Phase B: Calculator and quotation share rounding, including fractional quantities and VAT modes",()=>{
  for(const priceMode of ['EXCLUDE','INCLUDE'])for(const deliveryRate of [1.01,9999999.99,80000])for(const days of [1.5,2.25])for(const discount of [10,33.33]){
    const values={...blankPricingValues(),currency:'THB',days,deliveryRate,deliveryDiscount:discount,extraDiscount:50,vatRate:7,priceMode};
    const net=calculateLineAmount({qty:days,unitPrice:deliveryRate,discount});
    const calculator=calculatePricing({items:[{mode:'AMOUNT',amount:net}],documentDiscount:roundMoney(net*.5),vatRate:7,priceMode});
    const quote=calculatePricing({...pricingDraftFromValues(values,'en'),documentType:'QUOTATION'});
    assert.equal(quote.beforeVat,calculator.beforeVat);assert.equal(quote.vat,calculator.vat);assert.equal(quote.total,calculator.total);
  }
  const values={...blankPricingValues(),days:1.5,deliveryRate:1.01,deliveryDiscount:10,extraDiscount:50,vatRate:7};assert.equal(calculatePricing(pricingDraftFromValues(values,'en')).total,.73);
});
test('Phase B: importing legacy quotation inputs preserves their calculation version and cost context',()=>{
 const source={documentType:'QUOTATION',calculationVersion:1,clientCompany:'Legacy',currency:'THB',vatRate:7,priceMode:'EXCLUDE',documentDiscount:0,pricingContext:{trainerCost:500,travelCost:100,targetMargin:50},items:[{category:'Training',description:'Training Delivery',qty:3,unitPrice:.335,discount:0}]};const imported=pricingValuesFromQuotation(source);assert.equal(imported.values.calculationVersion,1);assert.equal(imported.values.deliveryRate,.335);assert.equal(imported.values.trainerCost,500);const draft=pricingDraftFromValues(imported.values,'en');assert.equal(calculatePricing({...draft,calculationVersion:imported.values.calculationVersion}).total,calculatePricing(source).total);
});
