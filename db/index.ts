import {env} from '../port/runtime';
import {STORAGE_LIMITS,storageHealth} from '../lib/storage-health';
import {AsyncLocalStorage} from 'node:async_hooks';
import {recordTables,type Table,type Column,type DocumentRow} from './schema';
import type {Predicate} from './query';
import {issuedRecord,recordedBeforeVatMinor} from '../lib/reconciliation';
import {sourceIsIssued} from '../lib/payment-workflow';
import {QuotationDependencyError} from '../lib/payment-guard-errors';
export const STORE_KEY='optima-records/v1/manifest.json';
const PREFIX='optima-records/v1/chunks/', MAX_BYTES=STORAGE_LIMITS.bytes, SHARDS=32;
type Row=Record<string,unknown>;
type AnyTable={tableName:string;$inferSelect:unknown;$inferInsert:unknown};
type Part={key:string;bytes:number;count:number;sha256:string};
type Manifest={documentIndexSource?:string;documentIndex?:Part;recovery?:{id:string;owner:string;email:string;startedAt:string};format:'OPTIMA_R2_RECORDS_V1';revision:number;commitId:string;committedAt?:number;tables:Record<string,Array<Part|null>>;migration?:Record<string,unknown>};
const context=new AsyncLocalStorage<RecordContext>();
const primary=(name:string)=>name==='app_users'?'email':name==='document_sequences'?'key':'id';
function shard(key:string){let h=2166136261;for(const c of key)h=Math.imul(h^c.charCodeAt(0),16777619);return (h>>>0)%SHARDS;}
async function digest(bytes:Uint8Array){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(bytes)))).map(b=>b.toString(16).padStart(2,'0')).join('');}
export async function storageReady(){const ctx=await RecordContext.open();return Boolean(ctx.etag&&ctx.manifest.migration?.verified!==false);}
export async function verifyRecordStorage(){const ctx=await RecordContext.open();if(!ctx.etag||ctx.manifest.migration?.verified===false)return false;for(const table of recordTables)await ctx.rows(table.tableName);if(ctx.manifest.documentIndex)await ctx.documentMetadata();console.log('OPTIMA_R2_STORAGE_VERIFIED',JSON.stringify({revision:ctx.manifest.revision,counts:Object.fromEntries(recordTables.map(t=>[t.tableName,ctx.loaded.get(t.tableName)?.length??0])),migrationVerified:ctx.manifest.migration?.verified===true,migrationSha256:ctx.manifest.migration?.sha256??null}));return true;}
class RecordContext {
 manifest:Manifest;etag:string|null;loaded=new Map<string,Row[]>();dirty=new Set<string>();initializing=false;metadataDirty=false;
 private constructor(manifest:Manifest,etag:string|null){this.manifest=manifest;this.etag=etag;}
 static async open():Promise<RecordContext>{const object=await env.BUCKET.get(STORE_KEY);const manifest:Manifest=object?await object.json<Manifest>():{format:'OPTIMA_R2_RECORDS_V1',revision:0,commitId:'',tables:Object.fromEntries(recordTables.map(t=>[t.tableName,Array(SHARDS).fill(null)]))};if(manifest.format!=='OPTIMA_R2_RECORDS_V1'||!Number.isSafeInteger(manifest.revision))throw Error('Record store format is invalid');
 if(!Object.prototype.hasOwnProperty.call(manifest.tables,'withholding_records'))manifest.tables={...manifest.tables,withholding_records:Array(SHARDS).fill(null)};
 return new RecordContext(manifest,object?.etag??null);}

