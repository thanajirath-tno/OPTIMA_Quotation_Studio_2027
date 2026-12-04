export type ActivityFilters={q:string;action:string;user:string;from:string;to:string};
export const emptyActivityFilters:ActivityFilters={q:"",action:"",user:"",from:"",to:""};
export function activityPredicate(params:URLSearchParams) {
  const q=(params.get('q')??'').trim().toLowerCase(),action=params.get('action')??'',user=(params.get('user')??'').trim().toLowerCase(),from=params.get('from')??'',to=params.get('to')??'';
  for(const date of [from,to]) if(date&&(!/^\d{4}-\d{2}-\d{2}$/.test(date)||new Date(date).toISOString().slice(0,10)!==date)) throw Error('Invalid activity date');
  if(from&&to&&from>to)throw Error('Start date must not follow end date');
  return (row:Record<string,unknown>)=>{
    const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(String(row.createdAt)));
    return (!q||[row.documentNo,row.details].some(v=>String(v??'').toLowerCase().includes(q)))&&(!action||row.action===action)&&(!user||String(row.actorEmail??'').toLowerCase().includes(user))&&(!from||date>=from)&&(!to||date<=to);
  };
}
