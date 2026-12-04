import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
const bundle=await build({stdin:{contents:'import{createRoot}from"react-dom/client";import Clock from"./app/workspace-datetime";const root=createRoot(document.getElementById("root"));window.renderClock=lang=>root.render(<Clock lang={lang}/>);window.unmountClock=()=>root.unmount();',resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
const waitFor=async(check)=>{for(let i=0;i<300;i++){if(check())return;await new Promise(r=>setTimeout(r,10));}assert.ok(check(),"Clock update completes within the bounded deadline");};
test('Shared header clock uses Bangkok time, crosses midnight, localizes the calendar and cleans up its only timer',async()=>{
 const dom=new JSDOM('<div id="root"></div>',{runScripts:'dangerously',pretendToBeVisual:true}),w=dom.window;
 const NativeDate=w.Date;let instant=NativeDate.parse('2026-11-02T16:59:59Z'),tick,intervals=0,cleared=0;
 w.Date=class extends NativeDate{constructor(...args){super(...(args.length?args:[instant]));}static now(){return instant;}};
 w.setInterval=(callback,ms)=>{assert.equal(ms,1000);tick=callback;intervals++;return 123;};w.clearInterval=id=>{assert.equal(id,123);cleared++;};
 try{w.eval(bundle.outputFiles[0].text);w.renderClock('en');await waitFor(()=>w.document.querySelector('.workspace-clock time')?.textContent==='23:59:59');assert.equal(w.document.querySelectorAll('.workspace-datetime').length,1);assert.equal(w.document.querySelector('.workspace-clock time').textContent,'23:59:59');assert.equal(w.document.querySelector('.workspace-clock small'),null,'Clock omits BKK label');assert.doesNotMatch(w.document.querySelector('.workspace-datetime').textContent,/BKK|เวลาไทย/i);assert.match(w.document.querySelector('.workspace-calendar time').textContent,/02\/11\/2026/);assert.match(w.document.querySelector('aside').getAttribute('aria-label'),/UTC\+7/);
 instant=NativeDate.parse('2026-11-02T17:00:00Z');tick();await waitFor(()=>w.document.querySelector('.workspace-clock time')?.textContent==='00:00:00');assert.equal(w.document.querySelector('.workspace-clock time').textContent,'00:00:00');assert.match(w.document.querySelector('.workspace-calendar time').textContent,/03\/11\/2026/);
 w.renderClock('th');await waitFor(()=>w.document.querySelector('.workspace-calendar time')?.textContent.includes('2569'));assert.equal(intervals,1);assert.equal(w.document.querySelector('.workspace-clock small'),null,'Thai clock also omits BKK/เวลาไทย label');assert.doesNotMatch(w.document.querySelector('.workspace-datetime').textContent,/BKK|เวลาไทย/i);assert.match(w.document.querySelector('.workspace-calendar time').textContent,/03\/11\/2569/);
 instant=NativeDate.parse('2026-11-03T01:30:00Z');w.document.dispatchEvent(new w.Event('visibilitychange'));await waitFor(()=>w.document.querySelector('.workspace-clock time')?.textContent==='08:30:00');assert.equal(w.document.querySelector('.workspace-clock time').textContent,'08:30:00');assert.equal(w.document.querySelector('[aria-live]'),null,'Clock does not announce every second');
 w.unmountClock();assert.equal(cleared,1);assert.equal(w.document.querySelectorAll('.workspace-datetime').length,0);
 }finally{w.close();}
});
