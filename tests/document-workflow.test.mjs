import {defaultCompanySettings,defaultDocumentSettings} from '../lib/settings.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { calculatePricing } from '../lib/pricing.ts';
import { normalizeDocumentItems, validDocumentDate } from '../lib/document-items.ts';
import { pricingValuesFromQuotation } from '../lib/pricing-calculator-state.ts';
import {paymentSummary} from '../lib/reconciliation.ts';
import { invoiceItemsFromQuotation } from '../lib/invoice-scope.ts';
const wait=(ms=40)=>new Promise(r=>setTimeout(r,ms));
const source=await build({entryPoints:[resolve('app/api/documents/route.ts')],bundle:true,write:false,platform:'node',format:'esm',packages:'external',plugins:[{name:'test-services',setup(b){
 b.onResolve({filter:/authorization$/},()=>({path:'authorization',namespace:'test'}));
 b.onResolve({filter:/chatgpt-auth$/},()=>({path:'auth',namespace:'test'}));
 b.onResolve({filter:/\/db$/},()=>({path:'db',namespace:'test'}));
 b.onLoad({filter:/.*/,namespace:'test'},a=>({contents:a.path==='authorization'?'export const getAllowedUser=async()=>globalThis.__siteTestUser;export const isAdmin=async()=>true;export const requireApiUser=async()=>globalThis.__siteTestUser?{ok:true,user:globalThis.__siteTestUser,role:"ADMIN",authMethod:"session"}:{ok:false,response:Response.json({error:"Unauthorized"},{status:401})};export const requireApiAdmin=requireApiUser;':a.path==='auth'?'export const getChatGPTUser=async()=>globalThis.__siteTestUser;':'export const getDb=()=>globalThis.__siteTestDb;export const storageHandler=handler=>handler;',loader:'js'}));
}}]});
// Store the compiled route beside node_modules so external framework dependencies resolve.
const {writeFile,mkdir}=await import('node:fs/promises');await mkdir('.sites-runtime/api-tests',{recursive:true});await writeFile('.sites-runtime/api-tests/documents.mjs',source.outputFiles[0].text);
const {POST}=await import(resolve('.sites-runtime/api-tests/documents.mjs'));
function backend(){const records=new Map();let queue=[];globalThis.__siteTestUser={userId:'qa',email:'qa@example.com'};
 globalThis.__siteTestDb={select(){return {from(){return this},where(){return this},orderBy(){return this},then(resolve,reject){return Promise.resolve(queue.shift()??[]).then(resolve,reject)},limit(){return Promise.resolve(queue.shift()??[])}}},insert(table){return {values(value){return {value,table,onConflictDoUpdate(){return this}}}}},async batch(commands){for(const cmd of commands)if(cmd.table?.documentType)records.set(cmd.value.id,cmd.value)}};
 const send=async(body)=>{queue=[];if(body?.id)queue.push(records.has(body.id)?[records.get(body.id)]:[]);const related=body?.payload?.relatedQuotationId;if(related)queue.push(records.has(related)?[records.get(related)]:[]);queue.push([...records.values()].filter(x=>x.documentNo===body?.documentNo&&x.id!==body?.id));return POST(new Request('https://qa.test/api/documents',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}));};return {records,send};}
