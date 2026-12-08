"use client";
import {useEffect,useState} from 'react';
import {readApiJson} from '../lib/api-read';
export type SourceRow={id:string;documentNo:string;documentType:string;clientCompany:string;currency:string;totalMinor:number;status:string};
export default function SourceDocumentPicker({type,lang,customer,value,currentLabel,disabled,onSelect}:{type:'QUOTATION'|'INVOICE';lang:'th'|'en';customer:string;value:string;currentLabel:string;disabled?:boolean;onSelect:(row:SourceRow|null)=>void}){
 const [query,setQuery]=useState(''),[pageState,setPageState]=useState({scope:'',offset:0}),[all,setAll]=useState(false),[rows,setRows]=useState<SourceRow[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[retry,setRetry]=useState(0);
 const scope=`${type}\0${customer}\0${all ? 1 : 0}\0${query}`;
 const offset=pageState.scope===scope?pageState.offset:0;
 const setOffset=(next:number)=>setPageState({scope,offset:next});
 useEffect(()=>{let active=true;const timer=setTimeout(()=>{
 setLoading(true);setError('');
 const params=new URLSearchParams({type,offset:String(offset),q:query});if(customer&&!all)params.set('customer',customer);
 void readApiJson<{documents:SourceRow[];error?:string}>('/api/documents?'+params).then(({response,data})=>{if(!active)return;if(!response.ok||!Array.isArray(data.documents))throw Error(data.error||'Cannot load source documents');setRows(data.documents.filter(row=>row.documentType===type&&row.status!=='CANCELLED'));}).catch(()=>{if(active){setRows([]);setError(lang==='th'?'โหลดเอกสารไม่สำเร็จ กรุณาลองใหม่':'Cannot load documents. Retry.');}}).finally(()=>{if(active)setLoading(false);});
 },250);return()=>{active=false;clearTimeout(timer);};},[query,offset,customer,all,type,retry,lang]);
 const rowValue=(row:SourceRow)=>type==='QUOTATION'?row.id:row.documentNo;
 return <span className="source-picker"><input type="search" aria-label={lang==='th'?'ค้นหาเอกสารอ้างอิง':'Search source documents'} placeholder={lang==='th'?'ค้นหาเลขเอกสาร / ลูกค้า':'Search document number / customer'} disabled={disabled} value={query} onChange={e=>{setQuery(e.target.value);setOffset(0);}}/>
 {customer&&<label className="source-picker-all"><input type="checkbox" checked={all} disabled={disabled} onChange={e=>{setAll(e.target.checked);setOffset(0);}}/>{lang==='th'?'ค้นหาลูกค้าทุกราย':'Search all customers'}</label>}
 <select aria-label={type==='QUOTATION'?'Source Quotation (optional)':'Related Invoice No.'} disabled={disabled||loading} value={value} onChange={e=>onSelect(rows.find(row=>rowValue(row)===e.target.value)??null)}><option value="">{lang==='th'?'เลือกเอกสาร (ไม่บังคับ)':'Select a document (optional)'}</option>{value&&!rows.some(row=>rowValue(row)===value)&&<option value={value}>{currentLabel||value}</option>}{rows.map(row=><option key={row.id} value={rowValue(row)}>{row.documentNo} · {row.clientCompany} · {row.status}</option>)}</select>
 <span className="source-picker-pagination"><button type="button" className="button small" disabled={disabled||loading||offset===0} onClick={()=>setOffset(Math.max(0,offset-100))}>{lang==='th'?'ก่อนหน้า':'Previous'}</button><small aria-live="polite">{loading?(lang==='th'?'กำลังโหลด…':'Loading…'):error||rows.length?`${offset+1}–${offset+rows.length}`:(lang==='th'?'ไม่พบเอกสาร':'No documents found')}</small><button type="button" className="button small" disabled={disabled||loading||rows.length<100} onClick={()=>setOffset(offset+100)}>{lang==='th'?'ถัดไป':'Next'}</button>{error&&<button type="button" className="button small" onClick={()=>setRetry(n=>n+1)}>{lang==='th'?'ลองใหม่':'Retry'}</button>}</span></span>;
}
