import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';
import { zipSync,strToU8 } from 'fflate';
import { webcrypto } from 'node:crypto';
import { backupDigest } from '../lib/backup-policy.ts';
const built=await build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import BackupDownload from'./app/backup-download';import BackupRestore from'./app/backup-restore';window.mountRestore=()=>createRoot(document.getElementById('root')).render(React.createElement(BackupRestore,{lang:'en',onComplete:async()=>window.finished++}));window.mount=()=>createRoot(document.getElementById('root')).render(React.createElement(BackupDownload,{lang:'en'}));`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"production"'}});
const tick=()=>new Promise(resolve=>setTimeout(resolve,10));
async function until(check){for(let i=0;i<50;i++){if(check())return;await tick();}throw new Error('UI did not settle');}
test('Phase D: a failed export is displayed without downloading a fake ZIP',async()=>{
 const dom=new JSDOM('<div id="root"></div>',{runScripts:'dangerously',pretendToBeVisual:true});try{
  const w=dom.window;let downloads=0;w.fetch=async()=>Response.json({error:'Backup exceeds the shared record limit'},{status:413});w.URL.createObjectURL=()=>{downloads++;return'blob:test';};
  w.eval(built.outputFiles[0].text);w.mount();await until(()=>w.document.querySelector('button'));w.document.querySelector('button').click();await until(()=>w.document.querySelector('[role="alert"]'));
  assert.match(w.document.querySelector('[role="alert"]').textContent,/shared record limit/);assert.equal(downloads,0);assert.equal(w.document.querySelector('button').disabled,false);
 }finally{dom.window.close();}
});
test('Phase D: backup action waits for a successful response and downloads exactly one archive',async()=>{
 const dom=new JSDOM('<div id="root"></div>',{runScripts:'dangerously',pretendToBeVisual:true});try{
  const w=dom.window;let finish,requests=0,downloads=0;w.fetch=()=>{requests++;return new Promise(resolve=>finish=resolve);};w.URL.createObjectURL=()=> 'blob:backup';w.URL.revokeObjectURL=()=>{};w.HTMLAnchorElement.prototype.click=function(){assert.match(this.download,/^optima-complete-backup-.*\.zip$/);downloads++;};
  w.eval(built.outputFiles[0].text);w.mount();await until(()=>w.document.querySelector('button'));const button=w.document.querySelector('button');button.click();await until(()=>button.disabled);button.click();assert.equal(requests,1);assert.equal(downloads,0);
  finish(new Response(new Uint8Array([80,75,3,4]),{headers:{'Content-Type':'application/zip'}}));await until(()=>downloads===1&&!button.disabled);assert.equal(button.disabled,false);assert.equal(w.document.querySelector('[role="alert"]'),null);
 }finally{dom.window.close();}
});


async function emptyPart(index,id='12345678-1234-1234-1234-123456789abc'){
 const entries={},files={};for(const name of ['documents.jsonl','revisions.jsonl','audit.jsonl','users.jsonl','sequences.jsonl']){files[name]=strToU8('');entries[name]={bytes:0,sha256:await backupDigest(files[name])};}
 files['manifest.json']=strToU8(JSON.stringify({format:'optima-quotation-backup-v3',entries,bundle:{id,partIndex:index,partCount:2,capturedAt:'2026-10-13T00:00:00.000Z',recordCount:0,userCount:0,adminCount:0}}));return new File([zipSync(files,{level:0})],`part${index}.zip`);
}
async function restoreUI(files,fetch){const dom=new JSDOM('<div id="root"></div>',{runScripts:'dangerously',pretendToBeVisual:true}),w=dom.window;Object.defineProperty(w,'crypto',{value:webcrypto});w.fetch=fetch;w.confirm=()=>true;w.finished=0;w.eval(built.outputFiles[0].text);w.mountRestore();await until(()=>w.document.querySelector('input'));const input=w.document.querySelector('input');Object.defineProperty(input,'files',{value:files,configurable:true});input.dispatchEvent(new w.Event('change',{bubbles:true}));await until(()=>!w.document.querySelector('button').disabled);return{dom,w};}
test('Phase D: restore UI rejects an incomplete or mixed set before sending any writes',async()=>{
 const a=await emptyPart(0);let calls=0;const first=await restoreUI([a],async()=>{calls++;return Response.json({});});try{first.w.document.querySelector('button').click();await until(()=>first.w.document.querySelector('[role="status"]').textContent.includes('incomplete'));assert.equal(calls,0);assert.equal(first.w.finished,0);}finally{first.dom.window.close();}
 const b=await emptyPart(1,'22345678-1234-1234-1234-123456789abc');const mixed=await restoreUI([a,b],async()=>{calls++;return Response.json({});});try{mixed.w.document.querySelector('button').click();await until(()=>mixed.w.document.querySelector('[role="status"]').textContent.includes('mixed'));assert.equal(calls,0);}finally{mixed.dom.window.close();}
});
test('Phase D: restore UI reports partial completion and replays the ordered complete set to resume',async()=>{
 const files=[await emptyPart(1),await emptyPart(0)];let fail=true;const applied=[];const {dom,w}=await restoreUI(files,async(url,{body})=>{if(url==='/api/recovery'){const input=JSON.parse(body);return Response.json({recovery:input.action==='begin'?{id:'recovery-test'}:null});}if(url.includes('preview'))return Response.json({warnings:[]});applied.push(body.name);if(body.name==='part1.zip'&&fail){fail=false;return Response.json({error:'A current record conflicts'},{status:409});}return Response.json({restored:0});});try{
  w.document.querySelector('button').click();await until(()=>w.document.querySelector('[role="status"]').textContent.includes('1/2 parts completed'));assert.deepEqual(applied,['part0.zip','part1.zip']);assert.equal(w.finished,0);
  w.document.querySelector('button').click();await until(()=>w.finished===1&&w.document.querySelector('[role="status"]').textContent.includes('All 2 parts restored'));assert.deepEqual(applied,['part0.zip','part1.zip','part0.zip','part1.zip']);assert.match(w.document.querySelector('[role="status"]').textContent,/All 2 parts restored/);
 }finally{dom.window.close();}
});

async function logPart(index,ids,partCount=2,recordCount=2){
 const entries={},files={};for(const name of ['documents.jsonl','revisions.jsonl','audit.jsonl','users.jsonl','sequences.jsonl'])files[name]=strToU8('');
 files['audit.jsonl']=strToU8(ids.map(id=>JSON.stringify({id,action:'QA',actorId:'qa',actorEmail:'qa@example.invalid',details:'Test only',createdAt:'2026-10-13T00:00:00.000Z'})).join('\n'));
 for(const [name,bytes] of Object.entries(files))entries[name]={bytes:bytes.length,sha256:await backupDigest(bytes)};
 files['manifest.json']=strToU8(JSON.stringify({format:'optima-quotation-backup-v3',entries,bundle:{id:'12345678-1234-1234-1234-123456789abc',partIndex:index,partCount,capturedAt:'2026-10-13T00:00:00.000Z',recordCount,userCount:0,adminCount:0}}));
 return new File([zipSync(files,{level:0})],`part${index}.zip`);
}
test('Phase D: duplicate records across otherwise valid ZIP parts are rejected before any restore request',async()=>{
 let calls=0;const {dom,w}=await restoreUI([await logPart(0,['same-id']),await logPart(1,['same-id'])],async()=>{calls++;return Response.json({});});
 try{w.document.querySelector('button').click();await until(()=>w.document.querySelector('[role="status"]').textContent.includes('duplicated across parts: activity ID'));assert.equal(calls,0);assert.equal(w.finished,0);}finally{dom.window.close();}
});
test('Phase D: an oversized later ZIP part is rejected before applying an earlier valid part',async()=>{
 const ids=Array.from({length:1001},(_,i)=>`log-${i}`);let calls=0;
 const {dom,w}=await restoreUI([await logPart(0,['first'],2,1002),await logPart(1,ids,2,1002)],async()=>{calls++;return Response.json({});});
 try{w.document.querySelector('button').click();await until(()=>w.document.querySelector('[role="status"]').textContent.includes('record limit'));assert.equal(calls,0);assert.equal(w.finished,0);}finally{dom.window.close();}
});
