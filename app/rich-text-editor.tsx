"use client";
import {createContext,lazy,Suspense,useContext,useState,useRef} from 'react';
import {plainRich,matchingRich,hasRichFormatting,type RichDoc} from '../lib/rich-text';
import {RichTextView} from './rich-text-view';
const Surface=lazy(()=>import('./rich-text-surface'));
export const RichEditingDisabled=createContext(false);
export type RichEditorProps={value:string;doc?:RichDoc;onChange:(text:string,doc:RichDoc)=>void;lang:'th'|'en';label:string;itemDescription?:boolean;maxLength?:number};
export default function RichTextEditor(props:RichEditorProps){
  const disabled=useContext(RichEditingDisabled);
  const [active,setActive]=useState(false);
  const plainInput=useRef<HTMLTextAreaElement>(null);
  const [initialSelection,setInitialSelection]=useState<{start:number;end:number}|undefined>(undefined);
  const safe=matchingRich(props.doc,props.value);
  return <div className="rich-editor" data-readonly={disabled||undefined}>
    {active?<Suspense fallback={<div className="rich-loading" role="status">{props.lang==='th'?'กำลังเปิดเครื่องมือ…':'Opening editor…'}</div>}><Surface {...props} disabled={disabled} initialSelection={initialSelection}/></Suspense>:!safe||!hasRichFormatting(safe)?<div className="rich-plain-entry">{!disabled&&<div className="rich-activate-bar"><button type="button" onMouseDown={e=>{e.preventDefault();if(plainInput.current)setInitialSelection({start:plainInput.current.selectionStart,end:plainInput.current.selectionEnd});}} onClick={()=>setActive(true)}>{props.lang==='th'?'Aa · จัดรูปแบบข้อความ':'Aa · Format text'}</button></div>}<textarea ref={plainInput} aria-label={props.label} data-item-description={props.itemDescription||undefined} value={props.value} maxLength={props.maxLength??500000} disabled={disabled} rows={3} onChange={e=>props.onChange(e.target.value,plainRich(e.target.value))}/></div>:<div className="rich-inactive rich-content" role="textbox" aria-label={props.label} aria-multiline="true" aria-readonly={disabled} tabIndex={disabled?-1:0} data-item-description={props.itemDescription||undefined} onFocus={()=>{if(!disabled)setActive(true);}} onClick={()=>{if(!disabled)setActive(true);}}>
      <RichTextView text={props.value} doc={props.doc}/>{!disabled&&<span className="rich-edit-hint">{props.lang==='th'?'คลิกเพื่อแก้ไขและจัดรูปแบบ':'Click to edit and format'}</span>}
    </div>}
  </div>;
}
