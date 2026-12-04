import {defaultCompanySettings,defaultDocumentSettings} from '../lib/settings.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { activateDraft, createDraftRegistry, findFamilyDraft, rememberDraft } from '../lib/workspace-drafts.ts';

test('draft identities remain unique when HTTP preview has no randomUUID',()=>{
  const descriptor=Object.getOwnPropertyDescriptor(crypto,'randomUUID');
  Object.defineProperty(crypto,'randomUUID',{value:undefined,configurable:true});
  try {
    const initial={documentType:'QUOTATION',documentNo:'',relatedQuotationId:'',relatedInvoiceNo:''};
    const keys=Array.from({length:100},()=>createDraftRegistry(initial).activeKey);
    assert.equal(new Set(keys).size,100);
    for(const key of keys)assert.match(key,/^QUOTATION:draft:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  } finally {
    if(descriptor)Object.defineProperty(crypto,'randomUUID',descriptor);else delete crypto.randomUUID;
  }
});

const pause = (ms = 45) => new Promise(resolve => setTimeout(resolve, ms));
const bundle = await build({stdin:{contents:'import {createRoot} from "react-dom/client"; import Workspace from "./app/workspace"; window.mount=()=>createRoot(document.getElementById("root")).render(<Workspace user={window.user} role="ADMIN" signOutPath="/logout"/>);',resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
const doc = (id, type = 'QUOTATION', patch = {}) => ({id,revision:1,lang:'en',documentType:type,documentStatus:type==='RECEIPT'?'PAID':'DRAFT',documentNo:(type==='QUOTATION'?'QT':type==='INVOICE'?'IN':'RE')+'-202610-'+id,issueDate:'2026-10-12',validUntil:'2026-11-12',clientCompany:'Client '+id,currency:'THB',vatRate:7,withholdingTaxRate:type==='INVOICE'?3:0,priceMode:'EXCLUDE',paymentTerms:type==='QUOTATION'?'Original terms':'',relatedQuotationId:'',relatedInvoiceNo:'',items:[{id:'item-'+id,mode:type==='QUOTATION'?'QUANTITY':'AMOUNT',qty:1,unitPrice:1000,amount:500,discount:0,description:'Scope '+id,details:'Line one\nLine two',unit:'Day',category:'Training'}],...patch});
const findButton = (w, text) => [...w.document.querySelectorAll('button')].find(button=>button.textContent.trim()===text || button.getAttribute('aria-label')===text);
const field = (w, label) => [...w.document.querySelectorAll('.field')].find(el=>el.querySelector('span')?.textContent===label)?.querySelector('input,textarea,select');
function fill(w, element, value) { assert.ok(element); const prototype = element.tagName==='TEXTAREA'?w.HTMLTextAreaElement.prototype:w.HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(prototype,'value').set.call(element,value);element.dispatchEvent(new w.Event('input',{bubbles:true})); }
async function ui({snapshot, legacy, local = {}, email = 'qa@example.com', records = [], fetchOverride} = {}) {
  const dom = new JSDOM('<div id="root"></div>',{url:'https://qa.test',runScripts:'dangerously',pretendToBeVisual:true}); const w=dom.window;
  w.user={email,displayName:'QA'};w.confirm=()=>true;w.ResizeObserver=class{observe(){}disconnect(){}};
  Object.defineProperty(w.HTMLElement.prototype,'clientWidth',{get:()=>900});
  if(snapshot)w.sessionStorage.setItem('optima-quote-draft-v3:'+email,snapshot);
  if(legacy)w.localStorage.setItem('optima-quote-draft-v2',legacy);
  for(const [key,value] of Object.entries(local))w.localStorage.setItem(key,value);
  const database=new Map(records.map(record=>[record.id,record]));
  const baseFetch=async(url,options={})=>{if(url==='/api/profile')return Response.json({profile:null});if(url==='/api/settings')return Response.json({defaults:defaultDocumentSettings,company:defaultCompanySettings,hasDefaults:false});
    if(options.method==='POST') { const body=JSON.parse(options.body); const id=body.id??'new'; const state={...body.payload,id,revision:(database.get(id)?.revision??0)+1};database.set(id,state);return Response.json({id,revision:state.revision,documentNo:state.documentNo,documentStatus:state.documentStatus,relatedQuotationNo:state.relatedQuotationNo??''}); }
    if(String(url).endsWith('/revisions'))return Response.json({revisions:[]});
    if(String(url).startsWith('/api/documents/')) {const state=database.get(String(url).split('/').at(-1));return state?Response.json({document:{id:state.id,payload:state,revision:state.revision,cancelled:false}}):Response.json({error:'Missing'},{status:404});}
    return Response.json({documents:[...database.values()].map(state=>({...state,totalMinor:107000,status:state.documentStatus}))});
  };
  w.fetch=(url,options)=>fetchOverride?.(url,options,baseFetch)??baseFetch(url,options);
  w.document.addEventListener('click',event=>{if(event.target.closest('a[href="/logout"]'))event.preventDefault();});
  w.eval(bundle.outputFiles[0].text);w.mount();await pause(100);
  w.document.querySelector('nav button[title="Create Document"],nav button[title="สร้างเอกสาร"]').click();await pause();
  if(w.document.querySelector('.desktop-topbar-lang button:last-child')?.textContent==='EN')w.document.querySelector('.desktop-topbar-lang button:last-child').click();await pause();
  return {dom,w,database,backup:()=>w.sessionStorage.getItem('optima-quote-draft-v3:'+email),local:()=>Object.fromEntries(Array.from({length:w.localStorage.length},(_,i)=>{const key=w.localStorage.key(i);return [key,w.localStorage.getItem(key)];}))};
}
async function open(w,id) {
  w.document.querySelector('nav button[title="All Documents"]').click();
  let button;
  for(let attempt=0;attempt<100;attempt++) {
    const row=[...w.document.querySelectorAll('.document-card')].find(row=>row.querySelector('h3')?.textContent.endsWith('-'+id));
    button=row?.querySelector('button');
    if(button)break;
    await pause(25);
  }
  assert.ok(button);button.click();await pause(100);
}

test('Phase A: unowned legacy draft survives mount, New and sign-out without cross-account import',async()=>{
  const legacy=JSON.stringify(doc('old', 'QUOTATION',{clientCompany:'Legacy confidential'}));const {dom,w}=await ui({legacy});try{assert.notEqual(field(w,'Company Name *').value,'Legacy confidential');findButton(w,'New Document').click();await pause();w.document.querySelector('a[href="/logout"]').click();assert.equal(w.localStorage.getItem('optima-quote-draft-v2'),legacy);}finally{dom.window.close();}
});
test('Phase A: restored edits of an existing document require confirmation for New and sign-out',async()=>{
  const {dom,w}=await ui({snapshot:JSON.stringify({...doc('101'),clientCompany:'Unsaved edit',manualDocumentNumbering:true})});try{let prompts=0;w.confirm=()=>{prompts++;return false;};findButton(w,'New Document').click();await pause();assert.equal(field(w,'Company Name *').value,'Unsaved edit');w.document.querySelector('a[href="/logout"]').click();assert.equal(prompts,2);assert.equal(field(w,'Company Name *').value,'Unsaved edit');}finally{dom.window.close();}
});
test('Phase A: a clean saved baseline remains clean after refresh; a subsequent edit is dirty',async()=>{
  const first=await ui({snapshot:JSON.stringify({...doc('102'),manualDocumentNumbering:true})});let second;try{first.w.document.querySelector('button[aria-label="Save Document"]').click();await pause(100);second=await ui({snapshot:first.backup()});let prompts=0;second.w.confirm=()=>{prompts++;return false;};fill(second.w,field(second.w,'Company Name *'),'Edited after refresh');await pause();findButton(second.w,'New Document').click();await pause();assert.equal(prompts,1);assert.equal(field(second.w,'Company Name *').value,'Edited after refresh');const third=await ui({snapshot:first.backup()});try{let cleanPrompts=0;third.w.confirm=()=>{cleanPrompts++;return false;};findButton(third.w,'New Document').click();await pause();assert.equal(cleanPrompts,0);}finally{third.dom.window.close();}}finally{first.dom.window.close();second?.dom.window.close();}
});
test('Phase A: own-account recovery survives a closed tab; other accounts never import it',async()=>{
  const first=await ui({snapshot:JSON.stringify({...doc('103'),clientCompany:'Keep across tabs',manualDocumentNumbering:true})});let own,other;try{const local=first.local();first.dom.window.close();own=await ui({local});assert.equal(field(own.w,'Company Name *').value,'Keep across tabs');other=await ui({local,email:'different@example.com'});assert.notEqual(field(other.w,'Company Name *').value,'Keep across tabs');assert.deepEqual(Object.entries(other.local()).filter(([key])=>key.startsWith('optima-quote-recovery-v4:qa@example.com:')),Object.entries(local).filter(([key])=>key.startsWith('optima-quote-recovery-v4:qa@example.com:')));}finally{first.dom.window.close();own?.dom.window.close();other?.dom.window.close();}
});
test('Phase A: linked Invoice B loads Quotation B, while edited Quotation A is retained on reopen',async()=>{
  const records=[doc('201'),doc('202'),doc('203','INVOICE',{relatedQuotationId:'202',relatedQuotationNo:'QT-202610-202'})];const {dom,w}=await ui({records});try{await open(w,'201');fill(w,field(w,'Description'),'Unsaved quote A scope');await pause();await open(w,'203');findButton(w,'Quotation').click();await pause(100);assert.equal(field(w,'Description').value,'Scope 202');assert.match(w.document.querySelector('.panel-title').textContent,/202/);await open(w,'201');assert.equal(field(w,'Description').value,'Unsaved quote A scope');}finally{dom.window.close();}
});
test('Phase A: same-family receipts resume the exact invoice reference, not the last invoice',()=>{
  const q=doc('301'),a=doc('302','INVOICE',{relatedQuotationId:q.id}),b=doc('303','INVOICE',{relatedQuotationId:q.id}),receipt=doc('304','RECEIPT',{relatedQuotationId:q.id,relatedInvoiceNo:a.documentNo});const registry=createDraftRegistry(q);activateDraft(registry,a);activateDraft(registry,b);activateDraft(registry,receipt);assert.equal(findFamilyDraft(registry,'INVOICE',receipt).state.id,a.id);assert.equal(Object.keys(registry.entries).length,4);
});
test('Phase A: saving a new quotation rekeys its identity without dropping sibling drafts',()=>{
  const q=doc(undefined);q.documentNo='';const registry=createDraftRegistry(q);const family=registry.entries[registry.activeKey].family;const invoice=doc(undefined,'INVOICE');activateDraft(registry,invoice,family);const invoiceKey=registry.activeKey;const quotation=findFamilyDraft(registry,'QUOTATION',invoice);registry.activeKey=quotation.key;rememberDraft(registry,{...q,id:'saved'});assert.equal(registry.activeKey,'QUOTATION:saved');assert.equal(registry.entries[invoiceKey].family,'quotation:saved');assert.equal(Object.keys(registry.entries).length,2);
});
test('Phase A: delayed revision history from A cannot appear on document B',async()=>{
  let release;const {dom,w}=await ui({records:[doc('401'),doc('402')],fetchOverride:(url,options,base)=>url==='/api/documents/401/revisions'?new Promise(resolve=>{release=()=>resolve(Response.json({revisions:[{revision:1,status:'ISSUED',createdAt:'2026-10-12',payload:doc('401') }]}));}):base(url,options)});try{await open(w,'401');findButton(w,'Revision history').click();await pause();await open(w,'402');release();await pause(100);assert.equal(w.document.querySelector('select[aria-label="Document revision"]'),null);assert.equal(field(w,'Description').value,'Scope 402');}finally{dom.window.close();}
});
test('Phase A: revision request failures stay on the current document and report an error',async()=>{
  const {dom,w}=await ui({records:[doc('403')],fetchOverride:(url,options,base)=>String(url).endsWith('/revisions')?Promise.reject(new Error('Revision network failed')):base(url,options)});try{await open(w,'403');findButton(w,'Revision history').click();await pause(100);assert.match(w.document.querySelector('.status').textContent,/Unable to load data\.|Revision network failed/);assert.equal(field(w,'Description').value,'Scope 403');}finally{dom.window.close();}
});
test('Phase A: historical viewing never overwrites the live draft or its recovery copy',async()=>{
  const current=doc('404'),old=doc('404','QUOTATION',{clientCompany:'Historical client',items:[{...current.items[0],description:'Historical scope'}]});const {dom,w}=await ui({records:[current],fetchOverride:(url,options,base)=>String(url).endsWith('/revisions')?Response.json({revisions:[{revision:1,status:'ISSUED',createdAt:'2026-10-12',payload:old}]}):base(url,options)});let restored;try{await open(w,'404');fill(w,field(w,'Description'),'Pending latest scope');await pause();findButton(w,'Revision history').click();await pause();const selector=w.document.querySelector('select[aria-label="Document revision"]');Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype,'value').set.call(selector,'1');selector.dispatchEvent(new w.Event('change',{bubbles:true}));await pause();assert.equal(field(w,'Description').value,'Historical scope');assert.equal(w.document.querySelector('button[aria-label="Save Document"]').disabled,true);restored=await ui({snapshot:w.sessionStorage.getItem('optima-quote-draft-v3:qa@example.com')});assert.equal(field(restored.w,'Description').value,'Pending latest scope');}finally{dom.window.close();restored?.dom.window.close();}
});
test('Phase A: inactive dirty documents still warn before unload and sign-out',async()=>{
  const {dom,w}=await ui({records:[doc('501'),doc('502')]});try{await open(w,'501');fill(w,field(w,'Description'),'Keep inactive edit');await pause();await open(w,'502');const event=new w.Event('beforeunload',{cancelable:true});w.dispatchEvent(event);assert.equal(event.defaultPrevented,true);let prompts=0;w.confirm=()=>{prompts++;return false;};w.document.querySelector('a[href="/logout"]').click();assert.equal(prompts,1);assert.equal(field(w,'Description').value,'Scope 502');const backup=JSON.parse(w.sessionStorage.getItem('optima-quote-draft-v3:qa@example.com'));assert.equal(backup.draftRegistry.entries['QUOTATION:501'].state.items[0].description,'Keep inactive edit');}finally{dom.window.close();}
});
test('Phase A: a pending quotation is checked before Pricing replaces it while Invoice is active',async()=>{
  const {dom,w}=await ui({records:[doc('503')]});try{await open(w,'503');fill(w,field(w,'Description'),'Pending quotation scope');await pause();findButton(w,'Invoice').click();await pause();w.document.querySelector('nav button[title="Pricing Calculator"]').click();await pause();let prompts=0;w.confirm=()=>{prompts++;return false;};w.document.querySelector('button[aria-label="Create Quotation"]').click();await pause();assert.equal(prompts,1);w.document.querySelector('nav button[title="Create Document"]').click();await pause();findButton(w,'Quotation').click();await pause();assert.equal(field(w,'Description').value,'Pending quotation scope');}finally{dom.window.close();}
});
test('Phase A: editing only a default numeric field still protects an unsaved new document',async()=>{
  const {dom,w}=await ui();try{fill(w,field(w,'VAT (%)'),'8');await pause();let prompts=0;w.confirm=()=>{prompts++;return false;};findButton(w,'New Document').click();await pause();assert.equal(prompts,1);assert.equal(field(w,'VAT (%)').value,'8');}finally{dom.window.close();}
});
test('Phase A: separate tabs keep independent recovery copies instead of overwriting one another',async()=>{
  const first=await ui({snapshot:JSON.stringify({...doc('601'),manualDocumentNumbering:true})});let second;try{const local=first.local();second=await ui({snapshot:JSON.stringify({...doc('602'),manualDocumentNumbering:true}),local});const backups=Object.entries(second.local()).filter(([key])=>key.startsWith('optima-quote-recovery-v4:qa@example.com:'));assert.equal(backups.length,2);assert.deepEqual(backups.map(([,value])=>JSON.parse(value).id).sort(),['601','602']);for(const [key,value] of Object.entries(local))assert.equal(second.w.localStorage.getItem(key),value);}finally{first.dom.window.close();second?.dom.window.close();}
});
test('Phase A: registry and recovery metadata never enter a document Save payload',async()=>{
  const {dom,w,database}=await ui({snapshot:JSON.stringify({...doc('603'),manualDocumentNumbering:true})});try{w.document.querySelector('button[aria-label="Save Document"]').click();await pause(100);const saved=database.get('603');assert.ok(saved);for(const key of ['draftRegistry','typeDrafts','savedSnapshots','ownerEmail','backupAt'])assert.equal(saved[key],undefined,key);assert.equal(saved.items[0].description,'Scope 603');assert.equal(saved.items[0].unitPrice,1000);}finally{dom.window.close();}
});

test('A: stalled save releases the editor and replays the original request without losing subsequent edits',async()=>{
 const requests=[];
 const original={...doc('808'),manualDocumentNumbering:true};
 let firstResponse;
 const {dom,w,database}=await ui({records:[doc('808')],snapshot:JSON.stringify(original),fetchOverride:async(url,options,base)=>{
  if(url!=='/api/documents'||options?.method!=='POST')return base(url,options);
  requests.push(JSON.parse(options.body));
  if(requests.length===1){firstResponse=await base(url,options);return {json:()=>new Promise(()=>{})};}
  if(requests.length===2)return firstResponse;
  return base(url,options);
 }});
 try{
  const set=w.setTimeout.bind(w);w.setTimeout=(fn,ms,...args)=>set(fn,ms===30000?20:ms,...args);
  const save=()=>w.document.querySelector('button[aria-label="Save Document"]').click();
  save();await pause(100);
  assert.match(w.document.querySelector('.status').textContent,/could not confirm the save/i);
  assert.equal(database.get('808').revision,2);
  fill(w,field(w,'Company Name *'),'Later edit');await pause();
  save();await pause(100);
  assert.deepEqual(requests[1],requests[0]);
  assert.match(w.document.querySelector('.status').textContent,/previous save confirmed/i);
  assert.equal(field(w,'Company Name *').value,'Later edit');
  save();await pause(100);
  assert.notEqual(requests[2].requestId,requests[1].requestId);
  assert.equal(requests[2].revision,2);assert.equal(database.get('808').revision,3);
  assert.equal(database.get('808').clientCompany,'Later edit');
 }finally{dom.window.close();}
});
