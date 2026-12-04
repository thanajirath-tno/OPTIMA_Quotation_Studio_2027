// Optional native-browser acceptance, never shipped into the production Worker.
// Run after a build with OPTIMA_QA_CHROME and OPTIMA_QA_PLAYWRIGHT paths.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {build} from 'esbuild';
const require=createRequire(import.meta.url);
const {Miniflare}=require(require.resolve('miniflare',{paths:[require.resolve('wrangler/package.json')]}));
const {chromium}=require(process.env.OPTIMA_QA_PLAYWRIGHT||'/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out=resolve('.sites-runtime/quotation-text-acceptance');await mkdir(out,{recursive:true});
const email='bootstrap-admin@example.invalid';
const worker=await build({stdin:{resolveDir:process.cwd(),contents:`
import * as settings from './app/api/settings/route';import * as profile from './app/api/profile/route';import * as docs from './app/api/documents/route';import * as detail from './app/api/documents/[id]/route';
import * as reconcile from './app/api/documents/[id]/reconciliation/route';import * as revisions from './app/api/documents/[id]/revisions/route';
import * as backup from './app/api/backup/route';import * as bundles from './app/api/backup/bundles/route';
import * as users from './app/api/users/route';import * as logs from './app/api/audit-logs/route';import * as exports from './app/api/export/route';
import{storageHandler,initializeRecords,getDb}from './db';import{auditLogs}from './db/schema';const qaInit=storageHandler(async()=>{await initializeRecords({},{});return Response.json({ok:true});});const qaSeed=storageHandler(async(request)=>{await getDb().insert(auditLogs).values(await request.json());return Response.json({ok:true});});
import * as signatures from './app/api/signatures/route';import * as signature from './app/api/signatures/[key]/route';import {setHeaders} from 'qa-context';
export default {async fetch(request){setHeaders(request.headers);const path=new URL(request.url).pathname;
const parts=path.split('/');let route=path==='/__qa/init'?{POST:qaInit}:path==='/__qa/seed'?{POST:qaSeed}:path==='/api/settings'?settings:path==='/api/profile'?profile:path==='/api/documents'?docs:path==='/api/backup'?backup:path==='/api/backup/bundles'?bundles:path==='/api/users'?users:path==='/api/audit-logs'?logs:path==='/api/export'?exports:path==='/api/signatures'?signatures:null;
let params={};if(parts[2]==='documents'&&parts[3]){route=parts[4]==='reconciliation'?reconcile:parts[4]==='revisions'?revisions:detail;params={id:parts[3]};}if(parts[2]==='signatures'&&parts[3]){route=signature;params={key:parts[3]};}
return route?.[request.method]?route[request.method](request,{params:Promise.resolve(params)}):new Response('Not found',{status:404});}};`},bundle:true,write:false,format:'esm',platform:'browser',external:['cloudflare:workers','node:async_hooks'],plugins:[{name:'qa-framework-context',setup(b){b.onResolve({filter:/^(next\/headers|qa-context)$/},()=>({path:'headers',namespace:'qa'}));b.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'qa'}));b.onLoad({filter:/.*/,namespace:'qa'},a=>({contents:a.path==='headers'?'let current;export const setHeaders=v=>{current=v};export const headers=async()=>current;':'export const redirect=()=>{throw Error("Unexpected API redirect")};',loader:'js'}));}}]});
await writeFile(resolve(out,'worker.mjs'),worker.outputFiles[0].text);
const client=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`import{createRoot}from'react-dom/client';import Workspace from './app/workspace';createRoot(document.getElementById('root')).render(<Workspace user={{email:'${email}',displayName:'QA — simulated identity'}} role="ADMIN" signOutPath="/"/>);`},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
await writeFile(resolve(out,'client.js'),client.outputFiles[0].text);
const css=(await readdir('dist/client/_next/static/css')).find(n=>n.endsWith('.css'));
const mf=new Miniflare({scriptPath:resolve(out,'worker.mjs'),modules:true,compatibilityDate:'2026-05-15',compatibilityFlags:['nodejs_compat'],r2Buckets:['BUCKET'],port:0});
let browser,server,targetMf,apiMf=mf;
try{
 async function initialize(instance){const r=await instance.dispatchFetch('https://qa.invalid/__qa/init',{method:'POST',body:'{}'});assert.equal(r.status,200,await r.clone().text());}
 async function readRows(instance,table){const bucket=await instance.getR2Bucket('BUCKET'),manifest=await(await bucket.get('optima-records/v1/manifest.json')).json();const rows=[];for(const ref of manifest.tables[table])if(ref)rows.push(...await(await bucket.get(ref.key)).json());const pk=table==='app_users'?'email':table==='document_sequences'?'key':'id';return rows.sort((a,b)=>String(a[pk]).localeCompare(String(b[pk])));}
 await initialize(mf);
 const headers={'oai-authenticated-user-id':'local-browser-qa','oai-authenticated-user-email':email};
 const send=async(path,body)=>{const r=await mf.dispatchFetch('https://qa.invalid'+path,{method:body?'POST':'GET',headers:{...headers,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});assert.equal(r.status,200,await r.clone().text());return r.json();};
 const signatureKey='12345678-1234-4234-8234-123456789abc';
 await (await mf.getR2Bucket('BUCKET')).put('signatures/'+signatureKey,new Uint8Array(await readFile('public/assets/optima-logo.png')),{httpMetadata:{contentType:'image/png'}});
 const fixtures=[];let suffix=9000;
 for(const type of ['QUOTATION','INVOICE','RECEIPT'])for(const lang of ['en','th'])for(const content of ['short','medium','flow','extreme']){
  const rate=content==='short'?99999999.99:content==='medium'?20000000:120000;
  const lineCount=content==='short'?2:content==='medium'?4:content==='extreme'?100:5;
  const items=Array.from({length:content==='short'||content==='extreme'?1:content==='medium'?6:10},(_,i)=>({id:'row-'+i,mode:type==='QUOTATION'?'QUANTITY':'AMOUNT',qty:1,unit:lang==='th'?'โครงการ':'Project',unitPrice:rate,amount:rate,discount:10,category:'SHOULD-NOT-PRINT',description:`QA ITEM ${i+1} ${lang==='th'?'รายละเอียดหลักสูตร':'Course scope'}`,details:Array.from({length:lineCount},(_,j)=>`QA LINE ${i+1}.${j+1} ${lang==='th'?'ตรวจสอบข้อความภาษาไทยและการขึ้นบรรทัดใหม่':'Consultative questions and workshop practice'}`).join('\n')}));
  const doc={lang,documentType:type,documentStatus:type==='RECEIPT'?'PAID':'DRAFT',documentNo:`${type==='QUOTATION'?'QT':type==='INVOICE'?'IN':'RE'}-202610-${++suffix}`,issueDate:'2026-10-13',validUntil:'2026-11-12',clientCompany:'QA Company — Test Only',clientAddress:'QA Building, 7 Test Road\nBangkok 10110\nที่อยู่ทดสอบสำหรับตรวจการขึ้นบรรทัดใหม่',contactName:'QA Contact',contactEmail:'qa.contact@example.invalid',issuerName:'QA Manager',issuerPosition:'Training Manager',issuerPhone:'000-000-0000',issuerEmail:'qa.issuer.long.address@example.invalid',programTitle:'QA Training Program',currency:'THB',vatRate:7,withholdingTaxRate:type==='QUOTATION'?0:3,priceMode:'EXCLUDE',showDiscount:false,hiddenDiscountAmount:'NET',paymentTerms:'- 50% at order confirmation to book dates and trainers\n- 50% within 14 days of project completion',notes:'QA FINAL NOTES — verify complete output',optimaSignatoryName:'QA SIGNATORY',optimaSignatoryPosition:'QA Director',clientSignatoryName:'QA CLIENT SIGNATORY',items};
  doc.signatureKey=signatureKey;
  const saved=await send('/api/documents',{...doc,payload:doc});fixtures.push({...doc,id:saved.id,content});
 }
 server=createServer(async(req,res)=>{try{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname.startsWith('/api/')){const chunks=[];for await(const c of req)chunks.push(c);const response=await apiMf.dispatchFetch('https://qa.invalid'+req.url,{method:req.method,headers:{...Object.fromEntries(Object.entries(req.headers).filter(([,v])=>typeof v==='string')),...headers},...(['GET','HEAD'].includes(req.method)?{}:{body:Buffer.concat(chunks)})});res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));return;}
  if(url.pathname==='/'){res.setHeader('Content-Type','text/html');res.end(`<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>OPTIMA QA — simulated local identity</title><link rel="stylesheet" href="/_next/static/css/${css}"></head><body><div id="root"></div><script src="/client.js"></script></body></html>`);return;}
  const base=url.pathname==='/client.js'?out:url.pathname.startsWith('/_next/')?resolve('dist/client'):resolve('public');const file=resolve(base,'.'+url.pathname);if(!file.startsWith(base+'/'))throw Error('Invalid path');
  res.setHeader('Content-Type',({'.css':'text/css','.js':'text/javascript','.png':'image/png','.woff2':'font/woff2','.md':'text/plain'})[extname(file)]||'application/octet-stream');res.end(await readFile(file));
 }catch(e){res.writeHead(404);res.end(String(e));}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${server.address().port}`;
 browser=await chromium.launch({executablePath:process.env.OPTIMA_QA_CHROME||resolve('.sites-runtime/chrome/opt/google/chrome/chrome'),headless:true});
 const context=await browser.newContext({viewport:{width:1366,height:1000},acceptDownloads:true});
 // Keep app print preparation intact. Native headless PDF replaces the OS
 // dialog only; fonts/layout/content are generated by the actual Chrome engine.
 await context.addInitScript(()=>{window.print=()=>{window.__qaPrintReady=true;};});
 const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());await page.goto(origin);await page.getByRole('button',{name:'EN',exact:true}).click();
 async function open(fixture){await page.getByRole('button',{name:'EN',exact:true}).click();await page.getByRole('button',{name:'All Documents',exact:true}).click();await page.getByPlaceholder('Search document number or company').fill(fixture.documentNo);await page.locator('.document-card').filter({has:page.getByRole('heading',{name:fixture.documentNo,exact:true})}).getByRole('button',{name:'Open Document',exact:true}).click();await page.waitForFunction(no=>document.querySelector('.paper .doc-type')?.textContent.includes(no),fixture.documentNo);await page.getByRole('button',{name:fixture.lang.toUpperCase(),exact:true}).click();}

 const results=[];
 for(const content of ['short','medium'])for(const lang of ['en','th'])for(const showDiscount of [true,false]){
  const base=fixtures.find(f=>f.documentType==='QUOTATION'&&f.lang===lang&&f.content===content);
  const textItems=[{id:'intro',mode:'TEXT',description:lang==='th'?'รายละเอียดโปรแกรม\nบรรทัดที่สอง':'Program overview\nSecond title line',details:'QA FREE TEXT FIRST\nQA SECOND LINE'},...base.items,{id:'closing',mode:'TEXT',description:'QA TEXT FINAL',details:Array.from({length:content==='short'?2:20},(_,i)=>`QA NOTE ${i+1} — scope only; no calculation`).join('\n')}];
  const doc={...base,id:undefined,documentNo:`QT-202611-${++suffix}`,issueDate:'2026-11-02',showDiscount,items:textItems};
  const saved=await send('/api/documents',{...doc,payload:doc});doc.id=saved.id;
  await open(doc);
  assert.equal(await page.locator('.paper .quotation-text-row').count(),2);
  assert.equal(await page.locator('.paper .doc-items th').first().innerText(),lang==='th'?'รายการ':'Description');
  const summary=await page.locator('.paper .doc-summary').innerText();
  if(lang==='en'&&showDiscount){
   const textCard=page.locator('.item-card').first();await textCard.getByRole('combobox',{name:'Item type',exact:true}).selectOption('TEXT');
   assert.equal(await textCard.getByRole('spinbutton').count(),0);
   await textCard.getByRole('textbox',{name:'Details',exact:true}).fill('QA FREE TEXT FIRST\nQA SECOND LINE');
   await page.getByRole('button',{name:'Save Document',exact:true}).click();await page.locator('.status').filter({hasText:'Document saved successfully.'}).waitFor();
   await open(doc);assert.equal(await page.locator('.paper .doc-summary').innerText(),summary);
   for(const width of [1366,768,375,320]){await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);await page.locator('.item-card').first().scrollIntoViewIfNeeded();await page.screenshot({path:resolve(out,`quotation-text-${width}.png`)});}
   await page.setViewportSize({width:1366,height:1000});
  }
  for(const mode of ['fit','paginate']){
   if(await page.locator('.status button').count())await page.locator('.status button').click();await page.evaluate(()=>window.__qaPrintReady=false);
   await page.getByRole('button',{name:lang==='th'?'พิมพ์ / PDF':'Print / PDF',exact:true}).click();await page.getByRole('button',{name:new RegExp(lang==='th'?(mode==='fit'?'บีบให้เหลือ 1 หน้า':'จัดหน้าอัตโนมัติหลายหน้า'):(mode==='fit'?'Fit to one page':'Arrange across pages'))}).click();
   await page.waitForFunction(()=>window.__qaPrintReady||document.querySelector('.status')?.textContent.includes('Too much content')||document.querySelector('.status')?.textContent.includes('เนื้อหามากเกินไป'));
   if(!await page.evaluate(()=>Boolean(window.__qaPrintReady))){await page.keyboard.press('Escape');results.push({lang,showDiscount,mode,readabilityGuard:true});continue;}
   const file=`quotation-text-${content}-${lang}-${showDiscount?'discount':'net'}-${mode}.pdf`;
   assert.equal(await page.locator('.paginated-paper .quotation-text-row').count(),2);
   await page.pdf({path:resolve(out,file),preferCSSPageSize:true,printBackground:true,displayHeaderFooter:false});results.push({file,lang,showDiscount,mode});await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
  }
 }
 for(const type of ['INVOICE','RECEIPT']){await open(fixtures.find(f=>f.documentType===type&&f.lang==='en'&&f.content==='short'));assert.equal(await page.locator('.paper .doc-items th').first().innerText(),'#');}
 assert.deepEqual(errors,[]);await writeFile(resolve(out,'results.json'),JSON.stringify({browser:await browser.version(),identity:'simulated local only',results,pageErrors:errors},null,2));console.log('QUOTATION TEXT BROWSER ACCEPTANCE COMPLETE',out);
}catch(error){const page=browser?.contexts()[0]?.pages()[0];if(page){await page.screenshot({path:resolve(out,'failure.png')});await writeFile(resolve(out,'failure.html'),await page.content());}throw error;}finally{await browser?.close();if(server)await new Promise(r=>server.close(r));await targetMf?.dispose();await mf.dispose();}
