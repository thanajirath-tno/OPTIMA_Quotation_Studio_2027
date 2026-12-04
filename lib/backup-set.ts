import {validateWhtRows} from './withholding';
import { unzipSync, strFromU8 } from "fflate";
import { BACKUP_LIMITS, BACKUP_FORMAT, LEGACY_BACKUP_FORMAT, backupDigest, checkBackupRecords } from "./backup-policy";
import { validateBackupRows } from "./backup-validation";
import type { BackupBundle } from "./backup-archive";
export type BackupSetEntry={file:File;bundle?:BackupBundle;users:number;admins:number;records:number};
export async function inspectBackupSet(files:File[]):Promise<BackupSetEntry[]> {
  if(!files.length || files.length>5000)throw new Error("Select a complete backup set (up to 5,000 parts)");
  const entries:BackupSetEntry[]=[];
  const identities=new Map<string,Set<string>>();
  const unique=(group:string,value:unknown)=>{
    const key=String(value),seen=identities.get(group)??new Set<string>();
    if(seen.has(key))throw new Error(`Backup records are duplicated across parts: ${group}`);
    seen.add(key);identities.set(group,seen);
  };
  for(const file of files){
    if(file.size>BACKUP_LIMITS.zipBytes)throw new Error("A backup part exceeds 32 MB");
    let expanded=0,count=0;const names=new Set<string>();
    const archive=unzipSync(new Uint8Array(await file.arrayBuffer()),{filter(entry){expanded+=entry.originalSize;count++;if(names.has(entry.name)||expanded>BACKUP_LIMITS.expandedBytes||count>BACKUP_LIMITS.entries)throw new Error("Invalid or oversized backup part");names.add(entry.name);return true;}});
    const manifest=JSON.parse(strFromU8(archive['manifest.json']??new Uint8Array()));
    if(![BACKUP_FORMAT,LEGACY_BACKUP_FORMAT].includes(manifest.format))throw new Error("Invalid backup format");
    const read=(name:string)=>strFromU8(archive[name]??new Uint8Array()).split('\n').filter(Boolean).map(line=>JSON.parse(line));
    const structured=Object.entries(archive).filter(([name])=>name.endsWith('.jsonl')).reduce((sum,[,bytes])=>sum+bytes.length,0);
    if(structured>8*1024*1024)throw new Error('Structured backup data exceeds the shared 8 MB safe restore limit');
    const docs=read('documents.jsonl'),revisions=read('revisions.jsonl'),logs=read('audit.jsonl'),users=read('users.jsonl'),sequences=read('sequences.jsonl'),withholding=read('withholding.jsonl');validateBackupRows(docs,revisions,logs);validateWhtRows(withholding);
    checkBackupRecords(docs.length+revisions.length+logs.length+users.length+sequences.length+withholding.length);
    if(manifest.format===BACKUP_FORMAT){
      const names=Object.keys(archive).filter(name=>name!=='manifest.json');if(names.length!==Object.keys(manifest.entries??{}).length)throw new Error("Backup manifest entry set differs");
      for(const name of names){const entry=manifest.entries?.[name];if(!entry||entry.bytes!==archive[name].length||entry.sha256!==await backupDigest(archive[name]))throw new Error(`Backup checksum failed: ${file.name}`);}
    }
    for(const row of docs){unique('document ID',row.id);unique('document number',row.documentNo);}
    for(const row of revisions){unique('revision ID',row.id);unique('document revision',JSON.stringify([row.documentId,row.revision]));}
    for(const row of logs)unique('activity ID',row.id);
    for(const row of users)unique('user email',row.email);
    for(const row of sequences)unique('sequence key',row.key);for(const row of withholding){unique('withholding ID',row.id);const p=JSON.parse(row.payload);if(p.direction==='OUTGOING'&&p.number)unique('withholding number',p.number);}
    entries.push({file,bundle:manifest.bundle,records:docs.length+revisions.length+logs.length+users.length+sequences.length+withholding.length,users:users.length,admins:users.filter((row:{role:string;active:boolean})=>row.role==='ADMIN'&&row.active).length});
  }
  if(entries.some(entry=>entry.bundle)){
    const first=entries[0].bundle;if(!first || first.partCount!==entries.length || !Number.isInteger(first.partCount))throw new Error("Backup set is incomplete. Select every ZIP part.");
    const indexes=new Set<number>();
    for(const entry of entries){const bundle=entry.bundle;if(!bundle || bundle.id!==first.id || bundle.partCount!==first.partCount || bundle.capturedAt!==first.capturedAt || bundle.recordCount!==first.recordCount || bundle.userCount!==first.userCount || bundle.adminCount!==first.adminCount || !Number.isInteger(bundle.partIndex)||bundle.partIndex<0||bundle.partIndex>=first.partCount||indexes.has(bundle.partIndex))throw new Error("Backup parts are mixed, missing or duplicated");indexes.add(bundle.partIndex);}
    if(entries.reduce((sum,entry)=>sum+entry.records,0)!==first.recordCount)throw new Error("Backup record count does not match the complete set");
    if(entries.reduce((sum,entry)=>sum+entry.users,0)!==first.userCount || entries.reduce((sum,entry)=>sum+entry.admins,0)!==first.adminCount)throw new Error("Backup access counts do not match the complete set");
    return entries.sort((a,b)=>a.bundle!.partIndex-b.bundle!.partIndex);
  }
  if(entries.length!==1)throw new Error("Select one standalone ZIP or one complete multi-part set");return entries;
}
