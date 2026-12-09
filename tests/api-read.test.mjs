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

test('API helpers parse non-JSON HTTP error pages cleanly without throwing SyntaxError', async () => {
 const { postApiJson } = await import('../lib/api-read.ts');
 const original = globalThis.fetch;
 try {
  globalThis.fetch = async () => new Response('<html>403 Forbidden</html>', { status: 403, headers: { 'content-type': 'text/html' } });
  const forbidden = await postApiJson('/api/documents', { documentNo: 'QT-2612-001' }, 1000);
  assert.equal(forbidden.response.status, 403);
  assert.match(forbidden.data.error, /403/);

  globalThis.fetch = async () => new Response('<html>502 Bad Gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } });
  const gateway = await readApiJson('/api/documents', 1000);
  assert.equal(gateway.response.status, 502);
  assert.match(gateway.data.error, /502/);
 } finally {
  globalThis.fetch = original;
 }
});

test('Save hardening: signature trailing metadata and Pricing decimal discounts', async () => {
 const { validSignatureImage } = await import('../lib/signature-image.ts');
 const { blankPricingValues, pricingDraftFromValues } = await import('../lib/pricing-calculator-state.ts');
 const { normalizeDocumentItems } = await import('../lib/document-items.ts');

 // Valid 1x1 PNG with harmless trailing bytes after IEND passes; bogus bytes fail.
 const pngBase = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
 );
 const pngWithTrailing = Uint8Array.from([...pngBase, 0x00, 0x00, 0x0a]);
 assert.equal(validSignatureImage(pngWithTrailing, 'image/png'), true);
 assert.equal(validSignatureImage(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), 'image/png'), false);

 // Valid JPEG with trailing padding after EOI (FF D9) passes; missing EOI fails.
 const jpegWithTrailing = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9, 0x00, 0x00]);
 assert.equal(validSignatureImage(jpegWithTrailing, 'image/jpg'), true);
 assert.equal(validSignatureImage(jpegWithTrailing.slice(0, 20), 'image/jpeg'), false);

 // Pricing decimal discount (>2 decimals) produces valid 6-decimal quotation items accepted by save validator.
 const pricingValues = { ...blankPricingValues(), client: 'Test Co', days: 2, deliveryRate: 50000, deliveryDiscount: 12.3456, vatRate: 7 };
 const draft = pricingDraftFromValues(pricingValues, 'th');
 const normalized = normalizeDocumentItems(draft.items, false, true, false);
 assert.equal(normalized[1].discountPrecision, 6);
 assert.equal(normalized[1].discount, 12.3456);
});

test('parseApiBody safely parses JSON, non-JSON HTML error pages, and empty error responses', async () => {
 const { parseApiBody } = await import('../lib/api-read.ts');

 const okJson = await parseApiBody(Response.json({ ok: true }));
 assert.equal(okJson.ok, true);

 const htmlError = await parseApiBody(
  new Response('<html>503 Service Unavailable</html>', { status: 503, headers: { 'content-type': 'text/html' } }),
 );
 assert.match(htmlError.error || '', /503/);

 const emptyError = await parseApiBody(new Response('', { status: 500 }));
 assert.match(emptyError.error || '', /500/);
});


