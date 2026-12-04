"use client";
import BackupRestore from "./backup-restore";
import BackupDownload from "./backup-download";
import { useEffect, useRef, useState } from "react";
import { Pencil, Search, ShieldCheck, Users } from "lucide-react";
import { readApiJson } from "../lib/api-read";
type UserEntry = { email: string; role: "USER" | "ADMIN"; active: boolean; protected?: boolean };
export default function AccessManager({lang, email: currentEmail = "", onDirty,section="all"}:{section?:"all"|"users"|"backup";lang:"th"|"en";email?:string;onDirty?:(dirty:boolean)=>void}) {
  const th = lang === "th";
  const [users,setUsers] = useState<UserEntry[]>([]), [email,setEmail] = useState(""), [role,setRole] = useState<UserEntry['role']>("USER");
  const [query,setQuery] = useState(""), [editing,setEditing] = useState<UserEntry|null>(null), [busy,setBusy] = useState(false), [loading,setLoading] = useState(true);
  const [status,setStatus] = useState(""), [error,setError] = useState(""), [loadError,setLoadError] = useState("");
  const generation = useRef(0), mounted = useRef(true), editRole = useRef<HTMLSelectElement|null>(null);
  const original = users.find(u=>u.email===editing?.email);
  const dirty = !!email.trim() || !!editing && (editing.role!==original?.role || editing.active!==original?.active);
  useEffect(()=>{onDirty?.(dirty);},[dirty,onDirty]);
  useEffect(()=>{if(editing) editRole.current?.focus();},[editing?.email]);
  async function load() {
    const id = ++generation.current; setLoading(true); setLoadError("");
    try {
      const {response,data} = await readApiJson<{users?:UserEntry[];error?:string}>("/api/users");
      if(!response.ok || !Array.isArray(data.users) || !data.users.every(u=>typeof u.email==="string" && ["USER","ADMIN"].includes(u.role) && typeof u.active==="boolean")) throw Error(data.error || (th?"โหลดรายชื่อผู้ใช้ไม่สำเร็จ":"Unable to load users"));
      if(mounted.current && id===generation.current) setUsers(data.users);
    } catch(e) {if(mounted.current && id===generation.current) setLoadError(e instanceof Error?e.message:"Unable to load users");}
    finally {if(mounted.current && id===generation.current) setLoading(false);}
  }
  useEffect(()=>{mounted.current=true; void load(); return ()=>{mounted.current=false;generation.current++;};},[]);
  const protectedUser = (u:UserEntry)=>!!u.protected || u.email.toLowerCase()===currentEmail.toLowerCase();
  function cancel(){const targetEmail=editing?.email;setEditing(null);setError("");requestAnimationFrame(()=>{if(mounted.current&&targetEmail)Array.from(document.querySelectorAll<HTMLElement>(".access-row")).find(row=>row.getAttribute("aria-label")===targetEmail)?.querySelector<HTMLButtonElement>(".access-edit-button")?.focus();});}
  async function save(entry:UserEntry, adding=false) {
    if(busy || loading || loadError) return;
    const normalized = entry.email.trim().toLowerCase();
    if(adding && users.some(u=>u.email.toLowerCase()===normalized)){setError(th?"อีเมลนี้มีอยู่แล้ว กรุณาใช้ปุ่มแก้ไขที่รายการผู้ใช้":"This email already exists. Use Edit on its user entry.");return;}
    setBusy(true);setError("");setStatus("");
    try {
      const r=await fetch("/api/users",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:normalized,role:entry.role,active:entry.active})});
      const data=await r.json() as {error?:string};if(!r.ok)throw Error(data.error || "Unable to save access");
      // The successful write is authoritative. A separate list refresh must not report it as a failed save.
      if(!mounted.current)return;
      setUsers(previous=>[...previous.filter(u=>u.email!==normalized),{email:normalized,role:entry.role,active:entry.active}].sort((a,b)=>a.email.localeCompare(b.email)));
      if(adding){setEmail("");setRole("USER");}else cancel();
      setStatus((th?"บันทึกสิทธิ์แล้ว: ":"Access saved: ")+normalized);
    }catch(e){if(mounted.current)setError(e instanceof Error?e.message:"Unable to save access");}
    finally{if(mounted.current)setBusy(false);}
  }
  const visible=users.filter(u=>u.email.toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="access-manager">
    <section hidden={section==="backup"} className="panel form-section access-panel" aria-busy={loading || busy}>
      <div className="section-heading"><div className="section-heading-icon"><Users/></div><div><h2>{th?"ผู้ใช้และสิทธิ์การใช้งาน":"Users and access"}</h2><p>{th?"จัดการผู้ใช้และแก้ไขสิทธิ์ได้จากแต่ละรายการ":"Manage users and edit access directly in each entry."}</p></div><span className="access-count">{users.length} {th?"ผู้ใช้":"users"}</span></div>
      <div className="access-roles"><p><strong>USER</strong> · {th?"จัดการเอกสารและการตั้งค่าส่วนตัว":"Documents and personal settings"}</p><p><ShieldCheck/><strong>ADMIN</strong> · {th?"รวมถึงจัดการผู้ใช้ บริษัท ประวัติ และสำรองข้อมูล":"Also manages users, company settings, activity and backups"}</p></div>
      <form className="access-add" onSubmit={e=>{e.preventDefault();void save({email,role,active:true},true);}}>
        <label className="field"><span>{th?"อีเมลผู้ใช้ใหม่":"New user email"}</span><input aria-label={th?"อีเมลผู้ใช้ใหม่":"New user email"} type="email" maxLength={254} required autoComplete="off" value={email} disabled={busy || !!editing} onChange={e=>setEmail(e.target.value)}/></label>
        <label className="field"><span>{th?"สิทธิ์เริ่มต้น":"Initial role"}</span><select aria-label={th?"สิทธิ์เริ่มต้น":"Initial role"} value={role} disabled={busy || !!editing} onChange={e=>setRole(e.target.value as UserEntry['role'])}><option>USER</option><option>ADMIN</option></select></label>
        <button className="button primary" disabled={busy || loading || !!loadError || !!editing}>{th?"เพิ่มผู้ใช้":"Add user"}</button>
      </form>
      <div className="access-toolbar"><label className="access-search"><Search/><span className="sr-only">{th?"ค้นหาผู้ใช้":"Search users"}</span><input type="search" placeholder={th?"ค้นหาด้วยอีเมล":"Search by email"} value={query} disabled={!!editing || busy} onChange={e=>setQuery(e.target.value)}/></label><span>{th?"แสดง":"Showing"} {visible.length} / {users.length}</span><button type="button" className="button" disabled={busy || loading || dirty || !!editing} onClick={()=>void load()}>{th?"โหลดรายชื่อใหม่":"Refresh users"}</button></div>
      {loading && <p role="status">{th?"กำลังโหลดผู้ใช้…":"Loading users…"}</p>}
      {loadError && <p className="access-error" role="alert">{loadError} <button className="button" disabled={busy || loading || !!editing} onClick={()=>void load()}>{th?"ลองใหม่":"Retry"}</button></p>}
      {error && <p className="access-error" role="alert">{error}</p>}{status && <p className="access-success" role="status">{status}</p>}
      <div className="access-list">{visible.map(u=><article className={`access-row ${editing?.email===u.email?"is-editing":""}`} key={u.email} aria-label={u.email}>
        <div className="access-identity"><span className="access-avatar" aria-hidden="true">{u.email[0].toUpperCase()}</span><div><strong>{u.email}</strong>{protectedUser(u)&&<small>{u.protected?(th?"ผู้ดูแลระบบหลัก — ไม่สามารถแก้ไขได้":"Protected administrator"):(th?"บัญชีของคุณ — คงสิทธิ์ผู้ดูแลระบบ":"Your account — administrator access retained")}</small>}</div></div>
        {editing?.email===u.email?<form className="access-edit" onSubmit={e=>{e.preventDefault();void save(editing);}}><label className="field"><span>{th?"สิทธิ์":"Role"}</span><select ref={editRole} aria-label={th?"แก้ไขสิทธิ์":"Edit role"} value={editing.role} disabled={busy} onChange={e=>setEditing({...editing,role:e.target.value as UserEntry['role']})}><option>USER</option><option>ADMIN</option></select></label><label className="field"><span>{th?"สถานะ":"Status"}</span><select aria-label={th?"แก้ไขสถานะ":"Edit status"} value={String(editing.active)} disabled={busy} onChange={e=>setEditing({...editing,active:e.target.value==="true"})}><option value="true">{th?"เปิดใช้งาน":"Active"}</option><option value="false">{th?"ปิดใช้งาน":"Disabled"}</option></select></label><div className="access-edit-actions"><button type="button" className="button" disabled={busy} onClick={cancel}>{th?"ยกเลิก":"Cancel"}</button><button className="button primary" disabled={busy || !dirty}>{busy?(th?"กำลังบันทึก…":"Saving…"):(th?"บันทึกสิทธิ์":"Save access")}</button></div></form>:<><span className={`access-role ${u.role.toLowerCase()}`}>{u.role}</span><span className={`access-state ${u.active?"enabled":"disabled"}`}>{u.active?(th?"เปิดใช้งาน":"Active"):(th?"ปิดใช้งาน":"Disabled")}</span><button className="button access-edit-button" disabled={busy || loading || !!loadError || !!editing || !!email.trim() || protectedUser(u)} onClick={()=>{setEditing({...u});setStatus("");setError("");}} aria-label={(th?"แก้ไข ":"Edit ")+u.email}><Pencil/><span>{th?"แก้ไข":"Edit"}</span></button></>}
      </article>)}</div>
      {!loading&&!loadError&&!visible.length&&<p className="access-empty">{query?(th?"ไม่พบอีเมลที่ค้นหา":"No users match this email."):(th?"ยังไม่มีผู้ใช้":"No users yet.")}</p>}
    </section>
    <section hidden={section==="users"} id="settings-4" className="panel form-section"><h2>{th?"สำรองและกู้คืนข้อมูล":"Backup and restore"}</h2><BackupDownload lang={lang}/><p>{th?"รวมเอกสาร ประวัติการแก้ไข กิจกรรม ลายเซ็น สิทธิ์ผู้ใช้ และเลขลำดับเดิม รองรับ ZIP 32 MB ข้อมูลหลังคลาย 48 MB ข้อมูลตาราง 8 MB และรวม 1,000 รายการต่อไฟล์ หากมากกว่านี้ ระบบแบ่งเป็นหลายไฟล์จาก snapshot เดียวกัน":"Includes documents, revisions, activity logs, signatures, user access and legacy sequences. Single-part limits (larger datasets automatically use a snapshot bundle): 32 MB ZIP, 48 MB expanded, 8 MB table data and 1,000 total records. Oversized exports stop before download; history is never deleted."}</p><a href="/docs/OPERATIONS_AND_RECOVERY.md" target="_blank" rel="noreferrer">{th?"คู่มือปฏิบัติงานและกู้คืนระบบ":"Operations and recovery guide"}</a><BackupRestore lang={lang} onComplete={load}/></section>
  </section>;
}