 private chunks=new Map<string,Promise<Row[]>>();
 private shardChanges=new Map<string,Map<number,Row[]>>();
 private readPart(name:string,part:Part):Promise<Row[]>{
  const cached=this.chunks.get(part.key);if(cached)return cached;
  const pending=(async()=>{if(!part.key.startsWith(PREFIX+name+'/')||part.bytes>MAX_BYTES)throw Error('Invalid record chunk');const object=await env.BUCKET.get(part.key);if(!object)throw Error('Missing record chunk; no data has been reset');const bytes=new Uint8Array(await object.arrayBuffer());if(bytes.length!==part.bytes||await digest(bytes)!==part.sha256)throw Error('Record checksum mismatch');const rows=JSON.parse(new TextDecoder().decode(bytes));if(!Array.isArray(rows)||rows.length!==part.count)throw Error('Record count mismatch');return rows as Row[];})();this.chunks.set(part.key,pending);return pending;
 }
 async rowsForPrimary(name:string,key:string):Promise<Row[]>{if(this.loaded.has(name))return this.loaded.get(name)!;const refs=this.manifest.tables[name];if(!refs||refs.length!==SHARDS)throw Error('Invalid record collection');const index=shard(key),changed=this.shardChanges.get(name)?.get(index);if(changed)return changed;const part=refs[index];return part?this.readPart(name,part):[];}
 async rows(name:string):Promise<Row[]>{if(this.loaded.has(name))return this.loaded.get(name)!;const refs=this.manifest.tables[name];if(!refs||refs.length!==SHARDS)throw Error('Invalid record collection');const changed=this.shardChanges.get(name),indices=refs.map((p,i)=>p||changed?.has(i)?i:-1).filter(i=>i>=0),groups:Row[][]=[];let cursor=0;await Promise.all(Array.from({length:Math.min(6,indices.length)},async()=>{while(cursor<indices.length){const pos=cursor++,index=indices[pos];groups[pos]=changed?.get(index)??await this.readPart(name,refs[index]!);}}));const rows=groups.flat();this.loaded.set(name,rows);return rows;}
 async documentMetadata():Promise<Row[]>{
  if(!this.dirty.has('documents')&&this.manifest.documentIndex&&this.manifest.documentIndexSource===await digest(new TextEncoder().encode(JSON.stringify(this.manifest.tables.documents))))return this.readPart('document_index',this.manifest.documentIndex);
  return (await this.rows('documents')).map(documentMetadata);
 }
 async appendAudit(values:Row[]):Promise<boolean>{const name='audit_logs';if(this.loaded.has(name))return false;const merged=new Map(this.shardChanges.get(name));for(const raw of values){const row:Row={documentId:null,documentNo:null,details:'',...raw};const index=shard(String(row.id));let rows=merged.get(index);if(!rows){rows=(await this.rowsForPrimary(name,String(row.id))).slice();merged.set(index,rows);}else{rows=rows.slice();merged.set(index,rows);}if(rows.some(old=>old.id===row.id))throw Error('Duplicate record audit_logs');rows.push(row);}this.shardChanges.set(name,merged);this.dirty.add(name);return true;}
 async change(name:string,rows:Row[]){this.loaded.set(name,rows);this.dirty.add(name);}
 async commit(){if(!this.dirty.size&&!this.metadataDirty)return true;if(!this.etag&&!this.initializing)throw Error('Storage migration must complete before writes');const tables={...this.manifest.tables};const created:string[]=[];try{for(const name of this.dirty){const partial=this.shardChanges.get(name);let groups:Row[][]|undefined;if(!partial||this.loaded.has(name)){groups=Array.from({length:SHARDS},()=>[] as Row[]);for(const row of await this.rows(name))groups[shard(String(row[primary(name)]))].push(row);}const refs=this.manifest.tables[name].slice();for(let i=0;i<SHARDS;i++){if(!groups&&!partial?.has(i))continue;const rows=(groups?groups[i]:partial!.get(i)!).slice().sort((a,b)=>String(a[primary(name)]).localeCompare(String(b[primary(name)])));if(!rows.length){refs[i]=null;continue;}const bytes=new TextEncoder().encode(JSON.stringify(rows));const hash=await digest(bytes);const previous=this.manifest.tables[name][i];if(previous?.sha256===hash){refs[i]=previous;continue;}const key=PREFIX+name+'/'+crypto.randomUUID()+'.json';await env.BUCKET.put(key,bytes,{httpMetadata:{contentType:'application/json'}});created.push(key);refs[i]={key,bytes:bytes.length,count:rows.length,sha256:hash};}tables[name]=refs;}
 let documentIndex=this.manifest.documentIndex,documentIndexSource=this.manifest.documentIndexSource;
 if(this.dirty.has('documents')){documentIndexSource=await digest(new TextEncoder().encode(JSON.stringify(tables.documents)));const bytes=new TextEncoder().encode(JSON.stringify((await this.rows('documents')).map(documentMetadata))),key=PREFIX+'document_index/'+crypto.randomUUID()+'.json';if(bytes.length<=8*1024*1024){await env.BUCKET.put(key,bytes,{httpMetadata:{contentType:'application/json'}});created.push(key);documentIndex={key,bytes:bytes.length,count:(await this.rows('documents')).length,sha256:await digest(bytes)};}else{documentIndex=undefined;documentIndexSource=undefined;}}
 const total=Object.values(tables).flat().reduce((sum,part)=>sum+(part?.bytes??0),0);if(total>MAX_BYTES)throw Error('Record store exceeds 32 MiB; no partial records published');const count=Object.values(tables).flat().reduce((sum,part)=>sum+(part?.count??0),0);if(count>STORAGE_LIMITS.records)throw Error('Record store exceeds 100,000 records; no partial records published');
 const pause=Math.max(0,1100-(Date.now()-(this.manifest.committedAt??0)));if(pause)await new Promise(resolve=>setTimeout(resolve,pause));const commitId=crypto.randomUUID();const next={...this.manifest,documentIndex,documentIndexSource,tables,revision:this.manifest.revision+1,commitId,committedAt:Date.now()};let result;
 const checkpoint='optima-records/v1/checkpoints/'+commitId+'.json';await env.BUCKET.put(checkpoint,JSON.stringify(next),{httpMetadata:{contentType:'application/json'}});created.push(checkpoint);
 try{result=await env.BUCKET.put(STORE_KEY,JSON.stringify(next),{onlyIf:this.etag?{etagMatches:this.etag}:new Headers({'If-None-Match':'*'}),httpMetadata:{contentType:'application/json'}});}catch(error){const current=await env.BUCKET.get(STORE_KEY);if(current&&(await current.json<Manifest>()).commitId===commitId)return true;throw error;}
 if(!result){await env.BUCKET.delete(created);return false;}return true;
 }catch(error){/* Immutable unreferenced chunks are retained on ambiguous network failures. */throw error;}}
}
function documentMetadata(row:Row){const {payload,...metadata}=row;const value=JSON.parse(String(payload));return {...metadata,projectCode:String(value.projectCode??''),clientPo:String(value.clientPo??''),issuerName:String(value.issuerName??'')};}
function guard(previous:DocumentRow|undefined,next:DocumentRow,docs:DocumentRow[]){
 // Apply the reverse dependency check inside the same conditional commit as
 // Invoice issuance. Concurrent callers recheck it after any manifest conflict.
 if(previous?.documentType==='QUOTATION' && previous.status!=='CANCELLED'){
  const cancelled=next.status==='CANCELLED';
  const changedIdentity=next.clientCompany!==previous.clientCompany || next.currency!==previous.currency;
  const nextBase=recordedBeforeVatMinor(next);
  const lowered=nextBase<recordedBeforeVatMinor(previous);
  if(cancelled || changedIdentity || lowered){
   const invoices=docs.filter(row=>row.documentType==='INVOICE' && issuedRecord(row) && JSON.parse(row.payload).relatedQuotationId===previous.id);
   if(invoices.length){
    const numbers=invoices.map(row=>row.documentNo).sort();
    if(cancelled)throw new QuotationDependencyError('OPTIMA_QUOTATION_HAS_INVOICES',numbers);
    if(changedIdentity)throw new QuotationDependencyError('OPTIMA_QUOTATION_IDENTITY_IN_USE',numbers);
    if(lowered && invoices.reduce((sum,row)=>sum+recordedBeforeVatMinor(row),0)>nextBase)throw new QuotationDependencyError('OPTIMA_QUOTATION_BELOW_INVOICES',numbers);
   }
  }
 }
 const value=JSON.parse(next.payload);if(previous?.documentType==='INVOICE'){const receipts=docs.filter(r=>r.documentType==='RECEIPT'&&r.status!=='CANCELLED'&&String(JSON.parse(r.payload).relatedInvoiceNo??'').trim()===previous.documentNo);if(receipts.length&&next.status==='CANCELLED')throw Error('OPTIMA_ACTIVE_RECEIPTS');if(receipts.length&&(next.documentNo!==previous.documentNo||next.clientCompany!==previous.clientCompany||next.currency!==previous.currency))throw Error('OPTIMA_INVOICE_REFERENCE_IN_USE');if(receipts.some(r=>issuedRecord(r))&&(receipts.filter(issuedRecord).reduce((s,r)=>s+recordedBeforeVatMinor(r),0)>recordedBeforeVatMinor(next)||receipts.filter(issuedRecord).reduce((s,r)=>s+r.totalMinor,0)>next.totalMinor))throw Error('OPTIMA_RECEIPT_LIMIT');}
 if(next.status==='CANCELLED')return;
 if(next.documentType==='INVOICE'&&value.relatedQuotationId&&issuedRecord(next)){const quote=docs.find(r=>r.id===value.relatedQuotationId&&r.documentType==='QUOTATION'&&r.status!=='CANCELLED');if(!quote)throw Error('OPTIMA_SOURCE_QUOTATION_UNAVAILABLE');if(value.workflowVersion===1&&(!previous||!issuedRecord(previous))&&!sourceIsIssued(quote.status))throw Error('OPTIMA_SOURCE_NOT_ISSUED');if(docs.filter(r=>r.documentType==='INVOICE'&&issuedRecord(r)&&JSON.parse(r.payload).relatedQuotationId===quote.id).reduce((s,r)=>s+recordedBeforeVatMinor(r),0)>recordedBeforeVatMinor(quote))throw Error('OPTIMA_INVOICE_LIMIT');}
 if(next.documentType==='RECEIPT'&&value.relatedInvoiceNo&&issuedRecord(next)){const invoice=docs.find(r=>r.documentNo===String(value.relatedInvoiceNo).trim()&&r.documentType==='INVOICE'&&r.status!=='CANCELLED');if(!invoice)throw Error('OPTIMA_SOURCE_INVOICE_UNAVAILABLE');if(value.workflowVersion===1&&(!previous||!issuedRecord(previous))&&!sourceIsIssued(invoice.status))throw Error('OPTIMA_SOURCE_NOT_ISSUED');const receipts=docs.filter(r=>r.documentType==='RECEIPT'&&issuedRecord(r)&&String(JSON.parse(r.payload).relatedInvoiceNo??'').trim()===invoice.documentNo);if(receipts.reduce((s,r)=>s+recordedBeforeVatMinor(r),0)>recordedBeforeVatMinor(invoice)||receipts.reduce((s,r)=>s+r.totalMinor,0)>invoice.totalMinor)throw Error('OPTIMA_RECEIPT_LIMIT');}}
