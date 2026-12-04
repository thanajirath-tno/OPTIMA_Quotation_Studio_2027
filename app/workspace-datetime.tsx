"use client";
import { useEffect, useMemo, useState } from "react";
import { CalendarDays, Clock3 } from "lucide-react";

/** One shared clock, independent of document dates and the device timezone. */
export default function WorkspaceDateTime({lang}:{lang:"th"|"en"}) {
  const [now,setNow] = useState<Date|null>(null);
  const formats=useMemo(()=>({
    time:new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Bangkok",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}),
    date:new Intl.DateTimeFormat(lang==="th"?"th-TH":"en-GB",{timeZone:"Asia/Bangkok",weekday:lang==="th"?"narrow":"short",day:"2-digit",month:"2-digit",year:"numeric"}),
  }),[lang]);
  useEffect(()=>{
    const tick=()=>setNow(new Date());
    tick();
    const timer=window.setInterval(tick,1000);
    document.addEventListener("visibilitychange",tick);
    return ()=>{window.clearInterval(timer);document.removeEventListener("visibilitychange",tick);};
  },[]);
  const label=lang==="th"?"วันที่และเวลาไทย (UTC+7)":"Thailand date and time (UTC+7)";
  return <aside className="workspace-datetime" aria-label={label} title={label}>
    <div className="workspace-clock"><Clock3 aria-hidden="true"/><time dateTime={now?.toISOString()}>{now?formats.time.format(now):"--:--:--"}</time><small>{lang==="th"?"เวลาไทย":"BKK"}</small></div>
    <div className="workspace-calendar"><CalendarDays aria-hidden="true"/><time dateTime={now?.toISOString()}>{now?formats.date.format(now):"—"}</time></div>
  </aside>;
}