const input=(patch={})=>{const p={documentType:'INVOICE',documentNo:'IN-202610-001',issueDate:'2026-10-12',clientCompany:'QA Client',currency:'THB',priceMode:'EXCLUDE',vatRate:7,withholdingTaxRate:3,items:[{id:'bill',mode:'AMOUNT',amount:48000,description:'Installment 1 - 50%\nAt confirmation',details:'First line\nSecond line'}],...patch};return {...p,payload:p};};
test('amount, quantity and text modes use only active money; legacy calculations remain unchanged',()=>{const mix={items:[{qty:2,unitPrice:10000,discount:10},{mode:'AMOUNT',amount:5000,qty:999,unitPrice:99999},{mode:'TEXT',amount:999999,qty:999,unitPrice:99999}],vatRate:7,documentDiscount:500,withholdingTaxRate:3,documentType:'INVOICE'};const s=calculatePricing(mix);assert.equal(s.gross,25000);assert.equal(s.beforeVat,22500);assert.equal(s.amountDue,23400);assert.equal(calculatePricing({items:[{qty:1,unitPrice:120000,discount:20}],vatRate:7}).total,102720);});
test('inactive numeric inputs and omitted discount are optional; invalid money and modes are rejected',()=>{const a=normalizeDocumentItems([{id:'a',mode:'AMOUNT',amount:12000000,qty:'project',unitPrice:'not used'}])[0];assert.equal(a.amount,12000000);assert.equal(a.qty,0);assert.equal(a.discount,0);for(const item of [{mode:'BAD'},{mode:'AMOUNT',amount:-1},{mode:'QUANTITY',qty:-1},{mode:'AMOUNT',amount:'1000'}])assert.throws(()=>normalizeDocumentItems([item]));assert.equal(validDocumentDate('2026-02-30'),false);});
test('Invoice scope transfer combines all descriptions without source money or mutation; oversized scope can stay separate',()=>{
 const quote={programTitle:'Training program',items:[{id:'q1',mode:'QUANTITY',description:'Course A',details:'Line one\nLine two',qty:5,unitPrice:80000,discount:20,quantityText:'5 Days',unit:'Day'},{id:'q2',mode:'TEXT',description:'Course B',details:'Scope only',amount:123456}]};const original=JSON.stringify(quote);let n=0;
 const [item]=invoiceItemsFromQuotation(quote,'GROUPED','en',()=>`i${++n}`);assert.equal(item.description,'Training program');assert.equal(item.details,'1. Course A\nLine one\nLine two\n2. Course B\nScope only');assert.equal(item.mode,'AMOUNT');for(const key of ['amount','qty','unitPrice','discount'])assert.equal(item[key],0);assert.equal(item.quantityText,'');assert.equal(item.unit,'');assert.equal(JSON.stringify(quote),original);
 const split=invoiceItemsFromQuotation(quote,'SEPARATE','en',()=>`i${++n}`);assert.equal(split[1].mode,'TEXT');assert.equal(split[0].amount,0);assert.equal(split[0].qty,0);assert.equal(split[0].details,quote.items[0].details);
 const long={programTitle:'Long scope',items:[{description:'A',details:'a'.repeat(30000)},{description:'B',details:'b'.repeat(30000)}]};assert.throws(()=>invoiceItemsFromQuotation(long,'GROUPED','en',()=>`i${++n}`),/separate quotation items/);assert.equal(invoiceItemsFromQuotation(long,'SEPARATE','en',()=>`i${++n}`)[1].details.length,30000);
});
test('Pricing import never substitutes direct-amount or text rows into standard quantities',()=>{const r=pricingValuesFromQuotation({documentType:'QUOTATION',clientCompany:'Client',currency:'THB',vatRate:7,priceMode:'EXCLUDE',documentDiscount:0,items:[{mode:'AMOUNT',description:'Training Delivery',category:'Training',qty:0,unitPrice:0,amount:10000,discount:0},{mode:'TEXT',description:'Materials',category:'Materials',qty:0,unitPrice:0,discount:0}]});assert.equal(r.unmappedItems,2);assert.equal(r.values.days,null);});
test('actual Site POST saves partial invoice without discount or quotation and computes metadata server-side',async()=>{const b=backend(),r=await b.send(input());assert.equal(r.status,200);const result=await r.json(),record=b.records.get(result.id);assert.ok(record);assert.equal(record.totalMinor,5136000);const p=JSON.parse(record.payload);assert.equal(p.showDiscount,false);assert.equal(p.items[0].discount,0);assert.equal(p.items[0].description,'Installment 1 - 50%\nAt confirmation');assert.equal(calculatePricing(p).amountDue,49920);});
test('actual Site POST rejects forged mode/money/dates and requires authentication',async()=>{const b=backend();for(const body of [input({items:[{mode:'BAD'}]}),input({items:[{mode:'AMOUNT',amount:-1}]}),input({issueDate:'2026-02-30',documentNo:'IN-202602-001'}),input({relatedQuotationId:'missing'})])assert.equal((await b.send(body)).status,400);globalThis.__siteTestUser=null;assert.equal((await b.send(input())).status,401);assert.equal(b.records.size,0);});
test('actual Site POST updates legacy records without rewriting quantity totals and detects duplicate numbers',async()=>{const b=backend(),body=input({items:[{id:'old',qty:1,unitPrice:120000,discount:20}]});const r=await b.send(body),saved=await r.json();assert.equal(r.status,200);assert.equal((await b.send(body)).status,409);const updated=await b.send({...body,id:saved.id,revision:1,payload:{...body.payload,notes:'Changed notes'}});assert.equal(updated.status,200);assert.equal(b.records.get(saved.id).totalMinor,10272000);});
const app=await build({stdin:{contents:'import{createRoot}from"react-dom/client";import Workspace from"./app/workspace";window.siteMount=()=>createRoot(document.getElementById("root")).render(<Workspace user={window.siteUser??{email:"qa@example.com",displayName:"QA"}} role="ADMIN" signOutPath="/logout"/>);',resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
const button=(w,t)=>[...w.document.querySelectorAll('button')].find(x=>x.textContent.trim()===t);
async function waitForButton(w,label){for(let i=0;i<150;i++){const found=button(w,label);if(found&&!found.disabled)return;await wait(20);}assert.ok(button(w,label),'Control becomes available: '+label);}
async function waitUntil(predicate){for(let i=0;i<150&&!predicate();i++)await wait(20);}
const field=(w,t)=>[...w.document.querySelectorAll('.field')].find(x=>x.querySelector('span')?.textContent===(w.document.querySelector('.type-switch button.active')?.textContent==='Quotation'&&t==='Description (Free Text)'?'Description':t))?.querySelector(t==='Source Quotation (optional)'||t==='Related Invoice No.'?'select':'input,select,textarea');
function fill(w,el,v){assert.ok(el);const proto=el.tagName==='TEXTAREA'?w.HTMLTextAreaElement.prototype:el.tagName==='SELECT'?w.HTMLSelectElement.prototype:w.HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,v);el.dispatchEvent(new w.Event('input',{bubbles:true}));el.dispatchEvent(new w.Event('change',{bubbles:true}));}
async function ui(options={}){const b=options.backend??backend();const dom=new JSDOM('<div id="root"></div>',{url:'https://qa.test',runScripts:'dangerously',pretendToBeVisual:true});const w=dom.window;w.TextEncoder=TextEncoder;w.siteUser=options.user;if(options.snapshot)w.sessionStorage.setItem("optima-quote-draft-v3:qa@example.com",options.snapshot);if(options.pricingSnapshot)w.sessionStorage.setItem("optima-quote-draft-v3:qa@example.com:pricing",options.pricingSnapshot);if(options.storageBlocked)Object.defineProperty(w,"sessionStorage",{get(){throw new Error("Storage blocked")}});w.confirm=()=>true;w.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};w.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');};w.ResizeObserver=class{observe(){}disconnect(){}};Object.defineProperty(w.HTMLElement.prototype,'clientWidth',{get:()=>900});Object.defineProperty(w.document,"fonts",{value:{ready:Promise.resolve()}});w.Range.prototype.getBoundingClientRect=()=>({x:0,y:0,top:0,left:0,right:100,bottom:20,width:100,height:20});w.Range.prototype.getClientRects=()=>[];w.scrollTo=()=>{};w.scrollBy=()=>{};w.print=()=>w.dispatchEvent(new w.Event('afterprint'));w.HTMLElement.prototype.getBoundingClientRect=()=>({width:794,height:1200});w.fetch=async(url,opts={})=>{if(url==='/api/directory')return Response.json({directory:{revision:0,customers:[],services:[]}});if(url.startsWith('/api/storage-status'))return Response.json({payloadBytes:0,records:0,percent:0,level:'normal',limits:{bytes:33554432,records:100000},recovery:null});if(url==='/api/profile')return Response.json({profile:null});if(url==='/api/settings')return Response.json({defaults:defaultDocumentSettings,company:defaultCompanySettings,hasDefaults:false});if(opts.method==='POST')return b.send(JSON.parse(opts.body));if(url.endsWith('/reconciliation')){const id=url.split('/').at(-2),record=b.records.get(id);return record?Response.json({payment:paymentSummary(record,[...b.records.values()])}):Response.json({error:'Not found'},{status:404});}if(url.startsWith('/api/documents/')){const record=b.records.get(url.split('/').at(-1));return Response.json({document:{...record,payload:JSON.parse(record.payload)}});}return Response.json({documents:[...b.records.values()]});};const baseFetch=w.fetch;w.fetch=(url,opts)=>options.fetchOverride?.(url,opts??{},baseFetch)??baseFetch(url,opts);w.eval(app.outputFiles[0].text);w.siteMount();await wait(80);for(let n=0;n<200&&!w.document.querySelector('nav button[title="สร้างเอกสาร"], nav button[title="Create Document"]');n++)await wait(10);assert.ok(w.document.querySelector('nav button[title="สร้างเอกสาร"], nav button[title="Create Document"]'),'Workspace finishes rendering');w.document.querySelector('nav button[title="สร้างเอกสาร"], nav button[title="Create Document"]').click();await wait();w.document.querySelector('.desktop-topbar-lang button:last-child').click();await wait();return {b,dom,w};}
test('Invoice sample workflow: five-course quotation becomes one editable 50% line; save/reopen preserves independent billing and original quote',async()=>{
 const {b,dom,w}=await ui();try{
  const body=input({documentType:'QUOTATION',documentStatus:'ISSUED',documentNo:'QT-202610-981',lang:'en',programTitle:'The Next Sales Leader Program',documentDiscount:0,items:Array.from({length:5},(_,i)=>({id:`q${i}`,description:`Course ${i+1}`,details:`Scope ${i+1}\n• Workshop`,mode:'QUANTITY',qty:1,unitPrice:120000,discount:20,unit:'Day',quantityText:'1 day'}))});const q=await (await b.send(body)).json();const original=b.records.get(q.id).payload;
  w.document.querySelector('nav button[title="All Documents"]').click();await waitForButton(w,'Open Document');button(w,'Open Document').click();await wait(100);button(w,'Invoice').click();await wait();
  assert.equal(w.document.querySelectorAll('.item-card').length,1);assert.equal(field(w,'Description (Free Text)').value,'The Next Sales Leader Program');for(let i=1;i<=5;i++)assert.match(field(w,'Details (Free Text)').value,new RegExp(`${i}. Course ${i}\\nScope ${i}`));assert.equal(field(w,'Amount / installment').value,'0');assert.equal(field(w,'Quantity display (Free Text, optional)').value,'');
  fill(w,field(w,'Quantity display (Free Text, optional)'),'50%');fill(w,field(w,'Amount / installment'),'240000');fill(w,field(w,'Details (Free Text)'),field(w,'Details (Free Text)').value+'\nInvoice-only note');fill(w,w.document.querySelector('input[aria-label="Numeric document suffix"]'),'982');await wait();
  assert.match(w.document.querySelector('.paper .doc-summary').textContent,/249,600.00/);assert.match(w.document.querySelector('.paper .doc-items').textContent,/50%/);w.document.querySelector('button[aria-label="Save Document"]').click();await wait(100);assert.match(w.document.querySelector('.status').textContent,/successfully/);const invoice=[...b.records.values()].find(x=>x.documentType==='INVOICE');assert.equal(JSON.parse(invoice.payload).items[0].quantityText,'50%');
  button(w,'Quotation').click();await wait();assert.equal(w.document.querySelectorAll('.item-card').length,5);assert.equal(field(w,'Unit Price').value,'120,000');assert.equal(b.records.get(q.id).payload,original);button(w,'Invoice').click();await wait();assert.equal(field(w,'Amount / installment').value,'240,000');assert.match(field(w,'Details (Free Text)').value,/Invoice-only note/);
  w.document.querySelector('nav button[title="All Documents"]').click();await wait(350);const card=[...w.document.querySelectorAll('.document-card')].find(x=>x.textContent.includes(invoice.documentNo));[...card.querySelectorAll('button')].find(x=>x.textContent==='Open Document').click();await wait(100);assert.equal(field(w,'Amount / installment').value,'240,000');assert.equal(field(w,'Quantity display (Free Text, optional)').value,'50%');assert.equal(b.records.get(q.id).payload,original);
 }finally{dom.window.close();}
});
test('Invoice detail import is explicit, preserves declined edits, clears financial values on confirmation and supports separate scope',async()=>{
 const {b,dom,w}=await ui();try{
  const q=await (await b.send(input({documentType:'QUOTATION',documentNo:'QT-202610-983',lang:'en',currency:'USD',clientCompany:'Imported Customer',clientAddress:'Line 1\nLine 2',clientTaxId:'0123456789012',contactName:'Client Contact',contactEmail:'client@example.invalid',issuerName:'Source Issuer',issuerPosition:'Source Position',issuerPhone:'000',issuerEmail:'source@example.invalid',programTitle:'Program',items:[{id:'a',description:'A',details:'A1\nA2',qty:9,unitPrice:120000,discount:10},{id:'b',description:'B',details:'B1',qty:4,unitPrice:300,discount:0}]}))).json();const original=b.records.get(q.id).payload;
  button(w,'Invoice').click();await wait();fill(w,field(w,'Description (Free Text)'),'Pending invoice');fill(w,field(w,'Amount / installment'),'7777');fill(w,field(w,'Quantity display (Free Text, optional)'),'First installment');fill(w,field(w,'Billing details / Payment terms (Free Text)'),'Custom billing');await wait(350);fill(w,field(w,'Source Quotation (optional)'),q.id);await wait();assert.equal(field(w,'Amount / installment').value,'7,777');
  w.confirm=()=>false;button(w,'Import quotation details').click();await wait();assert.equal(field(w,'Description (Free Text)').value,'Pending invoice');assert.equal(field(w,'Amount / installment').value,'7,777');
  w.confirm=()=>true;button(w,'Import quotation details').click();await wait(100);assert.equal(field(w,'Description (Free Text)').value,'Program');assert.equal(field(w,'Company Name *').value,'Imported Customer');assert.equal(field(w,'Full Name').value,'Source Issuer');assert.equal(field(w,'Currency').value,'USD');assert.equal(field(w,'Email').value,'source@example.invalid');assert.equal(field(w,'Amount / installment').value,'0');assert.equal(field(w,'Quantity display (Free Text, optional)').value,'');assert.equal(field(w,'Billing details / Payment terms (Free Text)').value,'Custom billing');
  fill(w,field(w,'Quotation details layout'),'SEPARATE');button(w,'Import quotation details').click();await wait(100);assert.equal(w.document.querySelectorAll('.item-card').length,2);assert.equal(field(w,'Description (Free Text)').value,'A');assert.equal(field(w,'Details (Free Text)').value,'A1\nA2');assert.equal(field(w,'Amount / installment').value,'0');assert.equal(b.records.get(q.id).payload,original);
 }finally{dom.window.close();}
});
test('Invoice detail import cannot replace a newer draft after a delayed response; failed or cancelled sources preserve entered billing',async()=>{
 const {b,dom,w}=await ui();try{
  const q=await (await b.send(input({documentType:'QUOTATION',documentNo:'QT-202610-984',lang:'en',items:[{id:'a',description:'Source scope',qty:1,unitPrice:1000}]}))).json();button(w,'Invoice').click();await wait();await wait(350);fill(w,field(w,'Source Quotation (optional)'),q.id);fill(w,field(w,'Amount / installment'),'888');await wait();
  const original=w.fetch;w.fetch=async(url,opts)=>String(url).endsWith(q.id)?Response.json({document:{id:q.id,payload:JSON.parse(b.records.get(q.id).payload),cancelled:true}}):original(url,opts);button(w,'Import quotation details').click();await waitUntil(()=>/unavailable/.test(w.document.querySelector('.status')?.textContent??''));assert.equal(field(w,'Amount / installment').value,'888');assert.match(w.document.querySelector('.status').textContent,/unavailable/);
  let release;w.fetch=async(url,opts)=>String(url).endsWith(q.id)?new Promise(resolve=>{release=()=>original(url,opts).then(resolve)}):original(url,opts);button(w,'Import quotation details').click();await wait();assert.equal(field(w,'Amount / installment').matches(':disabled'),true);w.document.querySelector('button[aria-label="New Document"]').click();await wait();assert.equal(field(w,'Amount / installment').matches(':disabled'),false);fill(w,field(w,'Description (Free Text)'),'New invoice survives');release();await wait(100);assert.equal(field(w,'Description (Free Text)').value,'New invoice survives');assert.equal(field(w,'Amount / installment').value,'0');
 }finally{dom.window.close();}
});
test('Existing issued Invoice keeps its own details and amounts and exposes no destructive quotation import',async()=>{
 const {b,dom,w}=await ui();try{const inv=await (await b.send(input({documentNo:'IN-202610-985',documentStatus:'ISSUED',lang:'en',items:[{id:'i',mode:'AMOUNT',amount:240000,quantityText:'50%',description:'Issued invoice scope',details:'Invoice-specific line'}]}))).json();const original=b.records.get(inv.id).payload;w.document.querySelector('nav button[title="All Documents"]').click();await waitForButton(w,'Open Document');button(w,'Open Document').click();await wait(100);assert.equal(field(w,'Description (Free Text)').value,'Issued invoice scope');assert.equal(field(w,'Amount / installment').value,'240,000');assert.equal(button(w,'Import quotation details'),undefined);assert.equal(b.records.get(inv.id).payload,original);}finally{dom.window.close();}
});
test('Site UI saves and reopens partial free-text Invoice through real POST; New keeps Invoice',async()=>{const {b,dom,w}=await ui();try{button(w,'Invoice').click();await wait();assert.equal(field(w,'Amount / installment').value,'0');for(const heading of w.document.querySelectorAll('.paper .doc-notes > div:first-child > h4, .paginated-paper .doc-notes > div:first-child > h4'))assert.equal(heading.textContent,'Billing details / Payment terms');w.document.querySelector('.desktop-topbar-lang button:first-child').click();await wait();for(const heading of w.document.querySelectorAll('.paper .doc-notes > div:first-child > h4, .paginated-paper .doc-notes > div:first-child > h4'))assert.equal(heading.textContent,'รายละเอียดงวด / เงื่อนไขเรียกเก็บ');w.document.querySelector('.desktop-topbar-lang button:last-child').click();await wait();assert.ok(field(w,'Discount (%) (optional)'));assert.equal(w.document.querySelectorAll('.paper .doc-items th').length,2);fill(w,w.document.querySelector('input[aria-label="Numeric document suffix"]'),'201');fill(w,field(w,'Company Name *'),'Customer');fill(w,field(w,'Amount / installment'),'48000');fill(w,field(w,'Description (Free Text)'),'First installment - 50%\nConfirm order');await wait();w.document.querySelector('button[aria-label="Save Document"]').click();await wait(100);assert.match(w.document.querySelector('.status').textContent,/successfully/);assert.equal(b.records.size,1);assert.match(w.document.querySelector('.paper .doc-summary').textContent,/49,920.00/);w.document.querySelector('button[aria-label="New Document"]').click();await wait();assert.equal(w.document.querySelector('.type-switch button.active').textContent,'Invoice');assert.equal(field(w,'Amount / installment').value,'0');w.document.querySelector('nav button[title="All Documents"]').click();await waitForButton(w,'Open Document');button(w,'Open Document').click();await wait(100);assert.equal(field(w,'Amount / installment').value,'48,000');assert.equal(field(w,'Description (Free Text)').value,'First installment - 50%\nConfirm order');}finally{dom.window.close();}});
test('Site UI excludes text rows and optional discount presentation does not change totals',async()=>{const {dom,w}=await ui();try{button(w,'Invoice').click();await wait();fill(w,field(w,'Amount / installment'),'12000000');await wait();const before=w.document.querySelector('.paper .doc-summary').textContent;button(w,'Add Item').click();await wait();fill(w,w.document.querySelectorAll('.item-card select')[1],'TEXT');await wait();assert.equal(w.document.querySelectorAll('.item-card')[1].querySelectorAll('.numeric-input').length,0);assert.equal(w.document.querySelector('.paper .doc-summary').textContent,before);const toggle=w.document.querySelector('input[aria-label="Show discount column in item table"]');toggle.click();await wait();fill(w,field(w,'Discount (%) (optional)'),'10');await wait();const sum=w.document.querySelector('.paper .doc-summary').textContent;toggle.click();await wait();fill(w,field(w,'Amount shown in item table'),'GROSS');await wait();assert.match(w.document.querySelector('.paper .doc-items tbody').textContent,/12,000,000.00/);assert.equal(w.document.querySelector('.paper .doc-summary').textContent,sum);}finally{dom.window.close();}});
test('Site Receipt creation links saved Invoice but requires its own payment amount',async()=>{const {dom,w}=await ui();try{button(w,'Invoice').click();await wait();fill(w,w.document.querySelector('input[aria-label="Numeric document suffix"]'),'301');fill(w,field(w,'Company Name *'),'Customer');fill(w,field(w,'Amount / installment'),'48000');await wait();w.document.querySelector('button[aria-label="Save Document"]').click();await wait(100);button(w,'Receipt').click();await wait();assert.equal(field(w,'Related Invoice No.').value,JSON.parse(w.sessionStorage.getItem('optima-quote-draft-v3:qa@example.com')).typeDrafts.INVOICE.documentNo);assert.equal(field(w,'Amount / installment').value,'0');assert.equal(field(w,'Payment Details').value,'');}finally{dom.window.close();}});
test('loaded Quotation, Invoice and Receipt keep independent edits, numbers and saved IDs across repeated switches',async()=>{
 const {b,dom,w}=await ui();try{
  const qtResponse=await b.send(input({documentType:'QUOTATION',documentNo:'QT-202610-701',lang:'en',paymentTerms:'Quotation terms\n50% + 50%',notes:'Original quotation note',issuerName:'Issuer',issuerEmail:'issuer@example.com',items:[{id:'old',mode:'QUANTITY',qty:2,unitPrice:120000,discount:20,description:'Original scope',details:'Scope line 1\nScope line 2',unit:'Project'}]}));const qt=await qtResponse.json();
  w.document.querySelector('nav button[title="All Documents"]').click();await waitForButton(w,'Open Document');button(w,'Open Document').click();await wait(100);
  fill(w,field(w,'Description (Free Text)'),'Edited quotation scope');await wait();const quoteSummary=w.document.querySelector('.paper .doc-summary').textContent;
  button(w,'Invoice').click();await wait();assert.equal(field(w,'Description (Free Text)').value,'Edited quotation scope');assert.equal(field(w,'Amount / installment').value,'0');fill(w,w.document.querySelector('input[aria-label="Numeric document suffix"]'),'702');fill(w,field(w,'Amount / installment'),'48000');fill(w,field(w,'Description (Free Text)'),'Invoice draft\nFirst 50%');fill(w,field(w,'Billing details / Payment terms (Free Text)'),'Invoice-only terms');await wait();w.document.querySelector('button[aria-label="Save Document"]').click();await wait(100);
  const invoice=[...b.records.values()].find(x=>x.documentType==='INVOICE');assert.ok(invoice);
  button(w,'Receipt').click();await wait();fill(w,w.document.querySelector('input[aria-label="Numeric document suffix"]'),'703');fill(w,field(w,'Amount / installment'),'24000');fill(w,field(w,'Description (Free Text)'),'Receipt draft');fill(w,field(w,'Payment Details'),'Receipt-only payment info');await wait();
  for(let i=0;i<3;i++){
   button(w,'Quotation').click();await wait();assert.equal(w.document.querySelector('input[aria-label="Numeric document suffix"]').value,'701');assert.equal(field(w,'Description (Free Text)').value,'Edited quotation scope');assert.equal(field(w,'Payment Terms').value,'Quotation terms\n50% + 50%');assert.equal(w.document.querySelector('.paper .doc-summary').textContent,quoteSummary);assert.match(w.document.querySelector('.revision-tools').textContent,new RegExp(qt.id));
   button(w,'Invoice').click();await wait();assert.equal(w.document.querySelector('input[aria-label="Numeric document suffix"]').value,'702');assert.equal(field(w,'Amount / installment').value,'48,000');assert.equal(field(w,'Description (Free Text)').value,'Invoice draft\nFirst 50%');assert.equal(field(w,'Billing details / Payment terms (Free Text)').value,'Invoice-only terms');assert.match(w.document.querySelector('.revision-tools').textContent,new RegExp(invoice.id));
   button(w,'Receipt').click();await wait();assert.equal(w.document.querySelector('input[aria-label="Numeric document suffix"]').value,'703');assert.equal(field(w,'Amount / installment').value,'24,000');assert.equal(field(w,'Payment Details').value,'Receipt-only payment info');
  }
  button(w,'Quotation').click();await wait();w.document.querySelector('button[aria-label="Save Document"]').click();await wait(100);assert.equal(b.records.size,2);assert.equal(JSON.parse(b.records.get(qt.id).payload).items[0].description,'Edited quotation scope');assert.equal(JSON.parse(b.records.get(qt.id).payload).typeDrafts,undefined);
 }finally{dom.window.close();}
});
test('refresh restores every type draft; New Invoice clears only Invoice and leaves Quotation intact',async()=>{
 const first=await ui();let restored;try{
  fill(first.w,field(first.w,'Description (Free Text)'),'Quotation before refresh');await wait();button(first.w,'Invoice').click();await wait();fill(first.w,field(first.w,'Amount / installment'),'12345');fill(first.w,field(first.w,'Description (Free Text)'),'Invoice before refresh');await wait();button(first.w,'Receipt').click();await wait();fill(first.w,field(first.w,'Amount / installment'),'2345');await wait();
  const snapshot=first.w.sessionStorage.getItem('optima-quote-draft-v3:qa@example.com');assert.ok(JSON.parse(snapshot).typeDrafts.QUOTATION);first.dom.window.close();restored=await ui({snapshot,backend:first.b});const w=restored.w;
  assert.equal(field(w,'Amount / installment').value,'2,345');button(w,'Invoice').click();await wait();assert.equal(field(w,'Amount / installment').value,'12,345');assert.equal(field(w,'Description (Free Text)').value,'Invoice before refresh');w.document.querySelector('button[aria-label="New Document"]').click();await wait();assert.equal(field(w,'Amount / installment').value,'0');button(w,'Quotation').click();await wait();assert.equal(field(w,'Description (Free Text)').value,'Quotation before refresh');button(w,'Receipt').click();await wait();assert.equal(field(w,'Amount / installment').value,'2,345');
 }finally{first.dom.window.close();restored?.dom.window.close();}
});
test('blocked browser storage does not crash the editor or discard in-memory type drafts',async()=>{
 const {dom,w}=await ui({storageBlocked:true});try{fill(w,field(w,'Description (Free Text)'),'Keep in memory');await wait();button(w,'Invoice').click();await wait();fill(w,field(w,'Amount / installment'),'12000');await wait();button(w,'Quotation').click();await wait();assert.equal(field(w,'Description (Free Text)').value,'Keep in memory');button(w,'Invoice').click();await wait();assert.equal(field(w,'Amount / installment').value,'12,000');assert.ok(w.document.querySelector('.app-shell'));}finally{dom.window.close();}
});
test('a delayed document load cannot overwrite a new draft started while it was loading',async()=>{
 const {b,dom,w}=await ui();try{const r=await b.send(input({documentType:'QUOTATION',documentNo:'QT-202610-801',items:[{id:'q',qty:1,unitPrice:100,description:'Delayed document'}]}));const saved=await r.json();const original=w.fetch;let release;w.fetch=async(url,opts)=>url==='/api/documents/'+saved.id?new Promise(resolve=>{release=()=>original(url,opts).then(resolve)}):original(url,opts);
  w.document.querySelector('nav button[title="All Documents"]').click();for(let i=0;i<100&&!button(w,'Open Document');i++)await wait(20);assert.ok(button(w,'Open Document'),'Document list finishes loading');button(w,'Open Document').click();for(let i=0;i<100&&!button(w,'New Document');i++)await wait(20);assert.ok(button(w,'New Document'),'Builder opens while detail request is pending');button(w,'New Document').click();await wait();fill(w,field(w,'Description (Free Text)'),'New draft must survive');await wait();release();await wait(100);assert.equal(field(w,'Description (Free Text)').value,'New draft must survive');assert.equal(w.document.querySelector('input[aria-label="Numeric document suffix"]').value,'');
 }finally{dom.window.close();}
});
test('creating Quotation from Pricing does not discard a pending Invoice tab',async()=>{
 const {dom,w}=await ui();try{button(w,'Invoice').click();await wait();fill(w,field(w,'Amount / installment'),'5555');fill(w,field(w,'Description (Free Text)'),'Invoice awaiting save');await wait();w.document.querySelector('nav button[title="Pricing Calculator"]').click();await wait();w.document.querySelector('button[aria-label="Create Quotation"]').click();await wait();assert.equal(w.document.querySelector('.type-switch button.active').textContent,'Quotation');button(w,'Invoice').click();await wait();assert.equal(field(w,'Amount / installment').value,'5,555');assert.equal(field(w,'Description (Free Text)').value,'Invoice awaiting save');}finally{dom.window.close();}
});
test('Visible cancellation requires confirmation, handles a refused request and preserves the active draft',async()=>{
 const {b,dom,w}=await ui();try{
  const r=await b.send(input({documentNo:'IN-202610-901',lang:'en'}));const saved=await r.json();
  w.document.querySelector('nav button[title="All Documents"]').click();await waitForButton(w,'Open Document');button(w,'Open Document').click();await wait(100);
  button(w,'Quotation').click();await wait();fill(w,field(w,'Description (Free Text)'),'Active quotation remains');await wait();
  const original=w.fetch;let calls=0;
  w.fetch=async(url,opts)=>{if(opts?.method!=='DELETE')return original(url,opts);assert.equal(url,'/api/documents/'+saved.id);return ++calls===1?Response.json({error:'Active receipts prevent cancellation'},{status:409}):Response.json({id:saved.id,status:'CANCELLED'});};
  w.document.querySelector('nav button[title="All Documents"]').click();await waitForButton(w,'Cancel Document');
  const trigger=button(w,'Cancel Document');assert.equal(trigger.closest('details'),null);trigger.click();
  await waitForButton(w,'Keep Document');
  const dialog=w.document.querySelector('.document-cancel-dialog');assert.equal(dialog.open,true);assert.match(dialog.textContent,/IN-202610-901/);assert.equal(w.document.activeElement,button(w,'Keep Document'));assert.equal(calls,0);
  button(w,'Keep Document').click();await waitUntil(()=>!w.document.querySelector('dialog'));assert.equal(calls,0);
  trigger.click();await waitForButton(w,'Confirm Cancellation');w.document.querySelector('dialog').dispatchEvent(new w.Event('cancel',{cancelable:true}));await waitUntil(()=>!w.document.querySelector('dialog'));assert.equal(calls,0);
  trigger.click();await waitForButton(w,'Confirm Cancellation');button(w,'Confirm Cancellation').click();await waitUntil(()=>w.document.querySelector('dialog [role="alert"]'));assert.match(w.document.querySelector('dialog [role="alert"]').textContent,/Active receipts/);assert.equal(calls,1);assert.ok(trigger.isConnected);
  button(w,'Confirm Cancellation').click();await waitUntil(()=>!w.document.querySelector('dialog')&&!trigger.isConnected);assert.equal(calls,2);assert.equal(w.document.querySelector('dialog'),null);
  const snapshot=JSON.parse(w.sessionStorage.getItem('optima-quote-draft-v3:qa@example.com'));assert.equal(snapshot.typeDrafts.INVOICE,undefined);
  w.document.querySelector('nav button[title="Create Document"]').click();await wait();assert.equal(field(w,'Description (Free Text)').value,'Active quotation remains');
 }finally{dom.window.close();}
});

test('issued Quotation retains original form, table, totals and stored payload while Invoice and Receipt are edited and saved',async()=>{
 const {b,dom,w}=await ui();try{
  const r=await b.send(input({documentType:'QUOTATION',documentStatus:'ISSUED',documentNo:'QT-202610-811',lang:'en',showDiscount:true,paymentTerms:'Original quote terms',items:[{id:'scope',qty:2,unitPrice:120000,discount:20,unit:'Day',description:'Original quotation scope',details:'Line one\nLine two',category:'Training'}]}));const quote=await r.json();const original=JSON.stringify(b.records.get(quote.id));
  w.document.querySelector('nav button[title="All Documents"]').click();await waitForButton(w,'Open Document');button(w,'Open Document').click();await wait(100);
  assert.ok(field(w,'Description'));assert.ok(field(w,'Details'));assert.ok(field(w,'Discount (%)'));assert.equal(field(w,'Item type').value,'QUANTITY');assert.equal(field(w,'Amount / installment'),undefined);assert.equal(field(w,'Quantity display (Free Text, optional)'),undefined);
  assert.deepEqual([...w.document.querySelectorAll('.paper .doc-items th')].map(x=>x.textContent),['Item','Qty','Unit Price','Discount','Amount']);assert.match(w.document.querySelector('.paper .doc-items').textContent,/2 Day/);assert.match(w.document.querySelector('.paper .doc-summary').textContent,/205,440.00/);const table=w.document.querySelector('.paper .doc-items').outerHTML;const summary=w.document.querySelector('.paper .doc-summary').textContent;
  for(const [type,no,amount] of [['Invoice','812','48000'],['Receipt','813','24000']]){
   button(w,type).click();await wait();fill(w,w.document.querySelector('input[aria-label="Numeric document suffix"]'),no);fill(w,field(w,'Description (Free Text)'),type+' only');fill(w,field(w,'Amount / installment'),amount);fill(w,field(w,type==='Invoice'?'Billing details / Payment terms (Free Text)':'Payment Details'),type+' terms');await wait();w.document.querySelector('button[aria-label="Save Document"]').click();await wait(100);assert.match(w.document.querySelector('.status').textContent,/successfully/);assert.equal(JSON.stringify(b.records.get(quote.id)),original);
   button(w,'Quotation').click();await wait();assert.equal(field(w,'Description').value,'Original quotation scope');assert.equal(field(w,'Payment Terms').value,'Original quote terms');assert.equal(w.document.querySelector('.paper .doc-items').outerHTML,table);assert.equal(w.document.querySelector('.paper .doc-summary').textContent,summary);
  }
  assert.equal(b.records.size,3);const invoice=[...b.records.values()].find(x=>x.documentType==='INVOICE');const forbidden=input({id:quote.id,revision:1,documentNo:invoice.documentNo});assert.equal((await b.send(forbidden)).status,400);assert.equal(JSON.stringify(b.records.get(quote.id)),original);
 }finally{dom.window.close();}
});

test('opening a linked Invoice then switching to Quotation loads the saved quotation, never invoice fields',async()=>{
 const b=backend();const qr=await b.send(input({documentType:'QUOTATION',documentNo:'QT-202610-821',lang:'en',items:[{id:'q',qty:5,unitPrice:80000,discount:10,description:'Original saved scope',unit:'Day'}],paymentTerms:'Original saved terms'}));const quote=await qr.json();const ir=await b.send(input({documentNo:'IN-202610-822',lang:'en',relatedQuotationId:quote.id,paymentTerms:'Invoice installment terms'}));const inv=await ir.json();const ip=b.records.get(inv.id);const {dom,w}=await ui({backend:b,snapshot:JSON.stringify({...JSON.parse(ip.payload),revision:ip.revision,manualDocumentNumbering:true})});try{
  fill(w,field(w,'Description (Free Text)'),'Unsaved invoice detail');await wait();button(w,'Quotation').click();await wait(100);assert.equal(field(w,'Description').value,'Original saved scope');assert.equal(field(w,'Payment Terms').value,'Original saved terms');assert.equal(field(w,'Quantity').value,'5');assert.equal(w.document.querySelector('input[aria-label="Numeric document suffix"]').value,'821');button(w,'Invoice').click();await wait();assert.equal(field(w,'Description (Free Text)').value,'Unsaved invoice detail');assert.equal(field(w,'Billing details / Payment terms (Free Text)').value,'Invoice installment terms');
 }finally{dom.window.close();}
});

test('UI: account-scoped session drafts never read another account or old global localStorage',async()=>{
 const first=await ui();let second;try{fill(first.w,field(first.w,'Description'),'Account A draft');await wait();const backup=first.w.sessionStorage.getItem('optima-quote-draft-v3:qa@example.com');assert.ok(backup);second=await ui({user:{email:'other@example.com',displayName:'Other'},snapshot:backup,backend:first.b});assert.notEqual(field(second.w,'Description').value,'Account A draft');assert.ok(second.w.sessionStorage.getItem('optima-quote-draft-v3:other@example.com'));assert.equal(second.w.localStorage.getItem('optima-quote-draft-v2'),null);}finally{first.dom.window.close();second?.dom.window.close();}
});
test('UI: opening another saved document keeps an unsaved invoice; declining New preserves its fields',async()=>{
 const {b,dom,w}=await ui();try{const r=await b.send(input({documentType:'QUOTATION',documentNo:'QT-202610-951',lang:'en',items:[{id:'q',qty:1.5,unitPrice:1000,description:'Saved scope'}]}));const q=await r.json();button(w,'Invoice').click();await wait();fill(w,field(w,'Amount / installment'),'7777');fill(w,field(w,'Description (Free Text)'),'Pending invoice');await wait();w.confirm=()=>false;w.document.querySelector('button[aria-label="New Document"]').click();await wait();assert.equal(field(w,'Amount / installment').value,'7,777');w.confirm=()=>true;w.document.querySelector('nav button[title="All Documents"]').click();await waitForButton(w,'Open Document');button(w,'Open Document').click();await wait(100);assert.equal(field(w,'Quantity').value,'1.5');assert.match(w.document.querySelector('.paper .doc-items').textContent,/1.5/);button(w,'Invoice').click();await wait();assert.equal(field(w,'Amount / installment').value,'7,777');assert.equal(field(w,'Description (Free Text)').value,'Pending invoice');assert.ok(q.id);}finally{dom.window.close();}
});
test('UI: saving freezes edit controls; PDF dialog contains keyboard focus and closes with Escape',async()=>{
 const {dom,w}=await ui();try{fill(w,w.document.querySelector('input[aria-label="Numeric document suffix"]'),'952');fill(w,field(w,'Company Name *'),'Client');fill(w,field(w,'Unit Price'),'1000');await wait();let release;const original=w.fetch;w.fetch=async(url,opts)=>opts?.method==='POST'?new Promise(resolve=>{release=()=>original(url,opts).then(resolve)}):original(url,opts);w.document.querySelector('button[aria-label="Save Document"]').click();await wait();assert.equal(field(w,'Unit Price').matches(':disabled'),true);assert.equal(w.document.querySelector('.desktop-topbar-lang button').disabled,true);release();await wait(100);assert.equal(field(w,'Unit Price').matches(':disabled'),false);w.document.querySelector('button[aria-label="Print / PDF"]').click();await wait();const controls=[...w.document.querySelectorAll('.pdf-options button')];assert.equal(w.document.activeElement,controls[0]);controls.at(-1).focus();w.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}));assert.equal(w.document.activeElement,controls[0]);w.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await wait();assert.equal(w.document.querySelector('.pdf-options'),null);}finally{dom.window.close();}
});
test('UI: historical revisions are read-only and return to the latest document without overwriting it',async()=>{
 const {b,dom,w}=await ui();try{const r=await b.send(input({documentType:'QUOTATION',documentNo:'QT-202610-953',lang:'en',items:[{id:'q',qty:1,unitPrice:1000,description:'Latest scope'}]}));const q=await r.json();const original=w.fetch;w.fetch=async(url,opts)=>String(url).endsWith('/revisions')?Response.json({revisions:[{revision:1,status:'ISSUED',createdAt:'2026-10-12',payload:{...JSON.parse(b.records.get(q.id).payload),items:[{id:'q',qty:1,unitPrice:500,description:'Old scope'}]}}]}):original(url,opts);w.document.querySelector('nav button[title="All Documents"]').click();await waitForButton(w,'Open Document');button(w,'Open Document').click();await wait(100);button(w,'Revision history').click();await wait();fill(w,w.document.querySelector('select[aria-label="Document revision"]'),'1');await wait();assert.equal(field(w,'Description').value,'Old scope');assert.equal(field(w,'Description').matches(':disabled'),true);assert.equal(w.document.querySelector('button[aria-label="Save Document"]').disabled,true);assert.doesNotMatch(w.document.querySelector('.paper').textContent,/HISTORICAL VERSION|Revision \d/);assert.match(w.document.querySelector('.editor').textContent,/HISTORICAL VERSION/);fill(w,w.document.querySelector('select[aria-label="Document revision"]'),'current');await wait();assert.equal(field(w,'Description').value,'Latest scope');assert.equal(field(w,'Description').matches(':disabled'),false);assert.equal(JSON.parse(b.records.get(q.id).payload).items[0].description,'Latest scope');}finally{dom.window.close();}
});

