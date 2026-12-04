"use client";
import SiteGate from './site-gate';
export default function ErrorPage({reset}:{reset:()=>void}){return <SiteGate title="เปิดหน้าทำงานไม่สำเร็จ" message="กรุณาลองใหม่ ข้อมูลที่บันทึกไว้ยังคงอยู่" english="The workspace could not be loaded. Your saved records remain protected."><button type="button" className="button primary" onClick={reset}>ลองใหม่ / Retry</button></SiteGate>;}
