"use client";

import {useState, type ReactNode} from "react";
import {ChevronDown, ChevronUp} from "lucide-react";

export type EditorStage = "details" | "items" | "terms";
export function EditorNavigation({lang,stage,onChange}:{lang:"th"|"en";stage:EditorStage;onChange:(stage:EditorStage)=>void}) {
  const labels=lang==="th"?["เอกสารและลูกค้า","รายการและราคา","เงื่อนไขและผู้ลงนาม"]:["Document & customer","Items & pricing","Terms & signatories"];
  return <nav className="editor-navigation" aria-label={lang==="th"?"ส่วนของเอกสาร":"Document sections"}>{(["details","items","terms"] as const).map((key,i)=><button type="button" key={key} aria-current={stage===key?"step":undefined} className={stage===key?"active":""} onClick={()=>onChange(key)}><span>{i+1}</span>{labels[i]}</button>)}</nav>;
}

export function CompactItem({id,index,lang,description,meta,amount,open,onToggle,actions,children}:{id:string;index:number;lang:"th"|"en";description:string;meta:string;amount:string;open:boolean;onToggle:()=>void;actions:ReactNode;children:ReactNode}) {
  return <div className={`item-card compact-item ${open?"is-open":""}`} data-item-id={id}>
    <div className="item-head"><button type="button" className="item-expander" aria-expanded={open} aria-controls={`item-body-${id}`} onClick={onToggle}><span className="item-index">{index+1}</span><span className="item-summary-text"><strong>{description||(lang==="th"?"รายการใหม่":"New item")}</strong><small>{meta}</small></span><strong className="item-summary-amount">{amount}</strong>{open?<ChevronUp/>:<ChevronDown/>}</button>{actions}</div>
    <div id={`item-body-${id}`} className="item-body" hidden={!open}>{children}</div>
  </div>;
}

export function FoldSection({title,summary,children,defaultOpen=false,readOnly=false}:{title:string;summary?:ReactNode;children:ReactNode;defaultOpen?:boolean;readOnly?:boolean}) {
  const [open,setOpen]=useState(defaultOpen);
  return <div className="fold-section"><button type="button" className="fold-heading" aria-expanded={open||readOnly} onClick={()=>setOpen(!open)}><span><strong>{title}</strong>{summary&&<small>{summary}</small>}</span>{open||readOnly?<ChevronUp/>:<ChevronDown/>}</button><div className="fold-body" hidden={!open&&!readOnly}>{children}</div></div>;
}
