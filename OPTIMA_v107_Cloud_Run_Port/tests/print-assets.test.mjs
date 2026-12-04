import test from 'node:test';
import assert from 'node:assert/strict';
import { waitForPrintAssets } from '../lib/print-assets.ts';
class Image extends EventTarget {complete=false;naturalWidth=0;}
const doc=(images,ready=Promise.resolve())=>({querySelectorAll:()=>images,fonts:{ready}});
test('Phase D: print preparation waits for loaded images and fonts without replacing existing load handlers',async()=>{
 const image=new Image();let observed=0;image.addEventListener('load',()=>observed++);
 let fonts;const ready=new Promise(resolve=>fonts=resolve);let finished=false;
 const operation=waitForPrintAssets(doc([image],ready),500).then(()=>finished=true);
 image.naturalWidth=300;image.dispatchEvent(new Event('load'));await Promise.resolve();assert.equal(finished,false);fonts();await operation;assert.equal(observed,1);assert.equal(finished,true);
});
test('Phase D: failed document images or indefinitely loading fonts block printing with a bounded error',async()=>{
 const broken=new Image();broken.complete=true;await assert.rejects(waitForPrintAssets(doc([broken]),20),/could not be loaded/);
 const pending=new Image();await assert.rejects(waitForPrintAssets(doc([pending]),2),/still loading/);
 const loaded=new Image();loaded.complete=true;loaded.naturalWidth=400;await assert.rejects(waitForPrintAssets(doc([loaded],new Promise(()=>{})),2),/still loading/);
 await waitForPrintAssets(doc([loaded]),20);
});
