import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {Editor} from '@tiptap/core';
import {renderToStaticMarkup} from 'react-dom/server';
import {createElement} from 'react';
import {richExtensions} from '../app/rich-text-surface.tsx';
import {RichTextView} from '../app/rich-text-view.tsx';
import {richPlain,plainRich,validRichDoc,matchingRich} from '../lib/rich-text.ts';
import {normalizeDocumentItems} from '../lib/document-items.ts';
import {validateDocumentFields} from '../lib/document-validation.ts';
import {invoiceItemsFromQuotation} from '../lib/invoice-scope.ts';
import {calculatePricing} from '../lib/pricing.ts';
const dom=new JSDOM('<html><body></body></html>',{pretendToBeVisual:true});
globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.Node=dom.window.Node;globalThis.HTMLElement=dom.window.HTMLElement;globalThis.getComputedStyle=dom.window.getComputedStyle;
Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true});
globalThis.requestAnimationFrame=cb=>setTimeout(cb,0);globalThis.cancelAnimationFrame=clearTimeout;
function editor(content,limit=500000){return new Editor({element:document.createElement('div'),extensions:richExtensions(limit),content});}
test('rich text preserves English/Thai, blank paragraphs, line breaks and literal markup',()=>{
 const text='หลักสูตร <script>alert(1)</script>\n\nSecond line\n';const doc=plainRich(text);assert.ok(validRichDoc(doc));assert.equal(richPlain(doc),text);
 const html=renderToStaticMarkup(createElement(RichTextView,{text,doc}));assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('<script>'));
});
test('actual editor formats marks, lists, paragraphs, layout, undo and redo; JSON roundtrip is stable',()=>{
 const e=editor('<p>Training หลักสูตร</p><p>Second paragraph</p>');try{
  e.commands.selectAll();e.commands.toggleBold();e.commands.toggleItalic();e.commands.toggleUnderline();e.commands.toggleBulletList();
  e.commands.setTextAlign('center');e.commands.updateAttributes('paragraph',{size:'large',indent:2,spacing:'relaxed'});
  const doc=e.getJSON();assert.ok(validRichDoc(doc),JSON.stringify(doc));assert.equal(richPlain(doc),'Training หลักสูตร\nSecond paragraph');
  const html=renderToStaticMarkup(createElement(RichTextView,{text:richPlain(doc),doc}));for(const tag of ['<ul>','<li>','<strong>','<em>','<u>'])assert.ok(html.includes(tag),html);assert.match(html,/text-align:center/);assert.match(html,/margin-left:3em/);
  e.commands.undo();e.commands.redo();assert.deepEqual(e.getJSON(),doc);
  const reopened=editor(JSON.parse(JSON.stringify(doc)));try{assert.deepEqual(reopened.getJSON(),doc);const pasted=editor(e.getHTML());try{assert.deepEqual(pasted.getJSON(),doc);}finally{pasted.destroy();}e.commands.toggleOrderedList();assert.ok(validRichDoc(e.getJSON()));assert.ok(e.getHTML().includes('<ol'));}finally{reopened.destroy();}
 }finally{e.destroy();}
});
test('pasted HTML is restricted to supported text formatting, with no links, fonts, images or scripts',()=>{
 const e=editor('<p style="font-family:Comic Sans MS;color:red"><strong>Safe</strong><a href="javascript:alert(1)"> link</a><img src=x onerror=alert(1)></p><script>alert(2)</script>');try{
  const doc=e.getJSON();assert.ok(validRichDoc(doc));const html=renderToStaticMarkup(createElement(RichTextView,{text:richPlain(doc),doc}));for(const bad of ['javascript:','<script','<img','Comic Sans','color:red','href='])assert.ok(!html.includes(bad),html);assert.ok(html.includes('<strong>Safe</strong>'));
 }finally{e.destroy();}
});
test('server rejects malformed rich text, hostile attributes, excess depth and unexpected fields',()=>{
 for(const doc of [{type:'doc',content:[{type:'script'}]},{type:'doc',content:[{type:'paragraph',attrs:{onclick:'bad'}}]},{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'x',marks:[{type:'link',attrs:{href:'bad'}}]}]}]},{type:'doc',content:[{type:'paragraph',attrs:{indent:999}}]}]){
  assert.equal(validRichDoc(doc),false);assert.throws(()=>validateDocumentFields({notes:'x',richText:{notes:doc}}));
 }
 assert.throws(()=>validateDocumentFields({notes:'x',richText:{issuerEmail:plainRich('x')}}));
 let node={type:'paragraph'};for(let i=0;i<30;i++)node={type:'bulletList',content:[{type:'listItem',content:[{type:'paragraph'},node]}]};assert.equal(validRichDoc({type:'doc',content:[node]}),false);
});
test('stale formatting never replaces imported plain text; size limits reject a transaction before data changes',()=>{
 assert.equal(matchingRich(plainRich('Old'),'New'),undefined);
 assert.equal(renderToStaticMarkup(createElement(RichTextView,{text:'New',doc:plainRich('Old')})),'<div class="rich-content ">New</div>');
 const e=editor('<p>abc</p>',5);try{e.commands.insertContentAt(4,'too long');assert.equal(richPlain(e.getJSON()),'abc');}finally{e.destroy();}
});
test('normalized items and separate/grouped invoice scope preserve formatting without copying or changing money',()=>{
 const e=editor('<p><strong>Course A</strong></p>');const d=editor('<ul><li><p>Detail one</p></li><li><p>รายละเอียดสอง</p></li></ul>');try{
  const item={id:'a',description:richPlain(e.getJSON()),details:richPlain(d.getJSON()),qty:2,unitPrice:120000,discount:20,richText:{description:e.getJSON(),details:d.getJSON()}};
  const source={programTitle:'Program',items:[item,{...item,id:'b',description:'Course B',richText:{details:d.getJSON()}}]};const before=JSON.stringify(source),sum=calculatePricing(source);
  assert.deepEqual(normalizeDocumentItems([item])[0].richText,item.richText);
  for(const layout of ['SEPARATE','GROUPED']){let n=0;const copied=invoiceItemsFromQuotation(source,layout,'en',()=>String(++n));assert.ok(copied[0].richText);assert.ok(matchingRich(copied[0].richText.details,copied[0].details));assert.equal(calculatePricing({items:copied}).total,0);copied[0].richText.details.content[0].content=[];assert.equal(JSON.stringify(source),before);}
  assert.deepEqual(calculatePricing(source),sum);
 }finally{e.destroy();d.destroy();}
});