async function current(){return context.getStore()??await RecordContext.open();}
type Projection=Record<string,Column<unknown>>;
type Projected<S extends Projection>={[K in keyof S]:S[K] extends Column<infer T>?T:never};
class Query<R> implements PromiseLike<R[]> {private filter?:Predicate;private sort?:{field:Column;direction:number};private take=Infinity;private skip=0;
 constructor(private table:AnyTable,private selection?:Projection){}
 where(filter?:Predicate){this.filter=filter;return this;}orderBy(sort:{field:Column;direction:number}){this.sort=sort;return this;}limit(n:number){this.take=n;return this;}offset(n:number){this.skip=n;return this;}
 async execute(){const ctx=await current(),hint=this.filter?.lookup;let rows=(await (hint&&hint.key===primary(this.table.tableName)&&typeof hint.value==='string'?ctx.rowsForPrimary(this.table.tableName,hint.value):ctx.rows(this.table.tableName))).filter(r=>!this.filter||this.filter(r));if(this.sort){const {field,direction}=this.sort;rows=rows.slice().sort((a,b)=>{const x=field.value(a) as string|number,y=field.value(b) as string|number;return x===y?0:(x<y?-1:1)*direction;});}rows=rows.slice(this.skip,this.skip+this.take);return rows.map(r=>this.selection?Object.fromEntries(Object.entries(this.selection).map(([key,col])=>[key,col.value(r)])):{...r}) as R[];}
 then<T1=R[],T2=never>(ok?:((rows:R[])=>T1|PromiseLike<T1>)|null,fail?:((error:unknown)=>T2|PromiseLike<T2>)|null):Promise<T1|T2>{return this.execute().then(ok,fail);}}
