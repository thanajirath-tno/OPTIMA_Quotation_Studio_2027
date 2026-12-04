import { normalizeDocumentItems, validDocumentDate } from "./document-items";
import { validateDocumentFields } from "./document-validation";
import { calculatePricing } from "./pricing";
type Row = Record<string, unknown>;
const text = (value:unknown,max=100) => typeof value==="string" && value.length>0 && value.length<=max;
const timestamp=(value:unknown)=>typeof value==="string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
const statuses=new Set(["DRAFT","SAVED","ISSUED","PAID","CANCELLED"]);
const docFields=["id","documentNo","documentType","clientCompany","issueDate","currency","totalMinor","status","revision","payload","createdById","createdByEmail","updatedById","updatedByEmail","createdAt","updatedAt"];
const revisionFields=["id","documentId","revision","payload","documentNo","status","createdAt","actorEmail"];
const logFields=["id","documentId","documentNo","action","actorId","actorEmail","details","createdAt"];
function onlyFields(row:Row,keys:string[]){if(!row || typeof row!=="object" || Array.isArray(row) || Object.keys(row).some(key=>!keys.includes(key)))throw new Error("Invalid backup record fields");}
function payload(value:unknown) {
  if(!text(value,500000))throw new Error("Invalid backup payload");
  const parsed=JSON.parse(value as string);
  if(!parsed || typeof parsed!=="object" || Array.isArray(parsed))throw new Error("Invalid backup payload");
  validateDocumentFields(parsed,true);
  normalizeDocumentItems(parsed.items,true,parsed.documentType==="QUOTATION",parsed.documentType==="INVOICE");
  return parsed as Row;
}
export function validateBackupRows(docs:Row[],revisions:Row[],logs:Row[]) {
  const ids=new Set<string>(),numbers=new Set<string>(),revisionIds=new Set<string>(),versions=new Set<string>(),logIds=new Set<string>();
  for(const row of docs) {
    onlyFields(row,docFields);
    if(!text(row.id)||ids.has(String(row.id))||!text(row.documentNo,80)||numbers.has(String(row.documentNo))||!["QUOTATION","INVOICE","RECEIPT"].includes(String(row.documentType))||!text(row.clientCompany,240)||!validDocumentDate(String(row.issueDate))||!["THB","USD","SGD"].includes(String(row.currency))||!Number.isSafeInteger(row.totalMinor)||Number(row.totalMinor)<0||!Number.isSafeInteger(row.revision)||Number(row.revision)<1||!statuses.has(String(row.status))||![row.createdById,row.updatedById,row.createdByEmail,row.updatedByEmail].every(value=>text(value,254))||!timestamp(row.createdAt)||!timestamp(row.updatedAt))throw new Error("Invalid or duplicate document record");
    const value=payload(row.payload);
    // Only apply current arithmetic to explicitly versioned modern records.
    // Historical documents without that version keep their original amounts.
    if(value.calculationVersion === 2||value.calculationVersion === 3) {
      const calculated = Math.round(calculatePricing(value).total * 100);
      if(!Number.isSafeInteger(calculated) || calculated !== row.totalMinor) throw new Error("Document payload total disagrees with stored financial total");
    }
    // Legacy payloads may omit redundant metadata. Cancellation/restore
    // increments the authoritative column without rewriting the payload revision.
    for(const field of ["id","documentNo","documentType","clientCompany","issueDate","currency"]) if(value[field]!==undefined && value[field]!==row[field])throw new Error(`Document payload disagrees with ${field}`);
    ids.add(String(row.id));numbers.add(String(row.documentNo));
  }
  for(const row of revisions) {
    onlyFields(row,revisionFields);
    const key=`${row.documentId}:${row.revision}`;
    if(!text(row.id)||revisionIds.has(String(row.id))||!text(row.documentId)||!Number.isSafeInteger(row.revision)||Number(row.revision)<1||versions.has(key)||!text(row.documentNo,80)||!statuses.has(String(row.status))||!timestamp(row.createdAt)||!text(row.actorEmail,254))throw new Error("Invalid or duplicate revision record");
    const value=payload(row.payload);
    if(value.id!==undefined && value.id!==row.documentId || value.documentNo!==undefined && value.documentNo!==row.documentNo)throw new Error("Revision payload disagrees with metadata");
    revisionIds.add(String(row.id));versions.add(key);
  }
  for(const row of logs) {
    onlyFields(row,logFields);
    if(!text(row.id)||logIds.has(String(row.id))||!text(row.action,100)||!text(row.actorId,254)||!text(row.actorEmail,254)||typeof row.details!=="string"||row.details.length>500000||!timestamp(row.createdAt)||row.documentId!==null && row.documentId!==undefined && !text(row.documentId)||row.documentNo!==null && row.documentNo!==undefined && !text(row.documentNo,80))throw new Error("Invalid or duplicate activity record");
    logIds.add(String(row.id));
  }
}
export function sameStoredRecord(a:Row,b:Row) {
  return Object.keys(a).every(key=>a[key]===b[key]) && Object.keys(b).every(key=>a[key]===b[key]);
}