test('UI: pending signature survives refresh in its account session backup; a fresh Pricing page starts blank',async()=>{
 const first=await ui();let restored;try{const draft=JSON.parse(first.w.sessionStorage.getItem('optima-quote-draft-v3:qa@example.com'));const image='data:image/png;base64,iVBORw0KGgoAAAAA';draft.signatureDataUrl=image;draft.typeDrafts.QUOTATION.signatureDataUrl=image;draft.manualDocumentNumbering=true;restored=await ui({snapshot:JSON.stringify(draft)});assert.equal(restored.w.document.querySelector('.signature-upload img').getAttribute('src'),image);const backup=JSON.parse(restored.w.sessionStorage.getItem('optima-quote-draft-v3:qa@example.com'));assert.equal(backup.signatureDataUrl,image);restored.w.document.querySelector('nav button[title="Pricing Calculator"]').click();await wait();assert.equal(restored.w.document.querySelector('input[aria-label="Training Delivery rate"]').value,'');}finally{first.dom.window.close();restored?.dom.window.close();}
});

test('UI: editing the middle of a comma-formatted numeric field preserves the cursor',async()=>{const {dom,w}=await ui();try{const el=field(w,'Unit Price');el.focus();await wait();Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,'value').set.call(el,'12,934.5');el.setSelectionRange(4,4);el.dispatchEvent(new w.Event('input',{bubbles:true}));await wait(80);assert.equal(el.value,'12,934.5');assert.equal(el.selectionStart,4);el.blur();await wait();assert.equal(el.value,'12,934.5');}finally{dom.window.close();}});
test('UI: numeric spinbuttons respond to arrow keys and preserve the lower bound and formatted value',async()=>{const {dom,w}=await ui();try{
 const el=field(w,'Unit Price');el.focus();await wait();fill(w,el,'999');await wait();
 el.dispatchEvent(new w.KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true,cancelable:true}));await wait();assert.equal(el.value,'1,000');assert.equal(el.getAttribute('aria-valuenow'),'1000');
 fill(w,el,'0');await wait();el.dispatchEvent(new w.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}));await wait();assert.equal(el.value,'0');
}finally{dom.window.close();}});
test('Phase B: legacy quotation amount rows keep the Quotation form and title without changing their mode or total',async()=>{
 const {b,dom,w}=await ui();try{const r=await b.send(input({documentType:'QUOTATION',documentNo:'QT-202610-961',lang:'en',programTitle:'Legacy program',items:[{id:'legacy',mode:'AMOUNT',amount:48000,description:'Legacy scope',details:'One\nTwo'}]}));const saved=await r.json();const original=b.records.get(saved.id).payload;w.document.querySelector('nav button[title="All Documents"]').click();await waitForButton(w,'Open Document');button(w,'Open Document').click();await wait(100);assert.equal(field(w,'Course / Program Title').value,'Legacy program');assert.equal(field(w,'Amount').value,'48,000');assert.equal(field(w,'Item type').value,'AMOUNT');assert.equal(field(w,'Billing details / Payment terms (Free Text)'),undefined);assert.match(w.document.querySelector('.paper .doc-summary').textContent,/51,360.00/);button(w,'Invoice').click();await wait();fill(w,field(w,'Amount / installment'),'24000');await wait();button(w,'Quotation').click();await wait();assert.equal(field(w,'Amount').value,'48,000');assert.equal(b.records.get(saved.id).payload,original);}finally{dom.window.close();}
});
test('Phase B: focus and blur preserve legacy precision and do not change the document total',async()=>{
 const {b,dom,w}=await ui();try{const id='legacy-precision';const raw=input({documentType:'QUOTATION',documentNo:'QT-202610-962',lang:'en',calculationVersion:1,items:[{id:'legacy',qty:3,unitPrice:.335,discount:0,description:'Legacy precision'}]});b.records.set(id,{...raw,id,revision:1,status:'DRAFT',totalMinor:108,updatedByEmail:'qa@example.com',payload:JSON.stringify(raw.payload)});w.document.querySelector('nav button[title="All Documents"]').click();await waitForButton(w,'Open Document');button(w,'Open Document').click();await wait(100);const el=field(w,'Unit Price'),before=w.document.querySelector('.paper .doc-summary').textContent;assert.equal(el.value,'0.335');el.focus();await wait();el.blur();await wait();assert.equal(el.value,'0.335');assert.equal(w.document.querySelector('.paper .doc-summary').textContent,before);assert.equal(JSON.parse(w.sessionStorage.getItem('optima-quote-draft-v3:qa@example.com')).items[0].unitPrice,.335);}finally{dom.window.close();}
});
test('Phase B: a newly saved quotation can return its current inputs to Pricing immediately',async()=>{
 const {dom,w}=await ui();try{fill(w,w.document.querySelector('input[aria-label="Numeric document suffix"]'),'963');fill(w,field(w,'Company Name *'),'Pricing return');fill(w,field(w,'Description'),'Training Delivery');fill(w,field(w,'Category'),'Training');fill(w,field(w,'Quantity'),'2.5');fill(w,field(w,'Unit Price'),'80000');await wait();w.document.querySelector('button[aria-label="Save Document"]').click();await wait(100);w.document.querySelector('nav button[title="Pricing Calculator"]').click();await wait();assert.equal(w.document.querySelector('input[aria-label="Training Delivery Qty"]').value,'2.5');assert.equal(w.document.querySelector('input[aria-label="Training Delivery rate"]').value,'80,000');}finally{dom.window.close();}
});
test('Phase B: Pricing survives refresh within a session, but sign-out clears only Pricing',async()=>{
 const {dom,w}=await ui();let refreshed;try{w.document.querySelector('nav button[title="Pricing Calculator"]').click();await wait();fill(w,w.document.querySelector('input[aria-label="Training Delivery rate"]'),'12345');await wait();const snapshot=w.sessionStorage.getItem('optima-quote-draft-v3:qa@example.com:pricing');assert.equal(JSON.parse(snapshot).values.deliveryRate,12345);refreshed=await ui({pricingSnapshot:snapshot});refreshed.w.document.querySelector('nav button[title="Pricing Calculator"]').click();await wait();assert.equal(refreshed.w.document.querySelector('input[aria-label="Training Delivery rate"]').value,'12,345');const event=new w.Event('beforeunload',{cancelable:true});w.dispatchEvent(event);assert.equal(event.defaultPrevented,true);w.document.querySelector('a').addEventListener('click',e=>e.preventDefault());w.document.querySelector('a').click();assert.equal(w.sessionStorage.getItem('optima-quote-draft-v3:qa@example.com:pricing'),null);assert.ok(w.sessionStorage.getItem('optima-quote-draft-v3:qa@example.com'));}finally{dom.window.close();refreshed?.dom.window.close();}
});
test('Phase B: conflicting saves preserve edits in the active document',async()=>{
 const {dom,w}=await ui();try{fill(w,w.document.querySelector('input[aria-label="Numeric document suffix"]'),'965');fill(w,field(w,'Company Name *'),'Keep conflict draft');fill(w,field(w,'Unit Price'),'1000');await wait();w.document.querySelector('button[aria-label="Save Document"]').click();await wait(100);fill(w,field(w,'Details'),'Unsaved work must survive');await wait();const original=w.fetch;w.fetch=(url,opts)=>opts?.method==='POST'?Promise.resolve(Response.json({error:'Conflict: newer revision exists'},{status:409})):original(url,opts);w.document.querySelector('button[aria-label="Save Document"]').click();await wait(100);assert.equal(field(w,'Details').value,'Unsaved work must survive');assert.match(w.document.querySelector('.status').textContent,/Conflict/);}finally{dom.window.close();}
});
test('Phase B: New Quotation cannot silently clear pending Pricing inputs',async()=>{
 const {dom,w}=await ui();try{w.document.querySelector('nav button[title="Pricing Calculator"]').click();await wait();fill(w,w.document.querySelector('input[aria-label="Training Delivery rate"]'),'98765');await wait();w.document.querySelector('nav button[title="Create Document"]').click();await wait();w.confirm=()=>false;w.document.querySelector('button[aria-label="New Document"]').click();await wait();w.document.querySelector('nav button[title="Pricing Calculator"]').click();await wait();assert.equal(w.document.querySelector('input[aria-label="Training Delivery rate"]').value,'98,765');}finally{dom.window.close();}
});
test('Phase B: legacy Pricing displays original totals and blocks a silent precision-changing conversion',async()=>{
 const snapshot={...input({documentType:'QUOTATION',documentNo:'QT-202610-966',lang:'en',calculationVersion:1,items:[{id:'old',mode:'QUANTITY',qty:3,unitPrice:.335,discount:0,description:'Training Delivery',category:'Training',details:'Legacy'}]}).payload,id:'legacy-calculation',revision:1,manualDocumentNumbering:true};const {dom,w,b}=await ui({snapshot:JSON.stringify(snapshot)});try{w.document.querySelector('nav button[title="Pricing Calculator"]').click();await wait();assert.match(w.document.querySelector('.pricing-totals').textContent,/1.08/);w.document.querySelector('button[aria-label="Create Quotation"]').click();await wait();assert.match(w.document.querySelector('.status').textContent,/no conversion has been made/i);assert.equal(b.records.size,0);assert.equal(JSON.parse(w.sessionStorage.getItem('optima-quote-draft-v3:qa@example.com')).id,'legacy-calculation');}finally{dom.window.close();}
});
test('Phase C: payment status is separate UI information and never changes invoice status or printed content',async()=>{
 const {b,dom,w}=await ui();try{button(w,'Invoice').click();await wait();fill(w,w.document.querySelector('input[aria-label="Numeric document suffix"]'),'971');fill(w,field(w,'Company Name *'),'Client');fill(w,field(w,'Amount / installment'),'10000');await wait();w.document.querySelector('button[aria-label="Save Document"]').click();await wait(100);const invoice=[...b.records.values()].find(record=>record.documentType==='INVOICE');const original=w.fetch;w.fetch=(url,opts)=>String(url).endsWith('/reconciliation')?Promise.resolve(Response.json({documentId:invoice.id,payment:{status:'PARTIAL',currency:'THB',invoiceBeforeVatMinor:1000000,receivedBeforeVatMinor:400000,invoiceTotalMinor:1070000,settledTotalMinor:428000,cashReceivedMinor:416000,withholdingMinor:12000,outstandingMinor:642000,excessMinor:0,receiptCount:1,warnings:[]}})):original(url,opts);const before=w.document.querySelector('.paper').textContent;button(w,'Refresh payment status').click();await wait(100);const note=w.document.querySelector('[aria-label="Payment reconciliation"]');assert.match(note.textContent,/Partially paid/);assert.match(note.textContent,/6,420/);assert.equal(field(w,'Document Status').value,'DRAFT');assert.equal(w.document.querySelector('.paper').textContent,before);assert.equal(b.records.get(invoice.id).status,'DRAFT');}finally{dom.window.close();}
});
test('Phase C: reopening a receipt loads its exact saved invoice and preserves receipt edits on return',async()=>{
 const b=backend();const r=await b.send(input({documentNo:'IN-202610-972',lang:'en',items:[{id:'i',mode:'AMOUNT',amount:10000,description:'Original invoice scope'}]}));const invoice=await r.json();const snapshot={...input({documentType:'RECEIPT',documentNo:'RE-202610-972',lang:'en',relatedInvoiceNo:'IN-202610-972',items:[{id:'r',mode:'AMOUNT',amount:4000,description:'Receipt scope'}]}).payload,id:'saved-receipt',revision:1,manualDocumentNumbering:true};const {dom,w}=await ui({backend:b,snapshot:JSON.stringify(snapshot)});try{fill(w,field(w,'Description (Free Text)'),'Pending receipt scope');await wait();button(w,'Invoice').click();await wait(150);assert.equal(field(w,'Description (Free Text)').value,'Original invoice scope');assert.match(w.document.querySelector('.revision-tools').textContent,new RegExp(invoice.id));button(w,'Receipt').click();await wait();assert.equal(field(w,'Description (Free Text)').value,'Pending receipt scope');assert.equal(field(w,'Amount / installment').value,'4,000');}finally{dom.window.close();}
});

