import {env,waitUntil} from '../port/runtime';
import {getDb,storageHandler} from '../db';
import {auditLogs,type AuditRow} from '../db/schema';
import {eq} from '../db/query';
import {validateBackupRows} from './backup-validation';
import {getActiveFirestoreToken,runWithFirestoreToken} from './firestore-context';
export const VIEW_AUDIT_PREFIX='pending-view-audit/';
const validKey=(value:string)=>/^pending-view-audit\/[0-9a-f-]{36}\.json$/.test(value);
const commitEvents=storageHandler(async(_request:Request,events:AuditRow[])=>{
 for(const event of events){validateBackupRows([],[],[event]);const [existing]=await getDb().select().from(auditLogs).where(eq(auditLogs.id,event.id)).limit(1);if(!existing)await getDb().insert(auditLogs).values(event);}
 return new Response(null,{status:204});
});
async function persist(events:AuditRow[],keys:string[]){const response=await commitEvents(new Request('https://internal/view-audit',{method:'POST'}),events);if(!response.ok)throw Error('View audit write deferred: '+response.status);await env.BUCKET.delete(keys);}
export function recordViewInBackground(event:AuditRow){
 const token=getActiveFirestoreToken();
 waitUntil(runWithFirestoreToken(token,async()=>{const key=VIEW_AUDIT_PREFIX+event.id+'.json';await env.BUCKET.put(key,JSON.stringify(event),{httpMetadata:{contentType:'application/json'}});await persist([event],[key]);}).catch(error=>console.error('OPTIMA_VIEW_AUDIT_QUEUED',event.id,error)));
}
export async function pendingViewAudits(){const entries=await env.BUCKET.list({prefix:VIEW_AUDIT_PREFIX,limit:1000});return {count:entries.objects.length,more:entries.truncated};}
export async function retryViewAudits(){
 const entries=await env.BUCKET.list({prefix:VIEW_AUDIT_PREFIX,limit:25}),events:AuditRow[]=[],keys:string[]=[];
 for(const entry of entries.objects){if(!validKey(entry.key))throw Error('Invalid queued activity key');const object=await env.BUCKET.get(entry.key);if(!object)continue;const event=await object.json<AuditRow>();if(entry.key!==VIEW_AUDIT_PREFIX+event.id+'.json')throw Error('Activity ID mismatch');validateBackupRows([],[],[event]);events.push(event);keys.push(entry.key);}
 if(events.length)await persist(events,keys);return {processed:events.length,...await pendingViewAudits()};
}
export async function requireNoPendingViewAudits(){const entries=await env.BUCKET.list({prefix:VIEW_AUDIT_PREFIX,limit:1});if(entries.objects.length)throw Error('Queued activity must be retried in Settings > Storage health before creating a complete backup. กรุณาบันทึกประวัติที่รอดำเนินการใน Settings ก่อนสำรองข้อมูล');}