class Write<R extends Row> implements PromiseLike<void>{conflict?:{target:Column;set:Row};filter?:Predicate;
 constructor(private table:Table<R>,private values:R[]|Row,private kind:'insert'|'update'|'delete'){}
 onConflictDoUpdate(conflict:{target:Column;set:Row}){this.conflict=conflict;return this;}where(filter:Predicate){this.filter=filter;return this;}
 async execute(){const ctx=context.getStore();if(!ctx)throw Error('Record writes require an atomic storage handler');const name=this.table.tableName;if(name==='audit_logs'&&this.kind==='insert'&&!this.conflict&&await ctx.appendAudit(this.values as R[]))return;let rows=(await ctx.rows(name)).slice();const changes:Array<{old?:Row;next:Row}>=[];
 const defaults=(r:Row)=>name==='audit_logs'?{documentId:null,documentNo:null,details:'',...r}:r;
 const apply=(row:Row,set:Row)=>({...row,...Object.fromEntries(Object.entries(set).map(([key,value])=>[key,typeof value==='function'?value(row):value]))});
 if(this.kind==='insert')for(const raw of this.values as R[]){const incoming=defaults(raw),pk=primary(name),index=rows.findIndex(r=>r[pk]===incoming[pk]);if(index>=0){if(!this.conflict)throw Error('Duplicate record '+name);const next=apply(rows[index],this.conflict.set);changes.push({old:rows[index],next});rows[index]=next;}else{changes.push({next:incoming});rows.push(incoming);}}
 else if(this.kind==='delete'){if(!this.filter)throw Error('Delete requires a filter predicate');rows=rows.filter(row=>!this.filter!(row));}
 else rows=rows.map(row=>{if(!this.filter?.(row))return row;const next=apply(row,this.values as Row);changes.push({old:row,next});return next;});
 if(name==='documents'){const numbers=new Set();for(const row of rows){if(numbers.has(row.documentNo))throw Error('UNIQUE constraint failed: documents.document_no');numbers.add(row.documentNo);}for(const c of changes)guard(c.old as DocumentRow|undefined,c.next as DocumentRow,rows as DocumentRow[]);}
 if(name==='document_revisions'){const versions=new Set();for(const row of rows){const key=row.documentId+':'+row.revision;if(versions.has(key))throw Error('document_revisions version conflict');versions.add(key);}}
 await ctx.change(name,rows);}
 then<T1=void,T2=never>(ok?:((value:void)=>T1|PromiseLike<T1>)|null,fail?:((error:unknown)=>T2|PromiseLike<T2>)|null):Promise<T1|T2>{return this.execute().then(ok,fail);}}