test('Signature size validates at save, remains optional for legacy documents and does not change money',async()=>{
 const b=backend();const base=input();for(const scale of [49,301,-1,1.5,'200',null]){const r=await b.send({...base,payload:{...base.payload,signatureScale:scale}});assert.equal(r.status,400);}
 for(const scale of [undefined,50,100,225,300]){const body=input({documentNo:'IN-202610-'+(1000+(scale??0)),...(scale===undefined?{}:{signatureScale:scale})});const r=await b.send(body);assert.equal(r.status,200,await r.clone().text());const saved=await r.json();assert.equal(saved.payload.signatureScale,scale);assert.equal(calculatePricing(saved.payload).amountDue,49920);}
});

test('Signature controls preserve legacy size, preview proportions, saved size and independent type drafts',async()=>{
 const initial=await ui();let serialized;try{const p=JSON.parse(initial.w.sessionStorage.getItem('optima-quote-draft-v3:qa@example.com'));p.signatureKey='12345678-1234-4234-8234-123456789abc';delete p.signatureScale;p.typeDrafts.QUOTATION={...p.typeDrafts.QUOTATION,signatureKey:p.signatureKey};delete p.typeDrafts.QUOTATION.signatureScale;serialized=JSON.stringify(p);}finally{initial.dom.window.close();}
 const {b,dom,w}=await ui({snapshot:serialized});try{
 const size=()=>w.document.querySelector('input[aria-label="Signature size (%)"]');const image=()=>w.document.querySelector('.paper .signatures img');assert.equal(size().value,'100');assert.equal(image().style.height,'38px');
 fill(w,size(),'225');await wait();assert.equal(image().style.height,'85.5px');assert.equal(image().style.maxWidth,'min(100%, 315px)');button(w,'Reset size').click();await wait();assert.equal(size().value,'100');fill(w,size(),'225');await wait();
 fill(w,w.document.querySelector('input[aria-label="Numeric document suffix"]'),'977');fill(w,field(w,'Company Name *'),'QA Signature Client');fill(w,field(w,'Unit Price'),'1000');w.document.querySelector('button[aria-label="Save Document"]').click();await wait(100);const q=[...b.records.values()][0];assert.equal(JSON.parse(q.payload).signatureScale,225);assert.equal(q.totalMinor,107000);
 button(w,'Invoice').click();await wait();fill(w,size(),'150');await wait();button(w,'Quotation').click();await wait();assert.equal(size().value,'225');assert.equal(image().style.height,'85.5px');button(w,'Invoice').click();await wait();assert.equal(size().value,'150');
 }finally{dom.window.close();}
});

test('Audit: saving a profile recovers readiness after a failed initial read and a stale failed read cannot undo it',async()=>{
 for(const delayed of [false,true]){let release;const profile={name:'Recovered Issuer',position:'Training Manager',phone:'000'};const {dom,w}=await ui({fetchOverride:(url,opts)=>{if(url==='/api/profile')return opts.method==='POST'?Promise.resolve(Response.json({profile})):delayed?new Promise(resolve=>{release=()=>resolve(Response.json({error:'Old failed read'},{status:503}));}):Promise.resolve(Response.json({error:'Unavailable'},{status:503}));if(url==='/api/users')return Promise.resolve(Response.json({users:[]}));}});try{
  w.document.querySelector('nav button[title="Settings"]').click();await wait();fill(w,field(w,'Profile name'),'Recovered Issuer');button(w,'Save my profile').click();await wait();release?.();await wait();assert.equal(w.document.querySelector('.settings-view [role="alert"]')?.textContent??null,null);w.document.querySelector('nav button[title="Create Document"]').click();await wait();w.document.querySelector('button[aria-label="New Document"]').click();await wait();assert.equal(field(w,'Full Name').value,'Recovered Issuer');
 }finally{dom.window.close();}}
});

