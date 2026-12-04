import test from 'node:test';import assert from 'node:assert/strict';
import {readApiJson} from '../lib/api-read.ts';
test('API reads bound stalled headers and stalled JSON bodies, abort the read and keep normal errors inspectable',async()=>{
 const original=globalThis.fetch;try{
 let signal;globalThis.fetch=async(_url,options)=>{signal=options.signal;return new Promise(()=>{});};await assert.rejects(readApiJson('/api/read',10),/timed out/);assert.equal(signal.aborted,true);
 globalThis.fetch=async(_url,options)=>{signal=options.signal;return {json:()=>new Promise(()=>{}),ok:true};};await assert.rejects(readApiJson('/api/read',10),/timed out/);assert.equal(signal.aborted,true);
 globalThis.fetch=async()=>Response.json({error:'Denied'},{status:401});const result=await readApiJson('/api/read',1000);assert.equal(result.response.status,401);assert.equal(result.data.error,'Denied');
 }finally{globalThis.fetch=original;}
});

test('JSON writes time out after headers without altering the request that must be replayed', async()=>{
 const {postApiJson}=await import('../lib/api-read.ts'), original=globalThis.fetch;
 const payload={requestId:'existing-request',documentNo:'QT-202612-001',payload:{notes:'Original draft'}};
 const bodies=[];
 try {
  let signal;
  globalThis.fetch=async(_url,options)=>{
   signal=options.signal;bodies.push(options.body);
   return bodies.length===1?{json:()=>new Promise(()=>{})}:Response.json({action:'RETRY_CONFIRMED'});
  };
  await assert.rejects(postApiJson('/api/documents',payload,10),/timed out/);
  assert.ok(signal.aborted);
  assert.equal((await postApiJson('/api/documents',payload,1000)).data.action,'RETRY_CONFIRMED');
  assert.deepEqual(bodies,[JSON.stringify(payload),JSON.stringify(payload)]);
 }finally{globalThis.fetch=original;}
});