test('Spacing changes actual line height and paragraph gaps in the editor, serialized HTML and document renderer',()=>{
 const e=editor('<p>หลักสูตรบรรทัดแรก<br>Second line</p><ul><li><p>First bullet</p></li><li><p>Second bullet</p></li></ul><p>Last paragraph</p>');try{
  const expected={compact:{lineHeight:'1.4',marginBottom:'0px'},normal:{lineHeight:'1.5',marginBottom:'0.2em'},relaxed:{lineHeight:'1.75',marginBottom:'0.5em'}};
  const original=richPlain(e.getJSON());
  for(const [spacing,style] of Object.entries(expected)){
   e.commands.selectAll();e.commands.updateAttributes('paragraph',{spacing});const doc=e.getJSON();assert.equal(richPlain(doc),original);assert.ok(validRichDoc(doc));
   const html=e.getHTML();const serialized=document.createElement('div');serialized.innerHTML=html;
   const rendered=document.createElement('div');rendered.innerHTML=renderToStaticMarkup(createElement(RichTextView,{text:original,doc}));
   for(const root of [e.view.dom,serialized,rendered])for(const p of root.querySelectorAll('p')){assert.equal(p.style.lineHeight,style.lineHeight,spacing);assert.equal(p.style.marginBottom,style.marginBottom,spacing);}
   const reopened=editor(JSON.parse(JSON.stringify(doc)));try{assert.deepEqual(reopened.getJSON(),doc);}finally{reopened.destroy();}
   const pasted=editor(html);try{assert.deepEqual(pasted.getJSON(),doc);}finally{pasted.destroy();}
  }
 }finally{e.destroy();}
});

test('Formatted block rendering adds no whitespace text nodes between paragraphs and lists, while preserving deliberate blank paragraphs and hard breaks',()=>{
 const doc={type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Day 1',marks:[{type:'bold'}]}]},{type:'bulletList',content:[{type:'listItem',content:[{type:'paragraph',content:[{type:'text',text:'Build your team diagnosis'}]}]},{type:'listItem',content:[{type:'paragraph',content:[{type:'text',text:'Organize follow-up'}]}]}]},{type:'paragraph'},{type:'paragraph',content:[{type:'text',text:'Day 2'},{type:'hardBreak'},{type:'text',text:'Team development'}]}]};
 const before=JSON.stringify(doc);const element=document.createElement('div');element.innerHTML=renderToStaticMarkup(createElement(RichTextView,{text:richPlain(doc),doc}));
 for(const block of element.querySelectorAll('.rich-formatted,ul,ol,li'))assert.equal([...block.childNodes].filter(n=>n.nodeType===3).length,0);
 assert.equal(element.querySelectorAll('p:empty').length,0);assert.equal(element.querySelectorAll('br').length,2);assert.equal(element.querySelector('strong').textContent,'Day 1');assert.equal(JSON.stringify(doc),before);
});
