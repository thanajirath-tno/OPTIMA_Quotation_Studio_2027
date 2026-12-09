import {validateWhtRows} from './withholding';
import { Zip, ZipPassThrough, strToU8 } from "fflate";
import { env } from "../port/runtime";
import { BACKUP_FORMAT as FORMAT, BACKUP_LIMITS, SIGNATURE_KEY as SIGNATURE, backupDigest, checkBackupRecords } from "./backup-policy";
import { BOOTSTRAP_ADMIN } from "./authorization";
import { validSignatureImage } from "./signature-image";
import { validateBackupRows } from "./backup-validation";
export type BackupTables={withholding?:Array<Record<string,unknown>>;docs:Array<Record<string,unknown>>;revisions:Array<Record<string,unknown>>;logs:Array<Record<string,unknown>>;users:Array<Record<string,unknown>>;sequences:Array<Record<string,unknown>>};
export type BackupBundle={id:string;partIndex:number;partCount:number;capturedAt:string;recordCount:number;userCount:number;adminCount:number};
export async function createBackupArchive({docs,revisions,logs,users,sequences,withholding=[]}:BackupTables,bundle?:BackupBundle) {
  checkBackupRecords(docs.length+revisions.length+logs.length+users.length+sequences.length+withholding.length);
  validateBackupRows(docs,revisions,logs);validateWhtRows(withholding);
    const chunks: Uint8Array[] = []; let zipBytes=0, expanded=0, structured=0; let zipError: Error | null = null;
    const entries: Record<string,{bytes:number;sha256:string}> = {};
    const zip = new Zip((error,chunk) => {
      if (error) { zipError=error; return; }
      zipBytes+=chunk.length;
      if (zipBytes>BACKUP_LIMITS.zipBytes) { zipError=new Error("Backup exceeds the shared 32 MB ZIP limit. A staged administrator recovery is required."); return; }
      chunks.push(chunk);
    });
    const add = async(name:string,bytes:Uint8Array) => {
      expanded+=bytes.length;
      if (expanded>BACKUP_LIMITS.expandedBytes || Object.keys(entries).length+1>BACKUP_LIMITS.entries) throw new Error("Backup exceeds the shared expanded-size or entry limit");
      entries[name]={bytes:bytes.length,sha256:await backupDigest(bytes)};
      const file=new ZipPassThrough(name);zip.add(file);file.push(bytes,true);
      if (zipError) throw zipError;
    };
    const signatures=new Set<string>();
    for (const [name,rows] of [["documents.jsonl",docs],["revisions.jsonl",revisions],["audit.jsonl",logs],["users.jsonl",users],["sequences.jsonl",sequences],["withholding.jsonl",withholding]] as const) {
      const bytes=strToU8(rows.map(row=>JSON.stringify(row)+"\n").join(""));
      structured+=bytes.length;
      if (structured>8*1024*1024) throw new Error("Structured backup data exceeds the shared 8 MB safe restore limit. A staged administrator recovery is required.");
      await add(name,bytes);
      for (const row of rows) {
        if ("payload" in row) {
          const key=JSON.parse(String(row.payload)).signatureKey;
          if(key) {if(!SIGNATURE.test(key)) throw new Error("Invalid stored signature reference");signatures.add(key);}
        }
        if ("companySettings" in row && row.companySettings && typeof row.companySettings === "object") {
          const companySig=(row.companySettings as {signatureKey?:unknown}).signatureKey;
          if (typeof companySig === "string" && companySig) {
            if (!SIGNATURE.test(companySig)) throw new Error("Invalid stored signature reference");
            signatures.add(companySig);
          }
        }
      }
    }
    for (const key of signatures) {
      const object=await env.BUCKET.get(`signatures/${key}`);
      if(!object) throw new Error("A referenced signature is missing. No backup was produced.");
      const type=object.httpMetadata?.contentType ?? "image/png";
      const bytes=new Uint8Array(await object.arrayBuffer());
      if(!validSignatureImage(bytes,type)) throw new Error("Invalid stored signature asset");
      const ext=type==="image/jpeg"?"jpeg":type==="image/webp"?"webp":"png";
      await add(`signatures/${key}.${ext}`,bytes);
    }
    const manifest=new ZipPassThrough("manifest.json");zip.add(manifest);
    const metadata=strToU8(JSON.stringify({format:FORMAT,...(bundle?{bundle}:{}),exportedAt:bundle?.capturedAt??new Date().toISOString(),signatureCount:signatures.size,counts:{documents:docs.length,revisions:revisions.length,logs:logs.length,users:users.length,sequences:sequences.length,withholding:withholding.length},entries,accessScope:{applicationUsers:true,bootstrapAdmin:BOOTSTRAP_ADMIN,hostingAudience:false,authenticationSessions:false}}));
    if(expanded+metadata.length>BACKUP_LIMITS.expandedBytes) throw new Error("Backup manifest exceeds the expanded-size limit");
    manifest.push(metadata,true);zip.end();if(zipError) throw zipError;
    const bytes=new Uint8Array(zipBytes);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
    return bytes;
}