test('Audit: company field labels use stable keys rather than incoming JSON property order',async()=>{
 const company=Object.fromEntries(Object.entries(defaultCompanySettings).reverse());const {dom,w}=await ui({fetchOverride:(url)=>url==='/api/settings'?Promise.resolve(Response.json({defaults:defaultDocumentSettings,company})):url==='/api/users'?Promise.resolve(Response.json({users:[]})):undefined});try{w.document.querySelector('nav button[title="Settings"]').click();await wait();assert.equal(field(w,'Company name (English)').value,defaultCompanySettings.nameEn);assert.equal(field(w,'Address (Thai)').value,defaultCompanySettings.addressTh);}finally{dom.window.close();}
});

test('Audit: signature reads keep the most recently selected file, cancel on removal and block a premature save',async()=>{
 const {dom,w}=await ui();try{const readers=[];w.FileReader=class{readAsDataURL(){readers.push(this);}};const choose=(name)=>{const input=w.document.querySelector('input[type=file]');Object.defineProperty(input,'files',{value:[new w.File(['qa'],name,{type:'image/png'})],configurable:true});input.dispatchEvent(new w.Event('change',{bubbles:true}));};const done=(index,value)=>{readers[index].result=value;readers[index].onload();};
 choose('a.png');await wait();assert.equal(w.document.querySelector('button[aria-label="Save Document"]').disabled,true);choose('b.png');await wait();done(1,'data:image/png;base64,Qg==');await wait();done(0,'data:image/png;base64,QQ==');await wait();assert.equal(w.document.querySelector('.signature-upload img').getAttribute('src'),'data:image/png;base64,Qg==');choose('c.png');await wait();button(w,'Remove').click();await wait();done(2,'data:image/png;base64,Qw==');await wait();assert.equal(w.document.querySelector('.signature-upload img'),null);
 }finally{dom.window.close();}
});

test('Audit: a menu visit fetches the document list once; a later activity request wins over an earlier response',async()=>{
 let reads=0;const releases=[];const {dom,w}=await ui({fetchOverride:(url,opts,base)=>{if(url.startsWith('/api/documents?q=')){reads++;return base(url,opts);}if(url.startsWith('/api/audit-logs'))return new Promise(resolve=>releases.push(resolve));}});try{
 w.document.querySelector('nav button[title="All Documents"]').click();await wait(400);assert.equal(reads,1);
 const logs=w.document.querySelector('nav button[title="Activity Log"]');logs.click();await wait();logs.click();await wait();assert.equal(releases.length,2);const row={id:'last',action:'LATEST',documentNo:'QT-202610-001',actorEmail:'qa@example.com',details:'Latest request',createdAt:'2026-10-31T00:00:00Z'};releases[1](Response.json({logs:[row]}));await wait();releases[0](Response.json({logs:[{...row,id:'old',action:'STALE'}]}));await wait();assert.match(w.document.querySelector('.log-table').textContent,/LATEST/);assert.doesNotMatch(w.document.querySelector('.log-table').textContent,/STALE/);
 }finally{dom.window.close();}
});

test('Audit: new documents use exact cents and existing version-2 documents retain their recorded arithmetic',async()=>{
 const b=backend();const modern=input({documentType:'QUOTATION',documentNo:'QT-202610-9991',calculationVersion:3,vatRate:0,items:[{qty:10.075,unitPrice:1,description:'Fractional service'}]});const r=await b.send(modern);assert.equal(r.status,200);const saved=await r.json();assert.equal(saved.payload.calculationVersion,3);assert.equal(b.records.get(saved.id).totalMinor,1008);
 const row=b.records.get(saved.id);const oldPayload={...JSON.parse(row.payload),calculationVersion:2};b.records.set(saved.id,{...row,payload:JSON.stringify(oldPayload),totalMinor:1007});const update=await b.send({...modern,id:saved.id,revision:1,payload:{...oldPayload,notes:'Presentation edit'}});assert.equal(update.status,200);const updated=await update.json();assert.equal(updated.payload.calculationVersion,2);assert.equal(b.records.get(saved.id).totalMinor,1007);
});

test('Audit: profile fields cannot accept edits while their save is pending',async()=>{
 let release;const {dom,w}=await ui({fetchOverride:(url,opts)=>{if(url==='/api/profile'&&opts.method==='POST')return new Promise(resolve=>{release=()=>resolve(Response.json({profile:{name:'Saving issuer',position:'',phone:''}}));});if(url==='/api/users')return Promise.resolve(Response.json({users:[]}));}});try{w.document.querySelector('nav button[title="Settings"]').click();await wait();fill(w,field(w,'Profile name'),'Saving issuer');button(w,'Save my profile').click();await wait();assert.equal(field(w,'Profile name').disabled,true);release();await wait();assert.equal(field(w,'Profile name').disabled,false);assert.equal(field(w,'Profile name').value,'Saving issuer');}finally{dom.window.close();}
});


test('Quotation free text: switching modes excludes stale amounts, preserves multiline scope, saves and reopens without a sequence column',async()=>{
 const {b,dom,w}=await ui();try{
  fill(w,w.document.querySelector('input[aria-label="Numeric document suffix"]'),'985');fill(w,field(w,'Company Name *'),'Free text client');fill(w,field(w,'Unit Price'),'10000');await wait();
  const before=w.document.querySelector('.paper .doc-summary').textContent;
  button(w,'Add Item').click();await wait();
  const card=w.document.querySelectorAll('.item-card')[1];
  fill(w,card.querySelector('select'),'TEXT');await wait();
  const textCard=w.document.querySelectorAll('.item-card')[1];const areas=textCard.querySelectorAll('textarea');
  fill(w,areas[0],'Program notes\nSecond title line');fill(w,areas[1],'First detail\n• Second detail');await wait();
  assert.equal(textCard.querySelectorAll('input[role="spinbutton"]').length,0);assert.equal(w.document.querySelector('.paper .doc-summary').textContent,before);
  const row=w.document.querySelector('.paper .quotation-text-row');assert.equal(row.cells.length,1);assert.equal(row.cells[0].colSpan,5);assert.equal([...row.querySelectorAll('.doc-item-heading p')].map(p=>p.textContent).join('\n'),'Program notes\nSecond title line');assert.equal([...row.querySelectorAll('.doc-item-details p')].map(p=>p.textContent).join('\n'),'First detail\n• Second detail');
  assert.equal([...w.document.querySelectorAll('.paper .doc-items th')].some(x=>x.textContent==='#'),false);
  w.document.querySelector('button[aria-label="Save Document"]').click();await wait(150);
  const saved=[...b.records.values()][0];assert.ok(saved);const payload=JSON.parse(saved.payload);assert.equal(payload.items[1].mode,'TEXT');assert.equal(payload.items[1].details,'First detail\n• Second detail');
  button(w,'Invoice').click();await wait();assert.equal(w.document.querySelector('.paper .doc-items th').textContent,'Item');button(w,'Quotation').click();await wait();assert.match(w.document.querySelector('.paper .quotation-text-row').textContent,/Second title line/);assert.equal(b.records.get(saved.id).payload,saved.payload);
  w.document.querySelector('nav button[title="All Documents"]').click();await waitForButton(w,'Open Document');button(w,'Open Document').click();await wait(100);assert.equal(w.document.querySelector('.paper .quotation-text-row td').colSpan,5);assert.equal(w.document.querySelector('.paper .doc-summary').textContent,before);
 }finally{dom.window.close();}
});
test('Quotation text-only drafts exclude stale money; hidden discount keeps full/net amounts and summary independent',async()=>{
 const rows=[{id:'money',mode:'QUANTITY',qty:1,unitPrice:10000,discount:20,description:'Service'},{id:'text',mode:'TEXT',qty:99,unitPrice:999999,amount:999999,discount:99,description:'Note',details:'No calculation'}];
 for(const hiddenDiscountAmount of ['GROSS','NET']){const {dom,w}=await ui({snapshot:JSON.stringify({...input({documentType:'QUOTATION',lang:'en',items:rows}).payload,showDiscount:false,hiddenDiscountAmount,manualDocumentNumbering:true})});try{
  const table=w.document.querySelector('.paper .quotation-items');assert.equal(table.querySelectorAll('th').length,4);assert.equal(table.querySelector('.quotation-text-cell').colSpan,4);assert.equal(table.querySelector('tbody tr:first-child td:last-child').textContent,hiddenDiscountAmount==='GROSS'?'10,000.00':'8,000.00');assert.match(w.document.querySelector('.paper .doc-summary').textContent,/8,560.00/);
 }finally{dom.window.close();}}
 const b=backend();const result=await b.send(input({documentType:'QUOTATION',documentNo:'QT-202610-986',items:[rows[1]]}));assert.equal(result.status,200);const saved=await result.json();assert.equal(b.records.get(saved.id).totalMinor,0);
});

test('Quotation mode conversion excludes existing prices without altering invoice or receipt table numbering',async()=>{
 const {dom,w}=await ui();try{fill(w,field(w,'Quantity'),'3');fill(w,field(w,'Unit Price'),'12345');await wait();fill(w,field(w,'Item type'),'TEXT');await wait();assert.equal(field(w,'Quantity'),undefined);assert.equal(field(w,'Unit Price'),undefined);assert.match(w.document.querySelector('.paper .doc-summary').textContent,/0.00/);const draft=JSON.parse(w.sessionStorage.getItem('optima-quote-draft-v3:qa@example.com'));assert.equal(draft.items[0].qty,3);assert.equal(draft.items[0].unitPrice,12345);fill(w,field(w,'Item type'),'QUANTITY');await wait();assert.equal(field(w,'Quantity').value,'3');assert.equal(field(w,'Unit Price').value,'12,345');for(const type of ['Invoice','Receipt']){button(w,type).click();await wait();assert.equal(w.document.querySelector('.paper .doc-items th').textContent,'Item');}}finally{dom.window.close();}
});

test('Pinned layout measures menu and action heights and recomputes preview offsets after resize and printing',async()=>{
 const {dom,w}=await ui();try{
  const menu=w.document.querySelector('.workspace-ribbon'),toolbar=w.document.querySelector('.topbar'),root=w.document.querySelector('.app-shell');
  let menuHeight=88,toolbarHeight=120,pinned=true;
  menu.getBoundingClientRect=()=>({height:menuHeight});toolbar.getBoundingClientRect=()=>({height:toolbarHeight});
  const style=w.getComputedStyle.bind(w);w.getComputedStyle=el=>el===toolbar?{position:pinned?'sticky':'relative'}:style(el);
  const settle=async(expected)=>{for(let i=0;i<100&&root.style.getPropertyValue('--workspace-preview-top')!==expected;i++)await wait(10);assert.equal(root.style.getPropertyValue('--workspace-preview-top'),expected);};
  w.dispatchEvent(new w.Event('resize'));await settle('228px');
  assert.equal(root.style.getPropertyValue('--workspace-menu-height'),'88px');assert.equal(root.style.getPropertyValue('--workspace-toolbar-height'),'120px');
  menuHeight=140;toolbarHeight=174;w.dispatchEvent(new w.Event('resize'));await settle('334px');
  pinned=false;w.dispatchEvent(new w.Event('resize'));await settle('152px');
  pinned=true;menuHeight=80;toolbarHeight=86;w.dispatchEvent(new w.Event('afterprint'));await settle('186px');
  assert.equal(w.document.querySelector('.preview').getAttribute('tabindex'),'0','Long preview can be focused and scrolled with the keyboard');
 }finally{dom.window.close();}
});

test('Quotation net unit input updates six-decimal discount, saves/reopens exact targets and keeps Invoice independent',async()=>{
 const {b,dom,w}=await ui();try{
  fill(w,field(w,'Unit Price'),'120000');fill(w,field(w,'Quantity'),'3');await wait();
  fill(w,field(w,'Unit Price after Discount'),'95000');await wait();
  assert.equal(field(w,'Discount (%)').value,'20.833333');assert.equal(w.document.querySelector('.paper .quotation-items colgroup col:nth-child(4)').style.width,'13%');assert.match(w.document.querySelector('.paper .quotation-items').textContent,/20\.83%/);assert.match(w.document.querySelector('.paper .doc-summary').textContent,/304,950\.00/);
  fill(w,w.document.querySelector('[aria-label="Numeric document suffix"]'),'777');fill(w,field(w,'Company Name *'),'QA reverse discount');await wait();w.document.querySelector('button[aria-label="Save Document"]').click();await wait(120);
  const row=[...b.records.values()][0];assert.ok(row);const saved=JSON.parse(row.payload);assert.equal(saved.items[0].netUnitPrice,95000);assert.equal(saved.items[0].discountPrecision,6);assert.equal(row.totalMinor,30495000);
  button(w,'Invoice').click();await wait();assert.equal(field(w,'Unit Price after Discount'),undefined);button(w,'Quotation').click();await wait();assert.equal(field(w,'Unit Price after Discount').value,'95,000');
  fill(w,field(w,'Discount (%)'),'12.345678');await wait();assert.equal(field(w,'Unit Price after Discount').value,'105,185.19');
  const draft=JSON.parse(w.sessionStorage.getItem('optima-quote-draft-v3:qa@example.com'));assert.equal(draft.items[0].netUnitPrice,undefined);
  fill(w,field(w,'Unit Price after Discount'),'95000');await wait();fill(w,field(w,'Item type'),'TEXT');await wait();assert.equal(field(w,'Unit Price after Discount'),undefined);assert.match(w.document.querySelector('.paper .doc-summary').textContent,/0\.00/);fill(w,field(w,'Item type'),'QUANTITY');await wait();assert.equal(field(w,'Unit Price after Discount').value,'95,000');
 }finally{dom.window.close();}
});

test('Quotation and Invoice APIs preserve six digits and reject tampered reverse prices',async()=>{
 const b=backend(),row={id:'q',mode:'QUANTITY',unitPrice:99999999.99,qty:5,netUnitPrice:98765432.10,discount:1.234568,discountPrecision:6};
 const body=input({documentType:'QUOTATION',documentNo:'QT-202610-778',items:[row]});const response=await b.send(body);assert.equal(response.status,200,await response.clone().text());const saved=await response.json();assert.equal(b.records.get(saved.id).totalMinor,52839506174);
 assert.equal((await b.send(input({documentType:'QUOTATION',documentNo:'QT-202610-779',items:[{...row,discount:1}]}))).status,400);
 assert.equal((await b.send(input({documentNo:'IN-202610-779',items:[row]}))).status,200);
});

test('Quotation document rounds discount display to two decimals in both languages without changing six-decimal inputs or money',async()=>{
 const {b,dom,w}=await ui();try{
  fill(w,field(w,'Unit Price'),'120000');fill(w,field(w,'Quantity'),'3');fill(w,field(w,'Unit Price after Discount'),'95000');await wait();
  const total=w.document.querySelector('.paper .doc-summary').textContent;
  for(const lang of ['en','th','en']){
   w.document.querySelector(`.desktop-topbar-lang button:${lang==='th'?'first':'last'}-child`).click();await wait();
   assert.equal(field(w,lang==='th'?'ส่วนลด (%)':'Discount (%)').value,'20.833333');
   for(const table of w.document.querySelectorAll('.quotation-items')){assert.match(table.textContent,/20\.83%/);assert.doesNotMatch(table.textContent,/20\.833333%/);}
  }
  assert.equal(w.document.querySelector('.paper .doc-summary').textContent,total);
  fill(w,field(w,'Discount (%)'),'12.345678');await wait();assert.match(w.document.querySelector('.paper .quotation-items').textContent,/12\.35%/);assert.equal(field(w,'Discount (%)').value,'12.345678');
  const summary=w.document.querySelector('.paper .doc-summary').textContent;
  const toggle=w.document.querySelector('[aria-label="Show discount column in item table"]');toggle.click();await wait();assert.equal(w.document.querySelector('.paper .quotation-items th').textContent,'Item');assert.equal(w.document.querySelector('.paper .doc-summary').textContent,summary);toggle.click();await wait();
  fill(w,w.document.querySelector('[aria-label="Numeric document suffix"]'),'881');fill(w,field(w,'Company Name *'),'QA display rounding');await wait();w.document.querySelector('[aria-label="Save Document"]').click();await wait(120);
  const saved=JSON.parse([...b.records.values()][0].payload);assert.equal(saved.items[0].discount,12.345678);assert.equal(saved.items[0].discountPrecision,6);
  for(const percent of ['0','100']){fill(w,field(w,'Discount (%)'),percent);await wait();assert.match(w.document.querySelector('.paper .quotation-items').textContent,new RegExp(`${percent}\\.00%`));}
 }finally{dom.window.close();}
});

