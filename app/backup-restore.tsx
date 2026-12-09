"use client";
import { useEffect, useRef, useState } from "react";
import { inspectBackupSet } from "../lib/backup-set";
import { fetchWithAuth, parseApiBody } from "../lib/api-read";
export default function BackupRestore({lang,onComplete}:{lang:"th"|"en";onComplete:()=>Promise<void>}) {
  const [files,setFiles]=useState<File[]>([]),[busy,setBusy]=useState(false),[status,setStatus]=useState("");
  const stopped=useRef(false);
  useEffect(()=>{stopped.current=false;return()=>{stopped.current=true;};},[]);
  useEffect(()=>{if(!busy)return;const leaving=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue="";};window.addEventListener("beforeunload",leaving);return()=>window.removeEventListener("beforeunload",leaving);},[busy]);
  const restore=async()=>{
    if(busy||!files.length)return;setBusy(true);stopped.current=false;let completed=0;let recoveryId="";
    try{
      setStatus(lang==="th"?"กำลังตรวจไฟล์ทุกส่วนก่อนเริ่ม":"Checking every file before starting");
      const ordered=await inspectBackupSet(files),users=ordered.reduce((sum,entry)=>sum+entry.users,0),admins=ordered.reduce((sum,entry)=>sum+entry.admins,0);
      const message=lang==="th"?`กู้คืน ${ordered.length} ส่วน และสิทธิ์ผู้ใช้ ${users} รายการ (Admin ${admins} คน)?\nข้อมูลปัจจุบันจะไม่ถูกเขียนทับ แต่แต่ละส่วนบันทึกแยกกัน หากหยุดระหว่างทาง ส่วนที่สำเร็จยังคงอยู่ เลือกชุดเดิมครบทุกไฟล์เพื่อทำต่อได้`:`Restore ${ordered.length} parts and ${users} user access records (${admins} active administrators)?\nExisting records will not be overwritten. Each part commits separately. A failure does not undo completed parts; reselect this complete set to resume safely.`;
      if(!window.confirm(message)){setStatus(lang==="th"?"ยกเลิกก่อนกู้คืน ไม่มีข้อมูลถูกเขียน":"Cancelled before restore; no data written");return;}
      const lock=await fetchWithAuth('/api/recovery',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'begin'})});const locked=await parseApiBody<{error?:string;recovery?:{id:string}}>(lock);if(!lock.ok||!locked.recovery?.id)throw new Error(locked.error||'Unable to pause writes for recovery');recoveryId=locked.recovery.id;
      for(const entry of ordered){
        if(stopped.current)throw new Error("Restore stopped; completed parts remain");
        setStatus(lang==="th"?`กำลังกู้คืนส่วน ${completed+1}/${ordered.length}`:`Restoring part ${completed+1}/${ordered.length}`);
        const preview=await fetchWithAuth('/api/backup?preview=1',{method:'POST',body:entry.file});const plan=await parseApiBody<{error?:string;warnings?:string[]}>(preview);if(!preview.ok)throw new Error(plan.error||'Preview failed');
        if(plan.warnings?.length && !window.confirm(plan.warnings.join('\n')))throw new Error('Restore stopped after reviewing legacy warnings');
        if(stopped.current)throw new Error("Restore stopped; completed parts remain");
        const response=await fetchWithAuth('/api/backup',{method:'POST',body:entry.file});const result=await parseApiBody<{error?:string}>(response);if(!response.ok)throw new Error(result.error||'Restore failed');completed++;
      }
      if(stopped.current)throw new Error("Restore stopped; completed parts remain");
      const finish=await fetchWithAuth('/api/recovery',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'finish',id:recoveryId,reviewed:true})});if(!finish.ok){const result=await parseApiBody<{error?:string}>(finish);throw new Error(result.error||'Recovery verification failed');}
      await onComplete();setFiles([]);setStatus(lang==="th"?`กู้คืนครบ ${completed} ส่วนแล้ว กรุณาตรวจเอกสารและ PDF ตามคู่มือ`:`All ${completed} parts restored. Verify documents and PDFs using the recovery guide.`);
    }catch(error){setStatus(`${completed}/${files.length} ${lang==="th"?"ส่วนสำเร็จ — เลือกไฟล์ครบชุดเดิมเพื่อทำต่อ":"parts completed — reselect the same complete set to resume"}. ${(error instanceof Error?error.message:'Restore failed')+(recoveryId?(lang==='th'?' โหมดกู้คืนยังเปิดอยู่ ให้ทำชุดเดิมต่อหรือตรวจผ่าน Storage health ก่อนเปิดการบันทึก':' Recovery remains active. Resume this set or review Storage health before reopening writes.'):'')}`);}finally{setBusy(false);}
  };
  return <div className="backup-restore-box"><input type="file" multiple accept=".zip" disabled={busy} aria-label={lang==="th"?"เลือกไฟล์สำรองครบทุกส่วน":"Select every backup ZIP part"} onChange={event=>{setFiles(Array.from(event.target.files??[]));setStatus('');}}/><div className="backup-restore-actions"><button type="button" className="button" disabled={busy||!files.length} onClick={restore}>{lang==="th"?"ตรวจและกู้คืนชุดข้อมูล":"Validate and restore backup set"}</button>{busy&&<button type="button" className="button danger" onClick={()=>{stopped.current=true;}}>{lang==="th"?"หยุดหลังส่วนที่กำลังทำ":"Stop after current part"}</button>}</div><p role="status" className={status?"settings-status":undefined}>{status}</p></div>;
}
