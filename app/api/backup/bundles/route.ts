import {backupDigest} from '../../../../lib/backup-policy';
import {requireNoPendingViewAudits} from '../../../../lib/view-audit';
import {STORAGE_LIMITS} from '../../../../lib/storage-health';
import { storageHandler } from "../../../../db";
import { env } from "../../../../port/runtime";
import { asc, and, eq, getTableColumns, inArray, byteLength } from "../../../../db/query";
import { requireApiUser } from "../../../../lib/authorization";
import { getDb } from "../../../../db";
import { documents, documentRevisions, auditLogs, appUsers, documentSequences, withholdingRecords } from "../../../../db/schema";
import { createBackupArchive, type BackupTables } from "../../../../lib/backup-archive";
export const dynamic="force-dynamic";
const MAX_RECORDS=STORAGE_LIMITS.backupRecords,MAX_PLAN_BYTES=24*1024*1024;
type Row=Record<string,unknown>;
type Part={table:keyof BackupTables;rows:Row[]};
type Plan={id:string;owner:string;capturedAt:string;expiresAt:number;recordCount:number;userCount:number;adminCount:number;parts:Part[]};
const validId=(id:string)=>/^[0-9a-f-]{36}$/.test(id);
const key=(id:string)=>`backup-bundles/${id}/plan.json`;
function partition(table:keyof BackupTables,rows:Row[]):Part[] {
  const parts:Part[]=[];let group:Row[]=[],size=0;
  for(const row of rows){
    const estimate=Number(row.payloadBytes??row.detailBytes??0)*2+4096;
    if(estimate>(table==="withholding"?7:5)*1024*1024)throw new Error("A single backup record exceeds the safe part size");
    const max=table==="docs"||table==="revisions"?12:80;
    if(group.length && (group.length>=max || size+estimate>(table==="withholding"?7:5)*1024*1024)){parts.push({table,rows:group});group=[];size=0;}
    group.push(row);size+=estimate;
  }
  if(group.length)parts.push({table,rows:group});return parts;
}
async function handlePOST(request:Request) {
  const auth=await requireApiUser(request);if(!auth.ok)return auth.response;const user=auth.user;
  try{
    await requireNoPendingViewAudits();
    const db=getDb();
    const stats=await db.statistics();const c=stats.counts;
    const count={metadataEstimate:c.documents*2048+c.document_revisions*192+c.audit_logs*192+c.app_users*1024+c.document_sequences*512,n:Object.values(c).reduce((s,n)=>s+n,0)};
    if(count.metadataEstimate>MAX_PLAN_BYTES)throw new Error("Snapshot metadata exceeds the safe capture budget; use provider recovery");
    if(count.n>MAX_RECORDS)throw new Error("Bundle exceeds the 100,000-record supported snapshot limit; use provider recovery");
    const metadata={...getTableColumns(documents)};delete (metadata as Record<string,unknown>).payload;
    const [docs,revisions,logs,users,sequences,withholding]=await db.batch([
      db.select({...metadata,payloadBytes:byteLength(documents.payload)}).from(documents).orderBy(asc(documents.id)).limit(MAX_RECORDS+1),
      db.select({id:documentRevisions.id,payloadBytes:byteLength(documentRevisions.payload)}).from(documentRevisions).orderBy(asc(documentRevisions.id)).limit(MAX_RECORDS+1),
      db.select({id:auditLogs.id,detailBytes:byteLength(auditLogs.details)}).from(auditLogs).orderBy(asc(auditLogs.id)).limit(MAX_RECORDS+1),
      db.select().from(appUsers).orderBy(asc(appUsers.email)).limit(MAX_RECORDS+1),
      db.select().from(documentSequences).orderBy(asc(documentSequences.key)).limit(MAX_RECORDS+1),
      db.select().from(withholdingRecords).orderBy(asc(withholdingRecords.id)).limit(MAX_RECORDS+1),
    ]);
    const recordCount=docs.length+revisions.length+logs.length+users.length+sequences.length+withholding.length;
    if(recordCount>MAX_RECORDS)throw new Error("Snapshot grew beyond the supported limit; retry or use provider recovery");
    const snapshotId=crypto.randomUUID(),pointers:Row[]=[];
    for(const row of withholding){const bytes=new TextEncoder().encode(JSON.stringify(row)),snapshotKey=`backup-bundles/${snapshotId}/withholding/${row.id}.json`;await env.BUCKET.put(snapshotKey,bytes,{httpMetadata:{contentType:'application/json'}});pointers.push({id:row.id,payloadBytes:bytes.length,snapshotKey,bytes:bytes.length,sha256:await backupDigest(bytes)});}
    const parts=[...["QUOTATION","INVOICE","RECEIPT"].flatMap(type=>partition("docs",docs.filter(row=>row.documentType===type))),...partition("revisions",revisions),...partition("users",users),...partition("sequences",sequences),...partition("logs",logs),...partition("withholding",pointers)];
    if(!parts.length)parts.push({table:"docs",rows:[]});
    const plan:Plan={id:snapshotId,owner:user.userId,capturedAt:new Date().toISOString(),expiresAt:Date.now()+86400000,recordCount,userCount:users.length,adminCount:users.filter(row=>row.role==="ADMIN"&&row.active).length,parts};
    const bytes=new TextEncoder().encode(JSON.stringify(plan));if(bytes.length>MAX_PLAN_BYTES)throw new Error("Snapshot metadata exceeds the safe limit; use provider recovery");
    await env.BUCKET.put(key(plan.id),bytes,{httpMetadata:{contentType:"application/json"}});
    return Response.json({id:plan.id,partCount:parts.length,recordCount,userCount:plan.userCount,adminCount:plan.adminCount,capturedAt:plan.capturedAt,expiresAt:plan.expiresAt},{headers:{"Cache-Control":"no-store"}});
  }catch(error){const message=error instanceof Error?error.message:"Unable to capture backup snapshot";const status=message.includes("Queued activity")?409:/limit|exceeds|budget/i.test(message)?413:400;return Response.json({error:message},{status,headers:{"Cache-Control":"no-store"}});}
}
async function handleGET(request:Request) {
  const auth=await requireApiUser(request);if(!auth.ok)return auth.response;const user=auth.user;
  try{
    const params=new URL(request.url).searchParams,id=params.get("id")??"",index=Number(params.get("part"));
    if(!validId(id)||!Number.isInteger(index)||index<0)throw new Error("Invalid backup part");
    const object=await env.BUCKET.get(key(id));if(!object)throw new Error("Backup session unavailable");
    const plan=JSON.parse(new TextDecoder().decode(await object.arrayBuffer())) as Plan;
    if(plan.owner!==user.userId || plan.expiresAt<Date.now() || !plan.parts[index])throw new Error("Backup session expired or access denied");
    const tables:BackupTables={docs:[],revisions:[],logs:[],users:[],sequences:[],withholding:[]},part=plan.parts[index],db=getDb();
    if(part.table==="docs") {
      for(const pointer of part.rows){
        const [current]=await db.select().from(documents).where(eq(documents.id,String(pointer.id))).limit(1);
        let payload=current?.revision===pointer.revision?current.payload:null;
        if(!payload){const [history]=await db.select().from(documentRevisions).where(and(eq(documentRevisions.documentId,String(pointer.id)),eq(documentRevisions.revision,Number(pointer.revision)))).limit(1);payload=history?.payload??null;}
        if(!payload)throw new Error("Captured document revision is unavailable. Start a new backup; do not use an incomplete set.");
        const metadata={...pointer};delete metadata.payloadBytes;tables.docs.push({...metadata,payload});
      }
    }else if(part.table==="revisions"||part.table==="logs") {
      const table=part.table==="revisions"?documentRevisions:auditLogs;
      const rows=await db.select().from(table).where(inArray(table.id,part.rows.map(row=>String(row.id))));
      if(rows.length!==part.rows.length)throw new Error("Captured history is unavailable. Start a new backup.");
      const byId=new Map(rows.map(row=>[row.id,row]));tables[part.table]=part.rows.map(row=>byId.get(String(row.id))!);
    }else if(part.table==='withholding'){
      for(const pointer of part.rows){if(typeof pointer.snapshotKey!=='string'||!pointer.snapshotKey.startsWith(`backup-bundles/${id}/withholding/`)||Number(pointer.bytes)>3300000)throw Error('Invalid tax snapshot pointer');const object=await env.BUCKET.get(pointer.snapshotKey);if(!object)throw Error('Tax snapshot is missing');const bytes=new Uint8Array(await object.arrayBuffer());if(bytes.length!==pointer.bytes||await backupDigest(bytes)!==pointer.sha256)throw Error('Tax snapshot checksum failed');tables.withholding!.push(JSON.parse(new TextDecoder().decode(bytes)));}
    }else tables[part.table]=part.rows;
    const bytes=await createBackupArchive(tables,{id:plan.id,partIndex:index,partCount:plan.parts.length,capturedAt:plan.capturedAt,recordCount:plan.recordCount,userCount:plan.userCount,adminCount:plan.adminCount});
    return new Response(bytes,{headers:{"Content-Type":"application/zip","Content-Disposition":`attachment; filename="optima-${id}-part-${String(index+1).padStart(4,"0")}-of-${plan.parts.length}.zip"`,"Cache-Control":"no-store"}});
  }catch(error){return Response.json({error:error instanceof Error?error.message:"Unable to export backup part"},{status:400});}
}
async function handleDELETE(request:Request) {
  const auth=await requireApiUser(request);if(!auth.ok)return auth.response;const user=auth.user;
  const id=new URL(request.url).searchParams.get("id")??"";if(!validId(id))return Response.json({error:"Invalid backup session"},{status:400});
  const object=await env.BUCKET.get(key(id));if(object){const plan=JSON.parse(new TextDecoder().decode(await object.arrayBuffer())) as Plan;if(plan.owner!==user.userId)return Response.json({error:"Access denied"},{status:403});for(const part of plan.parts)if(part.table==='withholding')for(const row of part.rows)if(typeof row.snapshotKey==='string'&&row.snapshotKey.startsWith(`backup-bundles/${id}/withholding/`))await env.BUCKET.delete(row.snapshotKey);await env.BUCKET.delete(key(id));}
  return Response.json({deleted:true});
}

export const POST = storageHandler(handlePOST);
export const GET = storageHandler(handleGET);
export const DELETE = storageHandler(handleDELETE);
