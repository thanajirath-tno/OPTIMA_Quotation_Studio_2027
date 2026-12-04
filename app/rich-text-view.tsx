import {Fragment,createElement} from 'react';
import {matchingRich,richParagraphStyle,type RichNode,type RichDoc} from '../lib/rich-text';
function render(node:RichNode,key:number):React.ReactNode {
  if(node.type==='text')return <Fragment key={key}>{(node.marks??[]).reduce<React.ReactNode>((text,mark)=>createElement(mark.type==='bold'?'strong':mark.type==='italic'?'em':'u',{},text),node.text)}</Fragment>;
  if(node.type==='hardBreak')return <br key={key}/>;
  const children=node.content?.map((child,index)=>render(child,index));
  if(node.type==='doc')return <Fragment key={key}>{children}</Fragment>;
  if(node.type==='paragraph')return <p key={key} style={richParagraphStyle(node.attrs)}>{children?.length?children:<br/>}</p>;
  if(node.type==='listItem')return <li key={key}>{children}</li>;
  if(node.type==='bulletList')return <ul key={key}>{children}</ul>;
  if(node.type==='orderedList')return <ol key={key} start={Number(node.attrs?.start)||1}>{children}</ol>;
  return null;
}
export function RichTextView({text,doc,className=''}:{text:string;doc?:RichDoc;className?:string}){
  const safe=matchingRich(doc,text);
  return <div className={`rich-content ${className}${safe?' rich-formatted':''}`}>{safe?render(safe,0):text||'—'}</div>;
}