test('Inline item insertion focuses the new description, preserves existing amounts and supports append, reorder, remove and save',async()=>{
 const {b,dom,w}=await ui();try{
  const scrolled=[];w.HTMLElement.prototype.scrollIntoView=function(){scrolled.push(this.dataset.itemId);};
  fill(w,field(w,'Description'),'Original A');fill(w,field(w,'Unit Price'),'120000');fill(w,field(w,'Unit Price after Discount'),'95000');await wait();const before=w.document.querySelector('.paper .doc-summary').textContent;
  w.document.querySelector('.item-insert-action button').click();await wait();let cards=[...w.document.querySelectorAll('.editor .item-card')];assert.equal(cards.length,2);assert.equal(w.document.activeElement,cards[1].querySelector('[data-item-description]'));assert.equal(scrolled.at(-1),cards[1].dataset.itemId);fill(w,w.document.activeElement,'Original B');await wait();
  cards[0].querySelector('.item-insert-action button').click();await wait();cards=[...w.document.querySelectorAll('.editor .item-card')];assert.equal(cards.length,3);assert.equal(w.document.activeElement,cards[1].querySelector('[data-item-description]'));fill(w,w.document.activeElement,'Inserted C');await wait();
  assert.deepEqual(cards.map(c=>c.querySelector('[data-item-description]').value),['Original A','Inserted C','Original B']);assert.equal(w.document.querySelector('.paper .doc-summary').textContent,before);assert.equal(field(w,'Discount (%)').value,'20.833333');
  cards[1].querySelector('[aria-label="Move item down"]').click();await wait();cards=[...w.document.querySelectorAll('.editor .item-card')];assert.deepEqual(cards.map(c=>c.querySelector('[data-item-description]').value),['Original A','Original B','Inserted C']);cards[2].querySelector('[aria-label="Remove item"]').click();await wait();
  button(w,'Add Item').click();await wait();cards=[...w.document.querySelectorAll('.editor .item-card')];assert.equal(cards.length,3);assert.equal(w.document.activeElement,cards[2].querySelector('[data-item-description]'));fill(w,w.document.activeElement,'Appended D');
  fill(w,w.document.querySelector('[aria-label="Numeric document suffix"]'),'882');fill(w,field(w,'Company Name *'),'QA item insertion');await wait();w.document.querySelector('[aria-label="Save Document"]').click();await wait(120);
  const saved=JSON.parse([...b.records.values()][0].payload);assert.deepEqual(saved.items.map(i=>i.description),['Original A','Original B','Appended D']);assert.equal(saved.items[0].netUnitPrice,95000);assert.equal(saved.items[0].discount,20.833333);assert.equal(new Set(saved.items.map(i=>i.id)).size,3);
 }finally{dom.window.close();}
});

test('Inline Invoice and Receipt insertion uses zero-amount independent rows and keeps Quotation unchanged',async()=>{
 const {dom,w}=await ui();try{
  fill(w,field(w,'Description'),'Quotation retained');fill(w,field(w,'Unit Price'),'10000');await wait();const quote=w.document.querySelector('.paper .doc-summary').textContent;
  for(const type of ['Invoice','Receipt']){
   button(w,type).click();await wait();fill(w,field(w,'Amount / installment'),'5000');await wait();const total=w.document.querySelector('.paper .doc-summary').textContent;const count=w.document.querySelectorAll('.editor .item-card').length;
   [...w.document.querySelectorAll('.item-insert-action button')].at(-1).click();await wait();const cards=[...w.document.querySelectorAll('.editor .item-card')];assert.equal(cards.length,count+1);assert.equal(w.document.activeElement,cards.at(-1).querySelector('[data-item-description]'));assert.equal(cards.at(-1).querySelector('select').value,'AMOUNT');assert.equal(w.document.querySelector('.paper .doc-summary').textContent,total);
  }
  button(w,'Quotation').click();await wait();assert.equal(w.document.querySelectorAll('.editor .item-card').length,1);assert.equal(field(w,'Description').value,'Quotation retained');assert.equal(w.document.querySelector('.paper .doc-summary').textContent,quote);
 }finally{dom.window.close();}
});

test('Item insertion respects the existing 500-row limit and historical read-only protection',async()=>{
 const items=Array.from({length:500},(_,i)=>({id:'limit-'+i,mode:'TEXT',description:'Scope '+i,details:'',category:'',unit:'',qty:0,unitPrice:0,discount:0}));
 const {dom,w}=await ui({snapshot:JSON.stringify({lang:'en',documentType:'QUOTATION',items,historyVersion:true})});try{
  const controls=[...w.document.querySelectorAll('.item-insert-action button,.section-heading button')].filter(x=>/Add Item|Insert Item Below/.test(x.textContent));assert.ok(controls.length>=501);assert.ok(controls.every(x=>x.matches(':disabled')));controls.at(-1).click();await wait();assert.equal(w.document.querySelectorAll('.editor .item-card').length,500);
 }finally{dom.window.close();}
});

test('C UI: selecting master customer and service copies only on confirmation and preserves existing financial rows',async()=>{
 const directory={revision:1,customers:[{id:'customer',company:'Saved Corporate',branch:'Branch 1',address:'Address one\nAddress two',taxId:'0123456789012',contacts:[{id:'buyer',name:'Buyer',email:'buyer@example.invalid',phone:'000'}],active:true}],services:[{id:'service',name:'Approved scope',details:'Module one\nModule two',unit:'Day',unitPrice:120000,currency:'THB',priceMode:'EXCLUDE',mode:'QUANTITY',active:true},{id:'text',name:'Scope note',details:'Free text scope',unit:'',unitPrice:null,currency:'THB',priceMode:'EXCLUDE',mode:'TEXT',active:true}]};
 const {dom,w}=await ui({fetchOverride:url=>url==='/api/directory'?Response.json({directory}):undefined});try{
  await waitUntil(()=>field(w,'Saved customer')?.options.length===2);fill(w,field(w,'Company Name *'),'Existing client');fill(w,field(w,'Unit Price'),'10000');await wait();const before=w.document.querySelector('.paper .doc-summary').textContent;
  fill(w,field(w,'Saved customer'),'customer');await wait();fill(w,field(w,'Contact'),'buyer');w.confirm=()=>false;button(w,'Apply customer').click();await wait();assert.equal(field(w,'Company Name *').value,'Existing client');w.confirm=()=>true;button(w,'Apply customer').click();await wait();assert.equal(field(w,'Company Name *').value,'Saved Corporate');assert.equal(field(w,'Customer branch').value,'Branch 1');assert.match(w.document.querySelector('.paper .doc-meta').textContent,/Branch 1/);assert.equal(w.document.querySelector('.paper .doc-summary').textContent,before);
  fill(w,field(w,'Saved course / service'),'text');button(w,'Add saved service').click();await wait();assert.equal(w.document.querySelectorAll('.editor .item-card').length,2);assert.equal(w.document.activeElement.value,'Scope note');assert.equal(w.document.querySelector('.paper .doc-summary').textContent,before);
  fill(w,field(w,'Saved course / service'),'service');button(w,'Add saved service').click();await wait();assert.equal(w.document.querySelectorAll('.editor .item-card').length,3);assert.equal(w.document.activeElement.value,'Approved scope');directory.customers[0].company='Later master edit';assert.equal(field(w,'Company Name *').value,'Saved Corporate');
  fill(w,field(w,'Project code'),'OPT-2026-1');fill(w,field(w,'Client PO / reference'),'PO-555');await wait();for(const meta of w.document.querySelectorAll('.doc-meta')){assert.match(meta.textContent,/OPT-2026-1/);assert.match(meta.textContent,/PO-555/);}
 }finally{dom.window.close();}
});

test('C UI: duplicate creates an independent draft and keeps source payload, original tab, money precision and signatures safe',async()=>{
 const {b,dom,w}=await ui();try{
  const source=await(await b.send(input({documentType:'QUOTATION',documentNo:'QT-202610-981',lang:'en',documentStatus:'ISSUED',projectCode:'PROJECT-X',items:[{id:'source-line',mode:'QUANTITY',qty:3,unitPrice:120000,netUnitPrice:95000,discount:20.833333,discountPrecision:6,description:'Original course',unit:'Day'}]}))).json();const original=b.records.get(source.id).payload;
  w.document.querySelector('nav button[title="All Documents"]').click();const duplicate=()=>w.document.querySelector('.document-card button[aria-label="Duplicate as draft"]');await waitUntil(()=>duplicate()?.disabled===false);assert.ok(duplicate());assert.equal(duplicate().closest('details'),null);duplicate().click();await waitUntil(()=>w.document.querySelector('.status')?.textContent.includes('Copied as a new draft'));
  assert.equal(field(w,'Document Status').value,'DRAFT');assert.equal(w.document.querySelector('[aria-label="Numeric document suffix"]').value,'');assert.equal(field(w,'Project code').value,'PROJECT-X');assert.equal(field(w,'Discount (%)').value,'20.833333');assert.equal(field(w,'Unit Price after Discount').value,'95,000');assert.match(w.document.querySelector('.paper .doc-summary').textContent,/304,950\.00/);
  const draft=JSON.parse(w.sessionStorage.getItem('optima-quote-draft-v3:qa@example.com'));assert.equal(draft.id,undefined);assert.equal(draft.signatureKey,'');assert.notEqual(draft.items[0].id,'source-line');assert.equal(draft.relatedQuotationId,'');assert.equal(b.records.get(source.id).payload,original);
  fill(w,w.document.querySelector('[aria-label="Numeric document suffix"]'),'991');w.document.querySelector('[aria-label="Save Document"]').click();await wait(120);assert.equal(b.records.size,2);assert.equal(b.records.get(source.id).payload,original);
 }finally{dom.window.close();}
});

test('Saved Invoice and Receipt can be duplicated from the editor without saving or changing the source',async()=>{
 const {b,dom,w}=await ui();try{
  for(const [type,no] of [['INVOICE','IN-202610-985'],['RECEIPT','RE-202610-986']]){
   const response=await b.send(input({documentType:type,documentNo:no,lang:'en',documentStatus:'DRAFT',paymentMethod:'Bank transfer',paymentReference:'Original transaction'}));assert.equal(response.status,200);
   const source=await response.json(),original=b.records.get(source.id).payload,count=b.records.size;
   w.document.querySelector('nav button[title="All Documents"]').click();
   const card=()=>[...w.document.querySelectorAll('.document-card')].find(row=>row.querySelector('h3')?.textContent===no);
   await waitUntil(()=>card()?.querySelector('button'));
   card().querySelector('button').click();
   await waitUntil(()=>w.document.querySelector('.topbar .duplicate-action')?.disabled===false);
   fill(w,field(w,'Company Name *'),'Unsaved edit');await wait();
   w.document.querySelector('.topbar .duplicate-action').click();
   await waitUntil(()=>w.document.querySelector('.status')?.textContent.includes('Copied as a new draft')&&!w.document.querySelector('.topbar .duplicate-action')&&field(w,'Company Name *')?.value==='QA Client');
   await waitUntil(()=>JSON.parse(w.sessionStorage.getItem('optima-quote-draft-v3:qa@example.com'))?.id===undefined);
   const draft=JSON.parse(w.sessionStorage.getItem('optima-quote-draft-v3:qa@example.com'));
   assert.equal(draft.documentType,type);assert.equal(draft.clientCompany,'QA Client');assert.equal(draft.id,undefined);
   assert.equal(draft.paymentMethod,'');assert.equal(draft.paymentReference,'');assert.equal(draft.documentNo,'');
   assert.equal(draft.items[0].amount,48000);assert.equal(draft.documentStatus,'DRAFT');
   assert.equal(b.records.get(source.id).payload,original);assert.equal(b.records.size,count);
   w.document.querySelector('nav button[title="All Documents"]').click();await waitUntil(()=>card()?.querySelector('button'));card().querySelector('button').click();
   await waitUntil(()=>field(w,'Company Name *')?.value==='Unsaved edit');
  }
 }finally{dom.window.close();}
});

test('C UI: document filters send combined server-side criteria and clear without changing any draft',async()=>{
 const urls=[];const {dom,w}=await ui({fetchOverride:(url,opts,base)=>{if(url.startsWith('/api/documents?q='))urls.push(url);return base(url,opts);}});try{
  fill(w,field(w,'Description'),'Pending draft');w.document.querySelector('nav button[title="All Documents"]').click();await waitForButton(w,'Clear filters');fill(w,field(w,'Document type filter'),'QUOTATION');fill(w,field(w,'Status filter'),'ISSUED');fill(w,field(w,'Currency filter'),'THB');fill(w,field(w,'Creator / issuer filter'),'Arm');fill(w,field(w,'Issued from'),'2026-11-01');fill(w,field(w,'Issued through'),'2026-11-30');await waitUntil(()=>urls.some(url=>url.includes('owner=Arm')&&url.includes('to=2026-11-30')));assert.ok(urls.some(url=>url.includes('type=QUOTATION')&&url.includes('status=ISSUED')&&url.includes('currency=THB')));await waitUntil(()=>w.document.querySelector('.empty')?.textContent==='No documents match these filters.');assert.equal(w.document.querySelector('[aria-label="Document result range"]').textContent,'0');assert.equal(w.document.querySelector('.empty').textContent,'No documents match these filters.');button(w,'Clear filters').click();await waitUntil(()=>urls.at(-1)?.endsWith('offset=0'));w.document.querySelector('nav button[title="Create Document"]').click();await wait();assert.equal(field(w,'Description').value,'Pending draft');
 }finally{dom.window.close();}
});

