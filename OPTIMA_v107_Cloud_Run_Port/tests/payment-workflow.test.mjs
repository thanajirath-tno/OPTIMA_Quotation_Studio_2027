import test from 'node:test';import assert from 'node:assert/strict';
import {paymentDocumentDates,secondaryDocumentDate,receiptPaymentError,sourceIsIssued} from '../lib/payment-workflow.ts';
import {filterDocumentMetadata} from '../lib/document-list.ts';
import {normalizeDocumentItems} from '../lib/document-items.ts';
import {reverseDiscountPercent,calculatePricing} from '../lib/pricing.ts';
import {duplicateDocumentDraft} from '../lib/document-copy.ts';
test('Payment documents start with independent current dates; explicit empty due date overrides legacy quotation expiry',()=>{
 assert.deepEqual(paymentDocumentDates('INVOICE','2027-01-05'),{issueDate:'2027-01-05',dueDate:'',paymentDate:undefined,validUntil:''});
 assert.equal(paymentDocumentDates('RECEIPT','2027-01-05').paymentDate,'2027-01-05');
 assert.equal(secondaryDocumentDate({documentType:'INVOICE',validUntil:'2026-12-31'}),'2026-12-31');
 assert.equal(secondaryDocumentDate({documentType:'INVOICE',dueDate:'',validUntil:'2026-12-31'}),'');
 assert.equal(secondaryDocumentDate({documentType:'RECEIPT',paymentDate:'2027-01-02',validUntil:'2026-12-31'}),'2027-01-02');
 const copy=duplicateDocumentDraft({documentType:'RECEIPT',paymentDate:'2026-01-01',dueDate:'2026-01-02',items:[{id:'old'}]}, {issueDate:'2027-01-05'},()=> 'new');
 assert.equal(copy.paymentDate,'2027-01-05');assert.equal(copy.dueDate,undefined);assert.equal(copy.documentStatus,'DRAFT');assert.equal(copy.workflowVersion,1);
});
test('Receipt confirmation requires real payment metadata and rejects invalid or future payment dates',()=>{
 const good={issueDate:'2026-11-11',paymentDate:'2026-11-10',paymentMethod:'Bank transfer',paymentReference:'TX123'};
 assert.equal(receiptPaymentError(good),null);
 for(const patch of [{paymentDate:''},{paymentDate:'2026-02-30'},{paymentDate:'2026-11-12'},{paymentMethod:''},{paymentReference:''}])assert.ok(receiptPaymentError({...good,...patch}));
 assert.equal(receiptPaymentError({...good,paymentMethod:'Cash',paymentReference:''}),null);
 for(const method of ['โอนเงิน','เช็ค','Card','PromptPay'])assert.ok(receiptPaymentError({...good,paymentMethod:method,paymentReference:''}));
 assert.equal(sourceIsIssued('DRAFT'),false);assert.equal(sourceIsIssued('CANCELLED'),false);assert.equal(sourceIsIssued('ISSUED'),true);assert.equal(sourceIsIssued('PAID'),true);
});
test('Invoice reverse unit prices preserve exact money and six-digit rates; Receipt precision remains unchanged',()=>{
 const row={id:'i',mode:'QUANTITY',description:'Project',qty:2,unitPrice:12000000,netUnitPrice:9500000,discount:reverseDiscountPercent(12000000,9500000),discountPrecision:6};
 const items=normalizeDocumentItems([row],false,false,true);assert.equal(items[0].discount,20.833333);
 const total=calculatePricing({documentType:'INVOICE',calculationVersion:3,items,vatRate:7,withholdingTaxRate:3});assert.equal(total.beforeVat,19000000);assert.equal(total.total,20330000);assert.equal(total.amountDue,19760000);
 assert.throws(()=>normalizeDocumentItems([row],false,false,false));
});
test('Source metadata search applies exact customer and document number before pagination and excludes cancelled records',()=>{
 const rows=[['i1','Acme','ISSUED'],['i12','Acme','ISSUED'],['i2','Other','ISSUED'],['i3','Acme','CANCELLED']].map(([documentNo,clientCompany,status])=>({documentNo,clientCompany,status,documentType:'INVOICE',currency:'THB',issueDate:'2026-11-11',updatedAt:'2026-11-11'}));
 assert.deepEqual(filterDocumentMetadata(rows,new URLSearchParams({customer:' acme ',documentNo:'i1',type:'INVOICE'})).map(r=>r.documentNo),['i1']);
 assert.equal(filterDocumentMetadata(rows,new URLSearchParams({customer:'Other'})).length,1);
});