export function getDb(){return {
 async documentMetadata(){return (await current()).documentMetadata();},
 async recovery(){return (await current()).manifest.recovery??null;},
 async setRecovery(value:Manifest['recovery']){const ctx=await current();if(!context.getStore())throw Error('Atomic handler required');ctx.manifest={...ctx.manifest,recovery:value};ctx.metadataDirty=true;},
 select<S extends Projection|undefined=undefined>(selection?:S){return {from<T extends AnyTable>(table:T){return new Query<S extends Projection?Projected<S>:T['$inferSelect']>(table,selection);}};},
 insert<R extends Row>(table:Table<R>){return {values(value:Partial<R>|Partial<R>[]){return new Write(table,(Array.isArray(value)?value:[value]) as R[],'insert');}};},
 update<R extends Row>(table:Table<R>){return {set(value:Row){return new Write(table,value,'update');}};},
 delete<R extends Row>(table:Table<R>){return {where(filter:Predicate){return new Write(table,{},'delete').where(filter);}};},
 async batch<const T extends readonly PromiseLike<unknown>[]>(commands:T):Promise<{[K in keyof T]:Awaited<T[K]>}>{const result:unknown[]=[];for(const cmd of commands)result.push(await cmd);return result as {[K in keyof T]:Awaited<T[K]>};},
 async statistics(){const ctx=await current();const counts=Object.fromEntries(recordTables.map(t=>[t.tableName,(ctx.manifest.tables[t.tableName]??[]).reduce((s,p)=>s+(p?.count??0),0)]));const payloadBytes=Object.values(ctx.manifest.tables).flat().reduce((s,p)=>s+(p?.bytes??0),0);return {...storageHealth(counts,payloadBytes),recovery:ctx.manifest.recovery??null};}
 };}
export function storageHandler<F extends (...args:never[])=>Promise<Response>>(handler:F,options:{recovery?:boolean}={}):F{return (async(...args:unknown[])=>{for(let attempt=0;attempt<12;attempt++){try{const ctx=await RecordContext.open();if(ctx.manifest.migration?.verified===false)return Response.json({error:'Storage verification is incomplete; writes remain paused.'},{status:503});if(ctx.manifest.recovery&&!options.recovery&&args[0] instanceof Request&&!['GET','HEAD'].includes(args[0].method))return Response.json({error:'Recovery in progress. Writes are paused; your draft is preserved.'},{status:503});const response=await context.run(ctx,()=>handler(...(args.map(arg=>arg instanceof Request?arg.clone():arg) as Parameters<F>)));if(!response.ok||!ctx.dirty.size&&!ctx.metadataDirty)return response;if(ctx.manifest.recovery&&!options.recovery)return Response.json({error:'Recovery in progress; writes paused.'},{status:503});if(await ctx.commit())return response;}catch(error){if(!/10058|10031|10043|TooManyRequests|ServiceUnavailable/.test(String(error))){console.error('record storage',error);return Response.json({error:'Record storage is unavailable. No partial records were published; your draft is preserved.'},{status:503});}}await new Promise(resolve=>setTimeout(resolve,1100+Math.floor(Math.random()*200)));}return Response.json({error:'Concurrent updates exceeded retry budget. Your draft is preserved; retry.'},{status:409});}) as unknown as F;}

export async function initializeRecords(tables:Record<string,Row[]>,migration:Record<string,unknown>){const ctx=context.getStore();if(!ctx||ctx.etag)throw Error('Record storage is already initialized');ctx.initializing=true;ctx.manifest.migration=migration;for(const table of recordTables)await ctx.change(table.tableName,tables[table.tableName]??[]);}