test('Desktop workspace sections and compact items preserve edits, multiline text, exact totals and printed markup across view changes',async()=>{
 const{dom,w}=await ui();try{
  fill(w,field(w,'Company Name *'),'Desktop review client');fill(w,field(w,'Unit Price'),'120000');fill(w,field(w,'Quantity'),'2');fill(w,field(w,'Description'),'Consultative Selling');fill(w,field(w,'Details'),'Line one\nLine two');await wait();
  w.document.querySelector('.editor-navigation button:nth-child(2)').click();await wait();assert.equal(w.document.querySelector('.editor').dataset.stage,'items');
  const first=w.document.querySelector('.item-card'),toggle=first.querySelector('.item-expander');assert.equal(toggle.getAttribute('aria-expanded'),'true',first.outerHTML.slice(0,600));toggle.click();await wait();assert.equal(first.querySelector('.item-body').hidden,true);toggle.click();await wait();assert.equal(first.querySelector('.item-body').hidden,false);
  button(w,'Add Item').click();await wait();assert.equal(w.document.querySelectorAll('.item-card').length,2);assert.equal(w.document.querySelectorAll('.item-card')[0].querySelector('.item-body').hidden,true);assert.equal(w.document.querySelectorAll('.item-card')[1].querySelector('.item-body').hidden,false);
  const summary=w.document.querySelector('.paper .doc-summary').textContent;
  w.document.querySelector('.editor-navigation button:nth-child(3)').click();await wait();fill(w,field(w,'Payment Terms'),'50% at booking\n50% on completion');await wait();
  const paper=w.document.querySelector('.paper').innerHTML;button(w,'Full preview').click();await wait();assert.ok(w.document.querySelector('.workspace-preview'));button(w,'100%').click();await wait();assert.ok(w.document.querySelector('.preview-actual'));button(w,'Fit width').click();button(w,'Edit').click();await wait();w.document.querySelector('.editor-navigation button:nth-child(1)').click();await wait();
  assert.equal(field(w,'Company Name *').value,'Desktop review client');assert.equal(field(w,'Description').value,'Consultative Selling');assert.equal(field(w,'Details').value,'Line one\nLine two');assert.equal(field(w,'Payment Terms').value,'50% at booking\n50% on completion');assert.equal(w.document.querySelector('.paper').innerHTML,paper);assert.equal(w.document.querySelector('.paper .doc-summary').textContent,summary);
 }finally{dom.window.close();}
});

test('Settings category navigation retains unsaved profile and document defaults without submitting data',async()=>{
 let writes=0;const{dom,w}=await ui({fetchOverride:(url,opts,base)=>{if(opts.method==='POST'){writes++;}return base(url,opts);}});try{
  w.document.querySelector('nav button[title="Settings"]').click();await wait();fill(w,field(w,'Profile name'),'Pending profile');await wait();
  const nav=w.document.querySelector('.settings-links');[...nav.querySelectorAll('button')].find(x=>x.textContent.startsWith('Document defaults')).click();await wait();fill(w,field(w,'Default quotation payment terms'),'Pending terms\nSecond line');await wait();[...nav.querySelectorAll('button')].find(x=>x.textContent.startsWith('Issuer profile')).click();await wait();assert.equal(field(w,'Profile name').value,'Pending profile');assert.equal(field(w,'Default quotation payment terms').value,'Pending terms\nSecond line');assert.equal(writes,0);assert.ok(nav.querySelector('.unsaved-dot'));
 }finally{dom.window.close();}
});

test('Save reveals an invalid field inside another section and a collapsed issuer group without losing input',async()=>{
 const{dom,w}=await ui();try{
  fill(w,w.document.querySelector('input[aria-label="Numeric document suffix"]'),'990');fill(w,field(w,'Company Name *'),'Validation client');fill(w,field(w,'Email'),'invalid-address');await wait();
  w.document.querySelector('.editor-navigation button:nth-child(2)').click();await wait();w.document.querySelector('button[aria-label="Save Document"]').click();await wait(80);
  assert.equal(w.document.querySelector('.editor').dataset.stage,'details');assert.equal(w.document.activeElement,field(w,'Email'));assert.equal(field(w,'Email').value,'invalid-address');assert.equal(field(w,'Company Name *').value,'Validation client');
 }finally{dom.window.close();}
});

test('Saving a new document keeps the current editing section and item expanded',async()=>{
 const{dom,w}=await ui();try{
  fill(w,w.document.querySelector('input[aria-label="Numeric document suffix"]'),'991');fill(w,field(w,'Company Name *'),'Continuity client');fill(w,field(w,'Unit Price'),'10000');w.document.querySelector('.editor-navigation button:nth-child(2)').click();await wait();w.document.querySelector('button[aria-label="Save Document"]').click();await wait(150);
  assert.equal(w.document.querySelector('.editor').dataset.stage,'items');assert.equal(w.document.querySelector('.item-expander').getAttribute('aria-expanded'),'true');assert.ok(w.document.querySelector('.revision-tools'));assert.equal(field(w,'Unit Price').value,'10,000');
 }finally{dom.window.close();}
});

test('One-page print measurement uses the visible 100-percent preview scale rather than stale fit-width inline zoom',async()=>{
 const{dom,w}=await ui();try{
  for(const image of w.document.querySelectorAll('.paper img,.paginated-paper img')){Object.defineProperty(image,'complete',{value:true});Object.defineProperty(image,'naturalWidth',{value:100});}const paper=w.document.querySelector('.paper');paper.style.zoom='0.5';const computed=w.getComputedStyle.bind(w);w.getComputedStyle=el=>el===paper?{zoom:'1'}:computed(el);let scale=0;w.print=()=>{scale=Number(w.document.documentElement.style.getPropertyValue('--pdf-fit-scale'));w.dispatchEvent(new w.Event('afterprint'));};
  w.document.querySelector('button[aria-label="Print / PDF"]').click();await wait();w.document.querySelector('.pdf-option-grid button').click();await wait(100);assert.ok(scale>0.9&&scale<1,`Expected unscaled 1200px height, got ${scale}`);
 }finally{dom.window.close();}
});

test('Partial Pricing import keeps its warning and source across refresh, supports older sessions, and starts clean without a calculator session',async()=>{
 const first=await ui();const refreshed=[];try{
  const response=await first.b.send(input({documentType:'QUOTATION',documentNo:'QT-202610-992',lang:'en',items:[{id:'core',mode:'QUANTITY',category:'Training',description:'Consultative Selling',qty:1,unitPrice:120000,discount:0},{id:'custom',mode:'QUANTITY',category:'Custom',description:'Project coaching',qty:1,unitPrice:30000,discount:0}]}));const saved=await response.json();
  first.w.document.querySelector('nav button[title="All Documents"]').click();await waitForButton(first.w,'Open Document');button(first.w,'Open Document').click();await wait(100);
  const pricing=JSON.parse(first.w.sessionStorage.getItem('optima-quote-draft-v3:qa@example.com:pricing')),snapshot=first.w.sessionStorage.getItem('optima-quote-draft-v3:qa@example.com');assert.equal(pricing.unmappedItems,1);assert.equal(pricing.sourceQuotationId,saved.id);
  for(const legacy of [false,true]){const value={...pricing};if(legacy){delete value.unmappedItems;delete value.sourceQuotationId;}const next=await ui({snapshot,pricingSnapshot:JSON.stringify(value),backend:first.b});refreshed.push(next);const restored=JSON.parse(next.w.sessionStorage.getItem('optima-quote-draft-v3:qa@example.com:pricing'));assert.equal(restored.unmappedItems,1);assert.equal(restored.sourceQuotationId,saved.id);next.w.document.querySelector('nav button[title="Pricing Calculator"]').click();await wait();assert.match(next.w.document.querySelector('.pricing-partial-summary').textContent,/excludes 1 quotation items/);}
  const clean=await ui({snapshot,backend:first.b});refreshed.push(clean);const blank=JSON.parse(clean.w.sessionStorage.getItem('optima-quote-draft-v3:qa@example.com:pricing'));assert.equal(blank.unmappedItems,0);assert.equal(blank.values.deliveryRate,null);
 }finally{first.dom.window.close();for(const next of refreshed)next.dom.window.close();}
});


test('Rich text UI formats selected text, saves and reopens through actual API without changing totals or source documents',async()=>{
 const {b,dom,w}=await ui();try{
  fill(w,w.document.querySelector('input[aria-label="Numeric document suffix"]'),'991');fill(w,field(w,'Company Name *'),'Formatted QA');fill(w,field(w,'Unit Price'),'12000000');
  fill(w,field(w,'Details'),'First line\nรายละเอียดสอง');await wait();const total=w.document.querySelector('.paper .doc-summary').textContent;
  const area=field(w,'Details');area.focus();area.setSelectionRange(0,area.value.length);
  const box=area.closest('.rich-editor');const format=[...box.querySelectorAll('button')].find(x=>x.textContent.includes('Format text'));format.dispatchEvent(new w.MouseEvent('mousedown',{bubbles:true,cancelable:true}));format.click();
  await waitUntil(()=>box.querySelector('[contenteditable="true"]'));await wait(80);box.querySelector('button[aria-label="Bold"]').click();await wait();
  assert.equal(box.querySelector('button[aria-label="Bold"]').getAttribute('aria-pressed'),'true');assert.ok(w.document.querySelector('.paper .doc-item-details strong'));assert.equal(w.document.querySelector('.paper .doc-summary').textContent,total);
  w.document.querySelector('button[aria-label="Save Document"]').click();await wait(160);const saved=[...b.records.values()][0];assert.ok(saved,w.document.querySelector('.status')?.textContent);const payload=JSON.parse(saved.payload);assert.ok(payload.items[0].richText.details);assert.equal(payload.items[0].details,'First line\nรายละเอียดสอง');assert.equal(saved.totalMinor,1284000000);
  button(w,'Invoice').click();await wait();assert.ok(w.document.querySelector('.paper .doc-item-details strong'));assert.equal(field(w,'Amount / installment').value,'0');button(w,'Quotation').click();await wait();assert.equal(w.document.querySelector('.paper .doc-summary').textContent,total);assert.equal(JSON.stringify(JSON.parse(b.records.get(saved.id).payload)),JSON.stringify(payload));
  w.document.querySelector('nav button[title="All Documents"]').click();await waitForButton(w,'Open Document');button(w,'Open Document').click();await wait(100);assert.ok(w.document.querySelector('.paper .doc-item-details strong'));assert.equal(w.document.querySelector('.paper .doc-summary').textContent,total);
 }finally{dom.window.close();}
});

test('Quotation Offered/Included align in Amount, exclude all retained prices, survive save/reopen, and restore the exact billable line',async()=>{
 const {b,dom,w}=await ui();try{
  fill(w,w.document.querySelector('input[aria-label="Numeric document suffix"]'),'992');fill(w,field(w,'Company Name *'),'Complimentary QA');fill(w,field(w,'Description'),'Training');fill(w,field(w,'Unit Price'),'12000000');fill(w,field(w,'Quantity'),'2');fill(w,field(w,'Unit Price after Discount'),'9500000');await wait();
  const summary=w.document.querySelector('.paper .doc-summary').textContent,rate=field(w,'Discount (%)').value;
  fill(w,field(w,'Amount display'),'OFFERED');await wait();assert.equal(field(w,'Unit Price'),undefined);assert.equal(field(w,'Quantity'),undefined);assert.match(w.document.querySelector('.quotation-no-charge-note').textContent,/Excluded from totals/);
  for(const table of w.document.querySelectorAll('.paper .quotation-items,.paginated-paper .quotation-items')){const cells=table.tBodies[0].rows[0].cells;assert.deepEqual([...cells].slice(1).map(c=>c.textContent),['','','','Offered']);assert.equal(cells[4].className,'complimentary-amount');}
  assert.match(w.document.querySelector('.paper .doc-summary').textContent,/Grand Total0.00 THB/);
  fill(w,field(w,'Amount display'),'INCLUDED');await wait();const toggle=w.document.querySelector('[aria-label="Show discount column in item table"]');toggle.click();await wait();
  fill(w,field(w,'Amount shown in item table'),'GROSS');await wait();assert.equal(w.document.querySelector('.paper .quotation-complimentary-row').cells.length,4);assert.equal(w.document.querySelector('.paper .quotation-complimentary-row').lastElementChild.textContent,'Included');assert.match(w.document.querySelector('.paper .doc-summary').textContent,/Grand Total0.00 THB/);
  w.document.querySelector('button[aria-label="Save Document"]').click();await wait(160);const saved=[...b.records.values()][0];assert.ok(saved,w.document.querySelector('.status').textContent);const payload=JSON.parse(saved.payload);assert.equal(saved.totalMinor,0);assert.equal(payload.items[0].amountDisplay,'INCLUDED');assert.equal(payload.items[0].unitPrice,12000000);assert.equal(payload.items[0].netUnitPrice,9500000);assert.equal(payload.items[0].qty,2);
  w.document.querySelector('nav button[title="All Documents"]').click();await waitForButton(w,'Open Document');button(w,'Open Document').click();await wait(100);assert.equal(field(w,'Amount display').value,'INCLUDED');assert.equal(w.document.querySelector('.paper .quotation-complimentary-row').lastElementChild.textContent,'Included');
  fill(w,field(w,'Amount display'),'NUMBER');await wait();assert.equal(field(w,'Unit Price').value,'12,000,000');assert.equal(field(w,'Unit Price after Discount').value,'9,500,000');assert.equal(field(w,'Discount (%)').value,rate);w.document.querySelector('[aria-label="Show discount column in item table"]').click();await wait();assert.equal(w.document.querySelector('.paper .doc-summary').textContent,summary);
  button(w,'Invoice').click();await wait();assert.equal(field(w,'Amount display'),undefined);assert.equal(field(w,'Amount / installment').value,'0');button(w,'Quotation').click();await wait();assert.equal(field(w,'Amount display').value,'NUMBER');assert.equal(w.document.querySelector('.paper .doc-summary').textContent,summary);assert.equal(b.records.get(saved.id).payload,saved.payload);
 }finally{dom.window.close();}
});
test('Quotation API recalculates complimentary totals and prevents forged no-charge labels in Invoice/Receipt',async()=>{
 const b=backend();for(const amountDisplay of ['OFFERED','INCLUDED']){
  const r=await b.send(input({documentType:'QUOTATION',documentNo:'QT-202610-'+(amountDisplay==='OFFERED'?'993':'994'),items:[{id:'free',mode:'QUANTITY',qty:5,unitPrice:80000,discount:10,amountDisplay}]}));assert.equal(r.status,200,await r.clone().text());const data=await r.json();assert.equal(b.records.get(data.id).totalMinor,0);assert.equal(data.payload.items[0].unitPrice,80000);assert.equal(data.payload.items[0].amountDisplay,amountDisplay);
 }
 for(const documentType of ['INVOICE','RECEIPT'])assert.equal((await b.send(input({documentType,documentNo:documentType==='INVOICE'?'IN-202610-995':'RE-202610-995',items:[{id:'bad',mode:'AMOUNT',amount:1000,amountDisplay:'INCLUDED'}]}))).status,400);
});

