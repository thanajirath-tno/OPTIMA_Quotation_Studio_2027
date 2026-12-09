"use client";
import { useState } from "react";
import { fetchWithAuth, parseApiBody } from "../lib/api-read";
type Bundle={id:string;partCount:number;recordCount:number};
function saveFile(blob:Blob,name:string){const url=URL.createObjectURL(blob),link=document.createElement("a");link.href=url;link.download=name;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
export default function BackupDownload({ lang }: {lang:"th"|"en"}) {
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[bundle,setBundle]=useState<Bundle|null>(null),[downloaded,setDownloaded]=useState<number[]>([]);
  const download=async()=>{
    if(busy)return;setBusy(true);setError("");
    try {
      const response=await fetchWithAuth("/api/backup");
      if(response.status===413){
        const plan=await fetchWithAuth("/api/backup/bundles",{method:"POST"});const data=await parseApiBody<Bundle & {error?:string}>(plan);
        if(!plan.ok)throw new Error(data.error||"Unable to create multi-part backup");setBundle(data);setDownloaded([]);return;
      }
      if(!response.ok){const data=await parseApiBody<{error?:string}>(response);throw new Error(data.error||"Unable to create backup");}
      const blob=await response.blob();if(!blob.size)throw new Error("Backup is empty");saveFile(blob,`optima-complete-backup-${new Date().toISOString().slice(0,10)}.zip`);
    } catch(error){setError(error instanceof Error?error.message:"Unable to create backup");}finally{setBusy(false);}
  };
  const part=async(index:number)=>{
    if(busy||!bundle)return;setBusy(true);setError("");
    try{const response=await fetchWithAuth(`/api/backup/bundles?id=${bundle.id}&part=${index}`);if(!response.ok){const data=await parseApiBody<{error?:string}>(response);throw new Error(data.error||"Unable to download part");}saveFile(await response.blob(),`optima-${bundle.id}-part-${String(index+1).padStart(4,"0")}-of-${bundle.partCount}.zip`);setDownloaded(values=>[...new Set([...values,index])]);}catch(error){setError(error instanceof Error?error.message:"Download failed");}finally{setBusy(false);}
  };
  const discard=async()=>{if(!bundle||busy)return;setBusy(true);try{const response=await fetchWithAuth(`/api/backup/bundles?id=${bundle.id}`,{method:"DELETE"});if(!response.ok)throw new Error("Unable to close backup session");setBundle(null);setDownloaded([]);}catch(error){setError(error instanceof Error?error.message:"Unable to close session");}finally{setBusy(false);}};
  return <span><button type="button" className="button" disabled={busy||Boolean(bundle)} onClick={download}>{busy?(lang==="th"?"กำลังสร้างข้อมูลสำรอง…":"Preparing backup…"):(lang==="th"?"สำรองข้อมูลครบชุด":"Complete backup ZIP")}</button>{bundle&&<section className="backup-parts" aria-label="Multi-part backup"><strong>{lang==="th"?`ข้อมูล ${bundle.recordCount.toLocaleString()} รายการ แบ่งเป็น ${bundle.partCount} ไฟล์`:`${bundle.recordCount.toLocaleString()} records across ${bundle.partCount} files`}</strong><p>{lang==="th"?"ดาวน์โหลดให้ครบทุกส่วนและเก็บรวมกัน จาก snapshot เดียวกัน ใช้งานได้ 24 ชั่วโมง ตรวจว่าบราวเซอร์บันทึกไฟล์ครบก่อนปิดชุดนี้":"Download every part and keep the files together. All parts use one snapshot, available for 24 hours. Verify the browser saved every file before closing this session."}</p><div>{Array.from({length:bundle.partCount},(_,index)=><button type="button" className="button" key={index} disabled={busy} onClick={()=>part(index)}>{lang==="th"?"ส่วน":"Part"} {index+1}/{bundle.partCount}{downloaded.includes(index)?" ✓":""}</button>)}</div><small>{lang==="th"?"✓ หมายถึงเริ่มดาวน์โหลดแล้ว ไม่ยืนยันว่าไฟล์ถูกบันทึกลงเครื่อง":"✓ means download initiated, not proof the file was saved."}</small><button type="button" className="button" disabled={busy} onClick={discard}>{lang==="th"?"ปิดและล้าง snapshot ชั่วคราว":"Close and delete temporary snapshot"}</button></section>}{error&&<span role="alert" className="backup-error">{error}</span>}</span>;
}
