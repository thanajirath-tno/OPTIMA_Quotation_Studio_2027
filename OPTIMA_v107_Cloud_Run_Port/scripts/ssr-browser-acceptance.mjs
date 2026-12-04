// Isolated full production-build SSR/hydration test. Simulated identity never sent to a hosted Site.
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {mkdir,readFile,writeFile,readdir} from 'node:fs/promises';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);
const {Miniflare}=require(require.resolve('miniflare',{paths:[require.resolve('wrangler/package.json')]}));
const {chromium}=require('/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out=resolve('.sites-runtime/full-ssr');await mkdir(out,{recursive:true});
const modules=await Promise.all((await readdir('dist/server',{recursive:true})).filter(p=>p.endsWith('.js')).map(async p=>({type:'ESModule',path:resolve('dist/server',p),contents:await readFile(resolve('dist/server',p),'utf8')})));modules.sort((a,b)=>a.path===resolve('dist/server/index.js')?-1:b.path===resolve('dist/server/index.js')?1:0);
const mf=new Miniflare({modules,compatibilityDate:'2026-05-15',compatibilityFlags:['nodejs_compat'],r2Buckets:['BUCKET']});
const bucket=await mf.getR2Bucket('BUCKET');await bucket.put('optima-records/v1/manifest.json',JSON.stringify({format:'OPTIMA_R2_RECORDS_V1',revision:1,commitId:'qa',migration:{verified:true},tables:Object.fromEntries(['documents','document_revisions','audit_logs','app_users','document_sequences'].map(t=>[t,Array(32).fill(null)]))}));
const headers={'oai-authenticated-user-id':'isolated-ssr-qa','oai-authenticated-user-email':'bootstrap-admin@example.invalid'};
let browser,server,signedIn=true;
try{
 server=createServer(async(req,res)=>{try{
  const u=new URL(req.url,'http://localhost');
  if(u.pathname.startsWith('/_next/')||['/assets/','/fonts/'].some(p=>u.pathname.startsWith(p))){const p=resolve('dist/client','.'+u.pathname);if(!p.startsWith(resolve('dist/client')+'/'))throw Error('path');const data=await readFile(p);res.setHeader('Content-Type',u.pathname.endsWith('.js')?'application/javascript':u.pathname.endsWith('.css')?'text/css':u.pathname.endsWith('.woff2')?'font/woff2':'image/png');res.end(data);return;}
  const chunks=[];for await(const c of req)chunks.push(c);const r=await mf.dispatchFetch('http://127.0.0.1:'+server.address().port+req.url,{method:req.method,headers:{...Object.fromEntries(Object.entries(req.headers).filter(([,v])=>typeof v==='string')),...(signedIn?headers:{})},...(['GET','HEAD'].includes(req.method)?{}:{body:Buffer.concat(chunks)})});res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));
 }catch(e){console.error('SSR proxy',String(e));res.writeHead(500);res.end(String(e));}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 browser=await chromium.launch({executablePath:process.env.OPTIMA_QA_CHROME||resolve('.sites-runtime/native-browser/chrome-headless-shell-linux64/chrome-headless-shell'),headless:true});const page=await browser.newPage({viewport:{width:1366,height:950}});page.setDefaultTimeout(15000);const errors=[],failed=[];page.on('pageerror',e=>errors.push(e.message));page.on('response',r=>{if(r.status()>=400)failed.push({url:r.url(),status:r.status()});});
 await page.goto('http://127.0.0.1:'+server.address().port,{waitUntil:'networkidle',timeout:45000});await page.screenshot({path:resolve(out,'initial.png')});await writeFile(resolve(out,'initial.html'),await page.content());console.log(JSON.stringify({body:(await page.locator('body').innerText()).slice(0,1000),errors,failed}));
 page.on('dialog',dialog=>dialog.accept());
 await page.getByRole('button',{name:'EN',exact:true}).click({timeout:10000});
 await page.getByRole('button',{name:'Create Document',exact:true}).click();
 assert.equal(await page.getByRole('textbox',{name:'OPTIMA Authorized Signatory',exact:true}).inputValue(),'Vincent Pourre');
 await page.getByRole('textbox',{name:'Full Name',exact:true}).fill('Current draft issuer');
 console.log('QA: editing Settings');await page.getByRole('button',{name:'Settings',exact:true}).click();
 await page.getByRole('textbox',{name:'Profile name',exact:true}).fill('QA Profile Issuer');
 await page.getByRole('textbox',{name:'Profile position',exact:true}).fill('QA Position');
 await page.getByRole('textbox',{name:'Profile phone',exact:true}).fill('000-000');
 await page.getByRole('button',{name:'Save my profile',exact:true}).click();
 await page.locator('.issuer-profile [role=status]').filter({hasText:'Profile saved'}).waitFor();
 await page.getByLabel('Default document language',{exact:true}).selectOption('en');
 await page.getByLabel('Default currency',{exact:true}).selectOption('USD');
 await page.getByLabel('Default entered prices',{exact:true}).selectOption('INCLUDE');
 await page.getByLabel('Default quotation payment terms',{exact:true}).fill('QA deposit\nQA balance');
 await page.getByRole('button',{name:'Save my defaults',exact:true}).click();
 await page.getByRole('status').filter({hasText:'Saved. Applies to new documents only.'}).waitFor();
 await page.getByLabel('Company name (English)',{exact:true}).fill('QA OPTIMA Snapshot');
 await page.getByLabel('Default authorized signatory',{exact:true}).fill('QA Signer');
 await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/settings')&&r.request().method()==='POST'),page.getByRole('button',{name:'Save company information',exact:true}).click()]);
 await page.locator('.settings-intro').scrollIntoViewIfNeeded();assert.equal(await page.locator('.settings-status').evaluate(el=>getComputedStyle(el).position),'static');await page.screenshot({path:resolve(out,'settings-desktop.png')});
 for(const width of [1366,768,375,320]){await page.setViewportSize({width,height:950});await page.locator('.settings-intro').scrollIntoViewIfNeeded();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);await page.screenshot({path:resolve(out,'settings-'+width+'.png')});}
 await page.setViewportSize({width:1366,height:950});
 await page.getByRole('button',{name:'Create Document',exact:true}).click();
 assert.equal(await page.getByRole('textbox',{name:'Full Name',exact:true}).inputValue(),'Current draft issuer');
 assert.equal(await page.locator('.editor .issuer-profile').count(),0);
 assert.equal(await page.locator('.paper .doc-brand').innerText().then(t=>t.includes('QA OPTIMA Snapshot')),false);
 console.log('QA: draft preserved; creating new document');await page.getByRole('button',{name:'New Document',exact:true}).click();
 assert.equal(await page.getByRole('textbox',{name:'Full Name',exact:true}).inputValue(),'QA Profile Issuer');
 assert.equal(await page.getByRole('textbox',{name:'OPTIMA Authorized Signatory',exact:true}).inputValue(),'QA Signer');
 assert.equal(await page.locator('.editor label').filter({has:page.locator('span').filter({hasText:/^Currency$/})}).locator('select').inputValue(),'USD');
 assert.equal(await page.locator('.editor label').filter({has:page.locator('span').filter({hasText:/^Payment Terms$/})}).locator('textarea').inputValue(),'QA deposit\nQA balance');
 assert.equal(await page.locator('.paper .doc-brand').innerText().then(t=>t.includes('QA OPTIMA Snapshot')),true);
 await page.reload({waitUntil:'networkidle'});await page.getByRole('button',{name:'Create Document',exact:true}).click();
 assert.equal(await page.getByRole('textbox',{name:'Full Name',exact:true}).inputValue(),'QA Profile Issuer');
 assert.equal(await page.locator('.paper .doc-brand').innerText().then(t=>t.includes('QA OPTIMA Snapshot')),true);
 await page.getByRole('button',{name:'All Documents',exact:true}).click();await page.getByRole('button',{name:'Pricing',exact:true}).click();
 // Shared top-menu acceptance: actual production SSR, R2 access edits, clock and scrolling.
 await page.getByRole('button',{name:'Settings',exact:true}).click();
 await page.getByLabel('New user email',{exact:true}).fill('redesign-staff@example.invalid');
 await page.getByRole('button',{name:'Add user',exact:true}).click();
 await page.locator('.access-success').filter({hasText:'Access saved'}).waitFor();
 await page.getByRole('button',{name:'Edit redesign-staff@example.invalid',exact:true}).click();
 await page.getByLabel('Edit role',{exact:true}).selectOption('ADMIN');
 await page.getByLabel('Edit status',{exact:true}).selectOption('false');
 await page.getByRole('button',{name:'Save access',exact:true}).click();
 await page.locator('.access-success').filter({hasText:'Access saved'}).waitFor();
 let accessResponse=await mf.dispatchFetch('http://qa.invalid/api/users',{headers});
 let accessEntry=(await accessResponse.json()).users.find(u=>u.email==='redesign-staff@example.invalid');
 assert.equal(accessEntry.role,'ADMIN');assert.equal(accessEntry.active,false);
 await page.getByRole('button',{name:'Edit redesign-staff@example.invalid',exact:true}).click();
 await page.getByLabel('Edit role',{exact:true}).selectOption('USER');
 await page.getByLabel('Edit status',{exact:true}).selectOption('true');
 await page.getByRole('button',{name:'Save access',exact:true}).click();
 await page.locator('.access-success').filter({hasText:'Access saved'}).waitFor();
 await page.reload({waitUntil:'networkidle'});await page.getByRole('button',{name:'Settings',exact:true}).click();
 await page.getByRole('button',{name:'Edit redesign-staff@example.invalid',exact:true}).waitFor();
 assert.match(await page.locator('.access-row').filter({hasText:'redesign-staff@example.invalid'}).innerText(),/USER/);
 assert.equal(await page.locator('.access-row').filter({hasText:'redesign-staff@example.invalid'}).locator('.access-state').innerText(),'Active');
 assert.equal(await page.locator('.access-row').filter({hasText:'bootstrap-admin@example.invalid'}).getByRole('button',{name:/Edit/}).isDisabled(),true);
 for(const width of [2560,1920,1600,1366,1024,900,768,540,375,320]){
   await page.setViewportSize({width,height:1000});
   for(const name of ['Pricing','Create Document','All Documents','Activity Log','Settings']){
     await page.locator('.workspace-ribbon nav').getByRole('button',{name,exact:true}).click();
     await page.evaluate(()=>window.scrollTo(0,0));
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width,`${name} at ${width}: no horizontal page overflow`);
     assert.equal(await page.locator('.workspace-ribbon nav').evaluate(el=>getComputedStyle(el).position),'static');
     if(name==='Pricing'){
       const grid=await page.locator('.pricing-columns').boundingBox(),header=await page.locator('.topbar').boundingBox();
       assert.ok(Math.abs(grid.x-header.x)<=1&&Math.abs(grid.width-header.width)<=1,`Pricing fills the same content width as other pages at ${width}`);
       if(width>=1920)await page.screenshot({path:resolve(out,`pricing-full-width-${width}.png`)});
     }
     if(name==='Pricing'&&width>=768)assert.equal(await page.locator('.pricing-table-wrap').evaluate(el=>el.scrollWidth<=el.clientWidth),true,`All Pricing columns visible at ${width}`);
     const signOut=await page.locator('.app-ribbon-account').boundingBox(),brand=await page.locator('.app-ribbon-brand').boundingBox();assert.ok(Math.abs((signOut.y+signOut.height/2)-(brand.y+brand.height/2))<5,'Sign out stays in the brand row');
     assert.equal(await page.locator('.workspace-datetime').count(),1,'Only one date/time widget in every view');
     assert.match(await page.locator('.workspace-clock time').innerText(),/^\d{2}:\d{2}:\d{2}$/);
     for(const selector of ['.panel','.pricing-card','.document-card']){const card=page.locator(selector+':visible').first();if(await card.count())assert.equal(await card.evaluate(el=>getComputedStyle(el).borderTopLeftRadius),'10px',`Consistent card corners: ${selector} at ${width}`);}
     await page.evaluate(()=>window.scrollTo(0,600));await page.waitForTimeout(60);
     const menu=await page.locator('.workspace-ribbon').boundingBox(),clock=await page.locator('.workspace-datetime').boundingBox();assert.ok(menu.y>=0&&menu.y<=12,'Top navigation stays pinned while scrolling');assert.ok(clock.y>=menu.y&&clock.y+clock.height<=menu.y+menu.height,'Date and time remain visible in the top menu');
     if(width>900){const toolbar=await page.locator('.topbar').boundingBox();assert.ok(toolbar.y>=menu.y+menu.height+6,'Pinned action toolbar never overlaps the top menu');}
     if(name==='Create Document'&&[1366,320].includes(width))await page.screenshot({path:resolve(out,`topbar-scrolled-${width}.png`)});
     await page.evaluate(()=>window.scrollTo(0,0));
     const bounds=await page.locator('.workspace-ribbon nav button[aria-current="page"]').boundingBox();assert.ok(bounds&&bounds.width>=40&&bounds.height>=44);
     if([1366,375,320].includes(width)) await page.screenshot({path:resolve(out,`redesign-${name.replaceAll(' ','-')}-${width}.png`)});
   }
   await page.locator('.access-row').filter({hasText:'redesign-staff@example.invalid'}).scrollIntoViewIfNeeded();
   await page.screenshot({path:resolve(out,`access-${width}.png`)});
   if(width===320){await page.getByRole('button',{name:'Edit redesign-staff@example.invalid',exact:true}).click();await page.getByLabel('Edit role',{exact:true}).selectOption('ADMIN');assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);await page.screenshot({path:resolve(out,'access-edit-320.png')});await page.getByRole('button',{name:'Cancel',exact:true}).click();}
 }
 // Regression coverage for measured menu/toolbar offsets and complete docked previews.
 async function checkPreview(selector, docked, label){
   const preview=page.locator(selector);await preview.waitFor();
   assert.equal(await preview.evaluate(el=>getComputedStyle(el).position),docked?'sticky':'static',label+' responsive docking');
   for(const y of [600,1200,250,0]){
     await page.evaluate(y=>window.scrollTo(0,y),y);await page.waitForTimeout(100);
     const menu=await page.locator('.workspace-ribbon').boundingBox();assert.ok(menu.y>=0&&menu.y<=12,label+' menu remains pinned scrolling both directions');
     if(docked){
       const bounds=await preview.boundingBox(),toolbar=await page.locator('.topbar').boundingBox();
       assert.ok(bounds.y>=toolbar.y+toolbar.height+8,label+' preview is below toolbar');
       assert.ok(bounds.y+bounds.height<=page.viewportSize().height-10,label+' preview stays inside viewport');
     }
   }
   if(docked){
     await preview.evaluate(el=>{el.scrollTop=el.scrollHeight;});await page.waitForTimeout(50);
     const bounds=await preview.boundingBox(),end=await preview.locator(selector.includes('pricing')?'.pricing-internal-note':'.paper footer').boundingBox();
     assert.ok(end.y>=bounds.y&&end.y+end.height<=bounds.y+bounds.height+1,label+' end of preview is reachable');
     await preview.evaluate(el=>{el.scrollTop=0;});
   }else{
     assert.equal(await preview.evaluate(el=>getComputedStyle(el).maxHeight),'none',label+' flowing preview is not height-clipped');
   }
 }
 for(const {width,height} of [{width:1920,height:900},{width:1366,height:768},{width:1280,height:650},{width:1024,height:480},{width:375,height:800},{width:320,height:640}]){
   await page.setViewportSize({width,height});
   await page.locator('.workspace-ribbon nav').getByRole('button',{name:'Pricing',exact:true}).click();await page.waitForTimeout(100);
   await checkPreview('.pricing-preview',width>1350&&height>=600,`Pricing ${width}x${height}`);
   await page.screenshot({path:resolve(out,`docked-pricing-${width}.png`)});
   await page.locator('.workspace-ribbon nav').getByRole('button',{name:'Create Document',exact:true}).click();
   for(const type of ['Quotation','Invoice','Receipt']){
     await page.locator('.type-switch').getByRole('button',{name:type,exact:true}).click();
     await page.getByRole('textbox',{name:/^Details(?: \(Free Text\))?$/}).first().fill(Array.from({length:100},(_,i)=>`QA SCROLL ${type} detail ${i+1}`).join('\n'));
     await page.waitForTimeout(150);
     await checkPreview('.workspace > .preview',width>1200&&height>=600,`${type} ${width}x${height}`);
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width,'No horizontal document overflow');
     if(width>1200&&height>=600){
       await page.evaluate(()=>window.scrollTo(0,700));await page.waitForTimeout(100);
       await page.screenshot({path:resolve(out,`docked-${type.toLowerCase()}-${width}.png`)});
     }
   }
 }
 // Force action-toolbar wrapping without a window resize: observer must recalculate the preview offset.
 await page.setViewportSize({width:1366,height:900});
 await page.locator('.topbar').evaluate(el=>{el.style.minHeight='170px';});await page.waitForTimeout(150);
 await checkPreview('.workspace > .preview',true,'Expanded action toolbar');
 await page.locator('.topbar').evaluate(el=>{el.style.minHeight='';});await page.waitForTimeout(150);
 await checkPreview('.workspace > .preview',true,'Restored action toolbar');
 await page.setViewportSize({width:375,height:1000});await page.getByRole('button',{name:'TH',exact:true}).click();
 for(const title of ['Pricing Calculator','สร้างเอกสาร','เอกสารทั้งหมด','ประวัติการใช้งาน','ตั้งค่า']){
   await page.locator('.workspace-ribbon nav button').filter({has:page.locator('svg')}).evaluateAll((buttons,title)=>buttons.find(b=>b.title===title)?.click(),title);
   await page.waitForTimeout(100);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),375);
 }
 await page.getByRole('button',{name:'EN',exact:true}).click();
 await page.emulateMedia({media:'print'});assert.equal(await page.locator('.workspace-datetime').isVisible(),false,'Date/time widget does not print');await page.emulateMedia({media:'screen'});
  const staffEmail='settings-staff@example.invalid';const staffAdded=await mf.dispatchFetch('http://qa.invalid/api/users',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({email:staffEmail,role:'USER',active:true})});assert.equal(staffAdded.status,200);
 headers['oai-authenticated-user-email']=staffEmail;headers['oai-authenticated-user-id']='isolated-staff';
 const staff=await browser.newPage({viewport:{width:375,height:900}});staff.on('pageerror',e=>errors.push(e.message));
 await staff.goto('http://127.0.0.1:'+server.address().port,{waitUntil:'networkidle'});await staff.getByRole('button',{name:'ตั้งค่า',exact:true}).click();
 assert.equal(await staff.locator('#settings-2 input').first().isDisabled(),true);assert.equal(await staff.locator('#settings-3').count(),0);assert.equal(await staff.getByRole('textbox',{name:'ชื่อในโปรไฟล์',exact:true}).inputValue(),'');
 await staff.screenshot({path:resolve(out,'settings-user-mobile.png')});await staff.close();
  signedIn=false;const anonymous=await browser.newPage({viewport:{width:375,height:850}});await anonymous.goto('http://127.0.0.1:'+server.address().port,{waitUntil:'networkidle'});const signIn=anonymous.getByRole('link',{name:/Sign in with ChatGPT/});await signIn.waitFor();assert.equal(await signIn.getAttribute('target'),'_top');assert.equal(await signIn.getAttribute('href'),'/signin-with-chatgpt?return_to=%2F');await anonymous.screenshot({path:resolve(out,'signed-out-mobile.png')});assert.deepEqual(errors,[]);assert.deepEqual(failed,[]);await writeFile(resolve(out,'results.json'),JSON.stringify({productionBuild:true,ssr:true,hydration:true,menuNavigation:true,issuerProfileDefaults:true,settingsDefaults:true,companySnapshot:true,userReadOnlyCompany:true,currentDraftPreserved:true,defaultSignatory:true,signedOutGate:true,topNavigation:true,stickyScrollChecks:true,singleBangkokClock:true,consistentCardCorners:true,pricingFullWidth:true,measuredPreviewDocking:true,completeLongDocumentScrolling:true,shortViewportFlow:true,viewportWidths:[2560,1920,1600,1366,1024,900,768,540,375,320],identity:'simulated, isolated only',errors,failed},null,2));console.log('FULL SSR ACCEPTANCE PASS');
}catch(error){const page=browser?.contexts()[0]?.pages()[0];if(page){await page.screenshot({path:resolve(out,'topbar-failure.png')});await writeFile(resolve(out,'topbar-failure.html'),await page.content());}throw error;}finally{console.log('QA: closing');await browser?.close();server?.closeAllConnections();await new Promise(r=>server?server.close(r):r());await mf.dispose();}