test('Quotation stacked discount prices render full above net in unit and amount, keep summaries, save/reopen and retain separate document workflows',async()=>{
 const {b,dom,w}=await ui();try{
  fill(w,w.document.querySelector('input[aria-label="Numeric document suffix"]'),'996');fill(w,field(w,'Company Name *'),'Stacked prices QA');fill(w,field(w,'Description'),'Consultative Selling Skills');fill(w,field(w,'Unit Price'),'120000');fill(w,field(w,'Quantity'),'2');fill(w,field(w,'Discount (%)'),'20');await wait();
  const summary=w.document.querySelector('.paper .doc-summary').textContent;
  // The old hidden-gross option must not override the explicitly chosen stacked style.
  w.document.querySelector('[aria-label="Show discount column in item table"]').click();await wait();fill(w,field(w,'Amount shown in item table'),'GROSS');await wait();fill(w,field(w,'Discount presentation'),'PRICES');await wait();
  for(const table of w.document.querySelectorAll('.paper .quotation-items,.paginated-paper .quotation-items')){
   assert.equal(table.tHead.rows[0].cells.length,4);const cells=table.tBodies[0].rows[0].cells;
   assert.deepEqual([...cells[2].querySelectorAll('.doc-price-stack > *')].map(e=>[e.tagName,e.textContent]),[['DEL','120,000.00'],['SPAN','96,000.00']]);
   assert.deepEqual([...cells[3].querySelectorAll('.doc-price-stack > *')].map(e=>[e.tagName,e.textContent]),[['DEL','240,000.00'],['SPAN','192,000.00']]);
  }
  assert.equal(w.document.querySelector('.paper .doc-summary').textContent,summary);
  w.document.querySelector('.desktop-topbar-lang button:first-child').click();await wait();assert.equal(field(w,'รูปแบบส่วนลด').value,'PRICES');assert.equal(w.document.querySelectorAll('.paper .doc-price-before').length,2);w.document.querySelector('.desktop-topbar-lang button:last-child').click();await wait();
  w.document.querySelector('button[aria-label="Save Document"]').click();await wait(150);const saved=[...b.records.values()][0];assert.ok(saved,w.document.querySelector('.status').textContent);const payload=JSON.parse(saved.payload);assert.equal(payload.discountPresentation,'PRICES');assert.equal(payload.items[0].discount,20);assert.equal(saved.totalMinor,20544000);
  w.document.querySelector('nav button[title="All Documents"]').click();await waitForButton(w,'Open Document');button(w,'Open Document').click();await wait(100);assert.equal(field(w,'Discount presentation').value,'PRICES');assert.equal(w.document.querySelector('.paper .doc-summary').textContent,summary);
  fill(w,field(w,'Discount presentation'),'PERCENT');await wait();assert.equal(w.document.querySelector('.paper .quotation-items thead tr').cells.length,5);assert.equal(w.document.querySelector('.paper .quotation-items tbody tr').cells[3].textContent,'20.00%');assert.equal(w.document.querySelectorAll('.paper del').length,0);assert.equal(w.document.querySelector('.paper .doc-summary').textContent,summary);
  fill(w,field(w,'Discount (%)'),'0');await wait();fill(w,field(w,'Discount presentation'),'PRICES');await wait();assert.equal(w.document.querySelectorAll('.paper .doc-price-before').length,0);assert.equal(w.document.querySelectorAll('.paper .doc-price-net').length,2);
  fill(w,field(w,'Amount display'),'INCLUDED');await wait();const cells=w.document.querySelector('.paper .quotation-complimentary-row').cells;assert.deepEqual([...cells].slice(1).map(e=>e.textContent),['','','Included']);assert.equal(w.document.querySelectorAll('.paper .doc-price-stack').length,0);
  button(w,'Invoice').click();await wait();assert.equal(field(w,'Discount presentation').value,'PERCENT');assert.equal(w.document.querySelectorAll('.paper .doc-price-stack').length,0);button(w,'Quotation').click();await wait();assert.equal(field(w,'Discount presentation').value,'PRICES');assert.equal(field(w,'Amount display').value,'INCLUDED');assert.equal(b.records.get(saved.id).payload,saved.payload);
 }finally{dom.window.close();}
});
test('All document APIs persist optional price presentation and reject invalid presentation',async()=>{
 const b=backend();const r=await b.send(input({documentType:'QUOTATION',documentNo:'QT-202610-997',discountPresentation:'PRICES',items:[{id:'price',qty:2,unitPrice:120000,discount:20}]}));assert.equal(r.status,200,await r.clone().text());const saved=await r.json();assert.equal(saved.payload.discountPresentation,'PRICES');assert.equal(b.records.get(saved.id).totalMinor,20544000);
 for(const discountPresentation of ['INVALID',['PRICES'],false])assert.equal((await b.send(input({documentType:'QUOTATION',documentNo:'QT-202610-998',discountPresentation}))).status,400);
 assert.equal((await b.send(input({discountPresentation:'PRICES'}))).status,200);
});

test('Invoice and Receipt share full-width text rows and optional program titles without changing Quotation or totals',async()=>{
 const {dom,w}=await ui();try{
  fill(w,field(w,'Issue Date *'),'2025-12-01');fill(w,field(w,'Course / Program Title'),'Shared program');await wait();
  button(w,'Invoice').click();await wait();assert.notEqual(field(w,'Issue Date *').value,'2025-12-01');assert.equal(field(w,'Payment Due Date').value,'');assert.equal(field(w,'Document Status').value,'DRAFT');assert.equal([...field(w,'Document Status').options].some(o=>o.value==='PAID'),false);
  assert.equal(w.document.querySelector('.paper .doc-program-heading').textContent,'Shared program');
  fill(w,field(w,'Item type'),'QUANTITY');await wait();fill(w,field(w,'Quantity'),'2');fill(w,field(w,'Unit Price'),'12000000');await wait();fill(w,field(w,'Unit Price after Discount'),'9500000');await wait();assert.equal(field(w,'Discount (%) (optional)').value,'20.833333');
  const before=w.document.querySelector('.paper .doc-summary').textContent;fill(w,field(w,'Discount presentation'),'PRICES');await wait();const table=w.document.querySelector('.paper .payment-items');assert.equal(table.querySelector('th').textContent,'Item');assert.equal(table.querySelectorAll('del').length,2);assert.match(table.textContent,/24,000,000.00/);assert.match(table.textContent,/19,000,000.00/);assert.equal(w.document.querySelector('.paper .doc-summary').textContent,before);
  fill(w,field(w,'Item type'),'TEXT');await wait();assert.equal(w.document.querySelector('.paper .payment-items tbody tr').children.length,1);assert.equal(w.document.querySelector('.paper .payment-items tbody td').colSpan,2);
  button(w,'Receipt').click();await wait();assert.equal(field(w,'Document Status').value,'DRAFT');assert.equal(field(w,'Amount / installment'),undefined);assert.equal(field(w,'Payment Date').value,field(w,'Issue Date *').value);button(w,'Quotation').click();await wait();assert.equal(field(w,'Issue Date *').value,'2025-12-01');
 }finally{dom.window.close();}
});
test('Receipt source selection shows reconciled balance and explicitly copies contacts without copying money',async()=>{
 const b=backend();const saved=await(await b.send(input({documentNo:'IN-202610-889',documentStatus:'ISSUED',lang:'en',clientCompany:'Source customer',issuerName:'Source issuer',items:[{id:'a',mode:'AMOUNT',description:'Invoice',amount:10000}]}))).json();const original=b.records.get(saved.id).payload;
 const {dom,w}=await ui({backend:b});try{button(w,'Receipt').click();await wait(350);fill(w,field(w,'Description (Free Text)'),'Actual payment');fill(w,field(w,'Amount / installment'),'2000');fill(w,field(w,'Related Invoice No.'),'IN-202610-889');await wait(120);assert.match(w.document.querySelector('[aria-label="Source invoice balance"]').textContent,/10,700.00/);assert.equal(field(w,'Company Name *').value,'');button(w,'Use invoice customer / issuer details').click();await wait();assert.equal(field(w,'Company Name *').value,'Source customer');assert.equal(field(w,'Full Name').value,'Source issuer');assert.equal(field(w,'Amount / installment').value,'2,000');assert.equal(field(w,'Description (Free Text)').value,'Actual payment');assert.equal(b.records.get(saved.id).payload,original);
 }finally{dom.window.close();}
});

test('Source search loads one bounded page, paginates explicitly and ignores stale search responses',async()=>{
 let resolveOld;const requests=[];
 const {dom,w}=await ui({fetchOverride:(url,opts,base)=>{
  if(!String(url).startsWith('/api/documents?type=QUOTATION'))return base(url,opts);
  const params=new URL(url,'https://qa.test').searchParams;requests.push(params.toString());
  if(params.get('q')==='old')return new Promise(resolve=>{resolveOld=()=>resolve(Response.json({documents:[{id:'old',documentNo:'QT-202611-999',documentType:'QUOTATION',clientCompany:'Old response',status:'ISSUED'}]}));});
  const offset=Number(params.get('offset')||0);return Promise.resolve(Response.json({documents:Array.from({length:params.get('q')==='new'?1:offset?1:100},(_,i)=>({id:`q${offset+i}`,documentNo:`QT-202611-${offset+i}`,documentType:'QUOTATION',clientCompany:params.get('q')==='new'?'New response':'Customer',status:'ISSUED'}))}));
 }});try{
  button(w,'Invoice').click();await wait(400);assert.equal(requests.length,1);const picker=w.document.querySelector('.source-picker');[...picker.querySelectorAll('button')].find(b=>b.textContent==='Next').click();await wait(400);assert.equal(requests.length,2);assert.equal(picker.querySelectorAll('select option').length,2);
  const search=picker.querySelector('input[type="search"]');fill(w,search,'old');await wait(400);assert.ok(resolveOld);fill(w,search,'new');await wait(400);assert.match(picker.querySelector('select').textContent,/New response/);resolveOld();await wait(80);assert.doesNotMatch(picker.querySelector('select').textContent,/Old response/);
 }finally{dom.window.close();}
});

test('Receipt API defaults to Draft and preserves historical Paid records with missing payment metadata on unrelated edits',async()=>{
 const b=backend();const body=input({documentType:'RECEIPT',documentNo:'RE-202610-890'});const saved=await(await b.send(body)).json();const record=b.records.get(saved.id);assert.equal(record.status,'DRAFT');const old=JSON.parse(record.payload);delete old.workflowVersion;delete old.paymentDate;old.validUntil='';old.documentStatus='PAID';record.status='PAID';record.payload=JSON.stringify(old);
 const changed=await b.send({...body,id:saved.id,revision:1,documentStatus:'PAID',payload:{...old,notes:'Legacy note'}});assert.equal(changed.status,200,await changed.clone().text());assert.equal(b.records.get(saved.id).status,'PAID');assert.equal(b.records.get(saved.id).totalMinor,record.totalMinor);
});

test('Spacing control updates preview and print templates for Quotation, Invoice and Receipt and survives save/reopen without changing money',async()=>{
 for(const [documentType,prefix] of [['QUOTATION','QT'],['INVOICE','IN'],['RECEIPT','RE']]){
  const b=backend();const details='Day 1 — Team Performance\nBuild your team diagnosis\nDay 2 — การพัฒนาทีม\nSupport progress in the field';
  const body=input({documentType,documentNo:`${prefix}-202610-899`,lang:'en',programTitle:'Sales Team Management',showProgramTitle:true,items:[{id:'spacing',mode:'AMOUNT',amount:120000,description:'Training program',details}]});
  const saved=await(await b.send(body)).json();const record=b.records.get(saved.id);const snapshot={...JSON.parse(record.payload),id:saved.id,revision:1,manualDocumentNumbering:true};
  const {dom,w}=await ui({backend:b,snapshot:JSON.stringify(snapshot)});try{
   const total=w.document.querySelector('.paper .doc-summary').textContent;const area=field(w,documentType==='QUOTATION'?'Details':'Details (Free Text)');area.focus();area.setSelectionRange(0,area.value.length);const box=area.closest('.rich-editor');const activate=[...box.querySelectorAll('button')].find(x=>x.textContent.includes('Format text'));activate.dispatchEvent(new w.MouseEvent('mousedown',{bubbles:true,cancelable:true}));activate.click();await waitUntil(()=>box.querySelector('[contenteditable="true"]'));await wait(60);
   for(const [spacing,height,gap] of [['compact','1.4','0px'],['normal','1.5','0.2em'],['relaxed','1.75','0.5em']]){
    fill(w,box.querySelector('select[aria-label="Line and paragraph spacing"]'),spacing);await wait();
    for(const paragraph of w.document.querySelectorAll('.paper .doc-item-details p,.paginated-paper .doc-item-details p')){assert.equal(paragraph.style.lineHeight,height,documentType+' '+spacing);assert.equal(paragraph.style.marginBottom,gap);}
    assert.equal(box.querySelectorAll('[contenteditable="true"] p').length,4);assert.equal(box.querySelector('[contenteditable="true"] p').style.lineHeight,height);assert.equal(w.document.querySelector('.paper .doc-summary').textContent,total);
   }
   w.document.querySelector('button[aria-label="Save Document"]').click();await wait(120);assert.match(w.document.querySelector('.status').textContent,/successfully/);const stored=JSON.parse(b.records.get(saved.id).payload);assert.equal(stored.items[0].details,details);assert.equal(stored.items[0].richText.details.content[0].attrs.spacing,'relaxed');assert.equal(b.records.get(saved.id).totalMinor,record.totalMinor);
   w.document.querySelector('nav button[title="All Documents"]').click();await waitForButton(w,'Open Document');button(w,'Open Document').click();await wait(120);assert.equal(w.document.querySelector('.paper .doc-item-details p').style.lineHeight,'1.75');assert.equal(w.document.querySelector('.paper .doc-summary').textContent,total);
  }finally{dom.window.close();}
 }
});

test('Document metadata keeps date and issuer rows content-sized across all document types with long customers and wrapped issuer email',async()=>{
 const {readFileSync}=await import('node:fs');const css=readFileSync('app/globals.css','utf8');const rules=[...css.matchAll(/\.doc-meta[^{}]*\{[^{}]*\}/g)].map(m=>m[0]).join('\n');
 for(const [documentType,prefix] of [['QUOTATION','QT'],['INVOICE','IN'],['RECEIPT','RE']]){
  const address=Array.from({length:25},(_,i)=>`Address line ${i+1}`).join('\n');const issuerEmail='training.operations.'+'long-name.'.repeat(12)+'@example.invalid';
  const {dom,w}=await ui({snapshot:JSON.stringify({...input({documentType,documentNo:`${prefix}-202610-987`,lang:'en',clientAddress:address,issuerName:'QA Issuer',issuerPosition:'Training Manager',issuerPhone:'000',issuerEmail}).payload,manualDocumentNumbering:true})});
  try{const style=w.document.createElement('style');style.textContent=rules;w.document.head.appendChild(style);
   for(const metadata of w.document.querySelectorAll('.paper .doc-meta,.paginated-paper .doc-meta')){
    const dl=metadata.querySelector('dl'),layout=w.getComputedStyle(dl);assert.equal(layout.alignContent,'start');assert.equal(layout.alignItems,'start');assert.equal(layout.gridAutoRows,'max-content');assert.equal(layout.minWidth,'0');assert.equal(layout.lineHeight,'1.45');assert.equal(layout.gap,'6px 8px');
    const email=dl.querySelector('.doc-email');assert.equal(email.textContent,issuerEmail);assert.equal(w.getComputedStyle(email).overflowWrap,'anywhere');assert.equal(w.getComputedStyle(email).whiteSpace,'normal');assert.match(metadata.querySelector('p').textContent,/Address line 25/);
   }
   fill(w,field(w,'Full Name'),'');fill(w,field(w,'Email'),'');await wait();assert.equal(w.document.querySelector('.paper .doc-meta .doc-email'),null);assert.equal(w.getComputedStyle(w.document.querySelector('.paper .doc-meta dl')).gridAutoRows,'max-content');
   button(w,'TH').click();await wait();assert.match(w.document.querySelector('.paper .doc-meta').textContent,/ผู้ออกเอกสาร/);assert.equal(w.getComputedStyle(w.document.querySelector('.paper .doc-meta dl')).alignContent,'start');
  }finally{dom.window.close();}
 }
});
