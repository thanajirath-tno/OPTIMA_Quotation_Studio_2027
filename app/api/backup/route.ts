import {validateWhtRows} from '../../../lib/withholding';
import {requireNoPendingViewAudits} from '../../../lib/view-audit';
import {validDirectory} from '../../../lib/business-directory';
import {validDocumentDefaults,validCompanySettings} from '../../../lib/settings';
import {validIssuerProfile} from '../../../lib/issuer-profile';
import { storageHandler } from "../../../db";
import { validSignatureImage } from "../../../lib/signature-image";
import { env } from "../../../port/runtime";
import { and, asc, eq, inArray, or, computed } from "../../../db/query";
import { unzipSync, strFromU8 } from "fflate";
import { createBackupArchive } from "../../../lib/backup-archive";
import { BOOTSTRAP_ADMIN, normalizedEmail, requireApiUser } from "../../../lib/authorization";
import { getDb } from "../../../db";
import { documents, documentRevisions, auditLogs, appUsers, documentSequences, withholdingRecords } from "../../../db/schema";
import { BACKUP_FORMAT, LEGACY_BACKUP_FORMAT, BACKUP_LIMITS, SIGNATURE_KEY, checkBackupRecords, boundedRequestBytes, backupDigest } from "../../../lib/backup-policy";
import { validateBackupRows, sameStoredRecord } from "../../../lib/backup-validation";
import { validateRestorePayments } from "../../../lib/restore-payments";
export const dynamic = "force-dynamic";
const FORMAT = BACKUP_FORMAT;
const SIGNATURE = SIGNATURE_KEY;
async function handleGET(request: Request) {
  const auth = await requireApiUser(request);
  if (!auth.ok) return auth.response;
  try {
    await requireNoPendingViewAudits();
    const db = getDb();
    // Check narrow metadata before loading payloads. Then capture all five
    // tables together, so access changes and document changes cannot produce
    // a mixed-time backup. Nothing is streamed to the client before validation.
    const stats = await db.statistics();
    const counts = {docs:stats.counts.documents,revisions:stats.counts.document_revisions,logs:stats.counts.audit_logs,users:stats.counts.app_users,sequences:stats.counts.document_sequences,payloadBytes:stats.payloadBytes};
    checkBackupRecords(counts.docs+counts.revisions+counts.logs+counts.users+counts.sequences+(stats.counts.withholding_records??0));
    if (counts.payloadBytes > 8*1024*1024) throw new Error("Structured backup data exceeds the shared 8 MB safe restore limit. A staged administrator recovery is required.");
    const [docs,revisions,logs,users,sequences,withholding] = await db.batch([
      db.select().from(documents).orderBy(asc(documents.id)).limit(BACKUP_LIMITS.records+1),
      db.select().from(documentRevisions).orderBy(asc(documentRevisions.id)).limit(BACKUP_LIMITS.records+1),
      db.select().from(auditLogs).orderBy(asc(auditLogs.id)).limit(BACKUP_LIMITS.records+1),
      db.select().from(appUsers).orderBy(asc(appUsers.email)).limit(BACKUP_LIMITS.records+1),
      db.select().from(documentSequences).orderBy(asc(documentSequences.key)).limit(BACKUP_LIMITS.records+1),
      db.select().from(withholdingRecords).orderBy(asc(withholdingRecords.id)).limit(BACKUP_LIMITS.records+1),
    ]);
    checkBackupRecords(docs.length+revisions.length+logs.length+users.length+sequences.length+withholding.length);
    validateBackupRows(docs,revisions,logs);
    const bytes=await createBackupArchive({docs,revisions,logs,users,sequences,withholding});
    return new Response(bytes,{headers:{"Content-Type":"application/zip","Content-Disposition":`attachment; filename="optima-complete-backup-${new Date().toISOString().slice(0,10)}.zip"`,"Cache-Control":"no-store"}});
  } catch(error) {const message=error instanceof Error?error.message:"Unable to export backup";const status=message.startsWith("Queued activity")?409:/limit|exceeds|too large/i.test(message)?413:500;return Response.json({error:message},{status,headers:{"Cache-Control":"no-store"}});}
}
async function handlePOST(request: Request) {
  const auth = await requireApiUser(request);
  if (!auth.ok) return auth.response;
  const user = auth.user;
  try {
    const bytes = await boundedRequestBytes(request);
    let expanded = 0, count = 0;
    const files = unzipSync(bytes,{ filter(file) { expanded += file.originalSize; count++; if (expanded > BACKUP_LIMITS.expandedBytes || count > BACKUP_LIMITS.entries) throw new Error("Backup is too large to restore in one request"); return true; } });
    const manifest = JSON.parse(strFromU8(files["manifest.json"] ?? new Uint8Array()));
    if (![FORMAT,LEGACY_BACKUP_FORMAT].includes(manifest.format)) throw new Error("Invalid backup format");
    if (manifest.format===FORMAT) {
      if (!manifest.entries || typeof manifest.entries!=="object") throw new Error("Missing backup checksums");
      const names=Object.keys(files).filter(name=>name!=="manifest.json");
      if(names.length!==Object.keys(manifest.entries).length) throw new Error("Backup entry set does not match manifest");
      for(const name of names) {const entry=manifest.entries[name];if(!entry || entry.bytes!==files[name].length || entry.sha256!==await backupDigest(files[name])) throw new Error(`Backup checksum failed: ${name}`);}
      for(const name of ["documents.jsonl","revisions.jsonl","audit.jsonl","users.jsonl","sequences.jsonl"]) if(!files[name]) throw new Error(`Missing backup table: ${name}`);
      if(manifest.accessScope?.bootstrapAdmin!==BOOTSTRAP_ADMIN) throw new Error("Backup bootstrap administrator does not match this application");
    }
    const known=new Set(["manifest.json","documents.jsonl","revisions.jsonl","audit.jsonl","users.jsonl","sequences.jsonl","withholding.jsonl"]);
    for(const name of Object.keys(files)) if(!known.has(name) && !/^signatures\/[0-9a-f-]{36}\.(png|jpeg|webp)$/.test(name)) throw new Error("Unexpected backup entry");
    const structured=Object.entries(files).filter(([name])=>name.endsWith(".jsonl")).reduce((sum,[,value])=>sum+value.length,0);
    if(structured>8*1024*1024) throw new Error("Structured backup data exceeds the shared 8 MB safe restore limit");
    const read = (name: string) => strFromU8(files[name] ?? new Uint8Array()).split("\n").filter(Boolean).map(line => JSON.parse(line) as Record<string,unknown>);
    const docs = read("documents.jsonl"), revisions = read("revisions.jsonl"), logs = read("audit.jsonl"), users=read("users.jsonl"), sequences=read("sequences.jsonl"),withholding=read("withholding.jsonl");validateWhtRows(withholding);if(manifest.counts?.withholding!==undefined&&manifest.counts.withholding!==withholding.length)throw Error("Withholding count mismatch");
    checkBackupRecords(docs.length+revisions.length+logs.length+users.length+sequences.length+withholding.length);
    if(manifest.format===FORMAT) for(const [key,rows] of Object.entries({documents:docs,revisions,logs,users,sequences})) if(manifest.counts?.[key]!==rows.length) throw new Error("Backup record count does not match manifest");
    validateBackupRows(docs,revisions,logs);
    const dbForRead=getDb();
    const currentWithholding=withholding.length?await dbForRead.select().from(withholdingRecords):[];
    for(const row of withholding){const p=JSON.parse(String(row.payload));const old=currentWithholding.find(r=>r.id===row.id||(p.direction==='OUTGOING'&&p.number&&JSON.parse(r.payload).number===p.number));if(old&&!sameStoredRecord(old,row))throw Error('Withholding restore conflicts with current data');}
    for(const row of withholding){const p=JSON.parse(String(row.payload));if(p.direction==='INCOMING'&&p.sourceId&&!docs.some(d=>d.id===p.sourceId)){const [parent]=await dbForRead.select().from(documents).where(eq(documents.id,p.sourceId)).limit(1);if(!parent)throw Error('Incoming certificate source is missing; restore sales documents first');}}
    const missingWithholding=withholding.filter(row=>!currentWithholding.some(r=>r.id===row.id));
    const ids=[...new Set([...docs.map(row=>String(row.id)),...revisions.map(row=>String(row.documentId)),...docs.map(row=>String(JSON.parse(String(row.payload)).relatedQuotationId??"")).filter(Boolean)])];
    const numbers=[...new Set([...docs.map(row=>String(row.documentNo)),...docs.map(row=>String(JSON.parse(String(row.payload)).relatedInvoiceNo??"").trim()).filter(Boolean)])];
    const currentDocs:Array<typeof documents.$inferSelect>=[];
    for(let offset=0;offset<Math.max(ids.length,numbers.length);offset+=40){
      const filter=or(ids.slice(offset,offset+40).length?inArray(documents.id,ids.slice(offset,offset+40)):undefined,numbers.slice(offset,offset+40).length?inArray(documents.documentNo,numbers.slice(offset,offset+40)):undefined);
      const matches=await dbForRead.select().from(documents).where(filter);if(matches.reduce((s,r)=>s+new TextEncoder().encode(r.payload).length,0)>8*1024*1024)throw new Error("Current document comparison exceeds safe part size");for(const row of matches)if(!currentDocs.some(existing=>existing.id===row.id))currentDocs.push(row);
    }
    const currentRevisions:Array<typeof documentRevisions.$inferSelect>=[];
    for(let offset=0;offset<revisions.length;offset+=20){const rows=revisions.slice(offset,offset+20);currentRevisions.push(...await dbForRead.select().from(documentRevisions).where(or(inArray(documentRevisions.id,rows.map(row=>String(row.id))),...rows.map(row=>and(eq(documentRevisions.documentId,String(row.documentId)),eq(documentRevisions.revision,Number(row.revision)))))));}
    const currentLogs:Array<typeof auditLogs.$inferSelect>=[];
    for(let offset=0;offset<logs.length;offset+=80)currentLogs.push(...await dbForRead.select().from(auditLogs).where(inArray(auditLogs.id,logs.slice(offset,offset+80).map(row=>String(row.id)))));
    const currentUsers = await getDb().select().from(appUsers);
    const currentSequences = await getDb().select().from(documentSequences);
    const userEmails=new Set<string>();
    for(const row of users) {
      if(typeof row.email!=="string" || row.email!==normalizedEmail(row.email) || row.email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email) || !["ADMIN","USER"].includes(String(row.role)) || typeof row.active!=="boolean" || typeof row.updatedAt!=="string" || !Number.isFinite(Date.parse(row.updatedAt)) || userEmails.has(row.email)) throw new Error("Invalid or duplicate user access record");
      if(row.businessDirectory!==undefined&&(row.email!==BOOTSTRAP_ADMIN||!validDirectory(row.businessDirectory)))throw new Error("Invalid business directory in backup");
      if(row.issuerProfile!==undefined&&!validIssuerProfile(row.issuerProfile))throw new Error("Invalid issuer profile in backup");
      if(row.documentDefaults!==undefined&&!validDocumentDefaults(row.documentDefaults))throw new Error("Invalid document defaults in backup");
      if(row.companySettings!==undefined&&(row.email!==BOOTSTRAP_ADMIN||!validCompanySettings(row.companySettings)))throw new Error("Invalid company settings in backup");
      userEmails.add(row.email);
      if(row.email===BOOTSTRAP_ADMIN && (row.role!=="ADMIN" || !row.active)) throw new Error("Cannot alter the protected bootstrap administrator");
      const old=currentUsers.find(entry=>entry.email===row.email);
      if(old && row.businessDirectory!==undefined && JSON.stringify(old.businessDirectory)!==JSON.stringify(row.businessDirectory))throw new Error('Directory conflicts with current master data. Restore to a clean recovery target; existing data was not overwritten.');
      if(old && (old.role!==row.role || old.active!==row.active)) throw new Error(`Restore would overwrite current access for ${row.email}. Resolve access separately; no records were restored.`);
    }
    const sequenceKeys=new Set<string>();
    for(const row of sequences) {
      if(typeof row.key!=="string" || !row.key || row.key.length>100 || !Number.isSafeInteger(row.lastNumber) || Number(row.lastNumber)<0 || typeof row.updatedAt!=="string" || !Number.isFinite(Date.parse(row.updatedAt)) || sequenceKeys.has(row.key)) throw new Error("Invalid sequence record");
      sequenceKeys.add(row.key);
      const old=currentSequences.find(entry=>entry.key===row.key);
      if(old && old.lastNumber!==row.lastNumber) throw new Error("Restore conflicts with a document sequence");
    }
    for (const row of docs) { const existing = currentDocs.find(x => x.id === row.id || x.documentNo === row.documentNo); if (existing && (!sameStoredRecord(existing,row))) throw new Error(`Restore would overwrite current document ${row.documentNo}. No documents were restored.`); }
    for (const row of revisions) { const existing = currentRevisions.find(x => x.id === row.id || x.documentId === row.documentId && x.revision === row.revision); if (existing && !sameStoredRecord(existing,row)) throw new Error("Revision conflicts with existing history"); }
    for(const row of logs) {const existing=currentLogs.find(entry=>entry.id===row.id);if(existing && !sameStoredRecord(existing,row))throw new Error("Activity record conflicts with existing history");}
    const assetEntries = Object.entries(files).filter(([name]) => name.startsWith("signatures/"));
    const assetKeys=new Set<string>();
    if(manifest.format===FORMAT && manifest.signatureCount!==assetEntries.length)throw new Error("Signature count does not match manifest");
    for (const [name,data] of assetEntries) {
      const match = name.match(/^signatures\/([0-9a-f-]{36})\.(png|jpeg|webp)$/); if (!match || assetKeys.has(match[1]) || !validSignatureImage(data, `image/${match[2]}`)) throw new Error("Invalid signature asset");
      assetKeys.add(match[1]);
      const old = await env.BUCKET.get(`signatures/${match[1]}`); if (old) { const previous = new Uint8Array(await old.arrayBuffer()); if (previous.length !== data.length || previous.some((b,i) => b !== data[i])) throw new Error("Signature conflicts with existing asset"); }
    }
    for (const row of [...docs,...revisions]) {
      const key = JSON.parse(String(row.payload)).signatureKey;
      if (key && (!SIGNATURE.test(String(key)) || !assetEntries.some(([name]) => name.startsWith(`signatures/${key}.`)) && !await env.BUCKET.get(`signatures/${key}`))) throw new Error("Backup is missing a referenced signature");
    }
    for (const row of revisions) if (![...docs,...currentDocs].some(doc => doc.id === row.documentId)) throw new Error("Revision has no parent document");
    // Restore parent documents first, so payment-reference guards can validate
    // complete backups regardless of the export's document-ID sort order.
    const order: Record<string,number> = {QUOTATION:0,INVOICE:1,RECEIPT:2};
    const missingDocs = docs.filter(row => !currentDocs.some(x => x.id === row.id)).sort((a,b)=>order[String(a.documentType)]-order[String(b.documentType)]);
    const missingRevisions = revisions.filter(row => !currentRevisions.some(x => x.id === row.id || x.documentId === row.documentId && x.revision === row.revision));
    const missingLogs = logs.filter(row => !currentLogs.some(x => x.id === row.id));
    const missingUsers=users.filter(row=>!currentUsers.some(entry=>entry.email===row.email));
    const missingSequences=sequences.filter(row=>!currentSequences.some(entry=>entry.key===row.key));
    const accessWarnings=manifest.format===LEGACY_BACKUP_FORMAT?["Legacy v2 backup does not include application user access or document sequences. Current access is preserved."]:[];
    if(missingDocs.some(row=>row.documentType==="INVOICE"||row.documentType==="RECEIPT")) {
      const financial=await dbForRead.select({id:documents.id,documentNo:documents.documentNo,documentType:documents.documentType,clientCompany:documents.clientCompany,currency:documents.currency,totalMinor:documents.totalMinor,status:documents.status,payload:computed(row => { const value=JSON.parse(String(row.payload)); return JSON.stringify({vatRate:value.vatRate,relatedQuotationId:value.relatedQuotationId,relatedInvoiceNo:value.relatedInvoiceNo}); })}).from(documents).limit(50001);
      if(financial.length>50000)throw new Error("Target exceeds the supported staged recovery limit");
      validateRestorePayments([...financial,...missingDocs] as Array<typeof documents.$inferSelect>,missingDocs.map(row=>String(row.id)));
    }
    if (new URL(request.url).searchParams.get("preview") === "1") return Response.json({documents:missingDocs.length,revisions:missingRevisions.length,logs:missingLogs.length,signatures:assetEntries.length,users:missingUsers.length,adminUsers:missingUsers.filter(row=>row.role==="ADMIN" && row.active).length,sequences:missingSequences.length,withholding:missingWithholding.length,warnings:accessWarnings});
    for (const [name,data] of assetEntries) { const match = name.match(/^signatures\/([0-9a-f-]{36})\.(png|jpeg|webp)$/)!; if(!await env.BUCKET.get(`signatures/${match[1]}`)) await env.BUCKET.put(`signatures/${match[1]}`,data,{httpMetadata:{contentType:`image/${match[2]}`},customMetadata:{restoredBy:user.userId}}); }
    const db = getDb();
    const writes = [];
    for(const row of missingWithholding)writes.push(db.insert(withholdingRecords).values(row as unknown as typeof withholdingRecords.$inferInsert));
    for (let i=0;i<missingDocs.length;i+=5) writes.push(db.insert(documents).values(missingDocs.slice(i,i+5) as unknown as Array<typeof documents.$inferInsert>));
    for (let i=0;i<missingRevisions.length;i+=8) writes.push(db.insert(documentRevisions).values(missingRevisions.slice(i,i+8) as unknown as Array<typeof documentRevisions.$inferInsert>));
    for (let i=0;i<missingLogs.length;i+=8) writes.push(db.insert(auditLogs).values(missingLogs.slice(i,i+8) as unknown as Array<typeof auditLogs.$inferInsert>));
    for(let i=0;i<missingUsers.length;i+=20) writes.push(db.insert(appUsers).values(missingUsers.slice(i,i+20) as unknown as Array<typeof appUsers.$inferInsert>));
    for(let i=0;i<missingSequences.length;i+=25) writes.push(db.insert(documentSequences).values(missingSequences.slice(i,i+25) as unknown as Array<typeof documentSequences.$inferInsert>));
    writes.push(db.insert(auditLogs).values({id:crypto.randomUUID(),action:"BACKUP_RESTORED",actorId:user.userId,actorEmail:user.email,details:`Restored ${missingDocs.length} documents, ${missingRevisions.length} revisions, ${missingUsers.length} users`,createdAt:new Date().toISOString()}));
    await db.batch(writes as [typeof writes[number],...typeof writes[number][]]);
    return Response.json({restored:missingDocs.length,revisions:missingRevisions.length,users:missingUsers.length,sequences:missingSequences.length,withholding:missingWithholding.length,warnings:accessWarnings});
  } catch (error) { return Response.json({error:error instanceof Error ? error.message : "Unable to restore backup"},{status:400}); }
}

export const GET = storageHandler(handleGET);
export const POST = storageHandler(async(request:Request)=>{const auth=await requireApiUser(request);if(!auth.ok)return auth.response;const recovery=await getDb().recovery();if(recovery&&recovery.owner!==auth.user.userId)return Response.json({error:"Another user owns the recovery session"},{status:403,headers:{"Cache-Control":"no-store"}});return handlePOST(request);},{recovery:true});
