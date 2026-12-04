import test from 'node:test';
import assert from 'node:assert/strict';
import {invoiceItemsFromQuotation} from '../lib/invoice-scope.ts';
import {plainRich,richPlain,matchingRich,validRichDoc} from '../lib/rich-text.ts';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {RichTextView} from '../app/rich-text-view.tsx';
import {calculatePricing} from '../lib/pricing.ts';

test('Combined invoice scope uses one line break between items while preserving intentional inner blank lines and source data',()=>{
 const source={programTitle:'Program',items:[{description:'Course A',details:'First line\n\nSecond paragraph',qty:4,unitPrice:120000,discount:20},{description:'Course B',details:'• Workshop\n• Coaching',qty:2,unitPrice:50000}]};
 const original=JSON.stringify(source),before=calculatePricing(source);let n=0;
 const [combined]=invoiceItemsFromQuotation(source,'GROUPED','en',()=>String(++n));
 assert.equal(combined.details,'1. Course A\nFirst line\n\nSecond paragraph\n2. Course B\n• Workshop\n• Coaching');
 assert.equal(calculatePricing({items:[combined]}).total,0);assert.equal(JSON.stringify(source),original);assert.deepEqual(calculatePricing(source),before);
 const separate=invoiceItemsFromQuotation(source,'SEPARATE','en',()=>String(++n));assert.equal(separate[0].details,source.items[0].details);assert.equal(separate[1].details,source.items[1].details);
});

test('Combined rich scope removes generated spacer paragraphs and compacts copies while retaining lists, emphasis and paragraph attributes',()=>{
 const description=plainRich('Course A');description.content[0].attrs={spacing:'relaxed',textAlign:'left',indent:1};description.content[0].content[0].marks=[{type:'bold'}];
 const details={type:'doc',content:[{type:'bulletList',content:[{type:'listItem',content:[{type:'paragraph',attrs:{spacing:'relaxed'},content:[{type:'text',text:'Workshop',marks:[{type:'italic'}]}]}]},{type:'listItem',content:[{type:'paragraph',content:[{type:'text',text:'Coaching'}]}]}]}]};
 const source={programTitle:'Program',items:[{description:'Course A',details:richPlain(details),richText:{description,details}},{description:'Course B',details:'Line one\nLine two'}]};const original=JSON.stringify(source);
 const [combined]=invoiceItemsFromQuotation(source,'GROUPED','en',()=> 'combined');const doc=combined.richText.details;
 assert.ok(validRichDoc(doc));assert.ok(matchingRich(doc,combined.details));assert.equal(combined.details,'1. Course A\nWorkshop\nCoaching\n2. Course B\nLine one\nLine two');
 assert.equal(doc.content.length,5);assert.equal(doc.content[1].type,'bulletList');assert.equal(doc.content[0].attrs.indent,1);assert.equal(doc.content[0].content[1].marks[0].type,'bold');
 const paragraphs=[];const visit=node=>{if(node.type==='paragraph')paragraphs.push(node);node.content?.forEach(visit);};visit(doc);
 assert.ok(paragraphs.every(p=>p.attrs.spacing==='compact'));assert.ok(paragraphs.every(p=>p.content?.length));assert.equal(doc.content[1].content[0].content[0].content[0].marks[0].type,'italic');
 const separate=invoiceItemsFromQuotation(source,'SEPARATE','en',()=> 'separate');assert.equal(separate[0].richText.description.content[0].attrs.spacing,'relaxed');assert.equal(JSON.stringify(source),original);
 const markup=renderToStaticMarkup(createElement(RichTextView,{text:combined.details,doc,className:'doc-item-details'}));assert.match(markup,/margin-bottom:0/);assert.match(markup,/<strong>Course A<\/strong>/);assert.match(markup,/<em>Workshop<\/em>/);assert.doesNotMatch(markup,/<p[^>]*><br\/?>/);
});

test('One-item combined scope retains its original body and explicit paragraph spacing',()=>{
 const details=plainRich('First\n\nThird');details.content[0].attrs={spacing:'relaxed'};const source={items:[{description:'One course',details:richPlain(details),richText:{details}}]};
 const [copy]=invoiceItemsFromQuotation(source,'GROUPED','th',()=> 'one');assert.equal(copy.details,'First\n\nThird');assert.deepEqual(copy.richText.details,details);
});
