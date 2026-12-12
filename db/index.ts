import {env} from '../port/runtime';
import {STORAGE_LIMITS,storageHealth} from '../lib/storage-health';
import {AsyncLocalStorage} from 'node:async_hooks';
import {recordTables,type Table,type Column,type DocumentRow,type RevisionRow,type AuditRow,type UserRow,type SequenceRow} from './schema';
import type {Predicate} from './query';
import {issuedRecord,recordedBeforeVatMinor} from '../lib/reconciliation';
import {sourceIsIssued} from '../lib/payment-workflow';
import {QuotationDependencyError} from '../lib/payment-guard-errors';
import type {WhtStored} from '../lib/withholding';
import {
  extractRequestBearerToken,
  getActiveFirestoreToken,
  isFirestoreRecordStoreEnabled,
  runWithFirestoreToken,
} from '../lib/firestore-context';
import {
  buildDeleteWrite,
  buildProfileWrites,
  buildSetWrite,
  buildWithholdingWrites,
  decodeAuditRow,
  decodeDocumentRow,
  decodeJwtEmail,
  decodeProfileToUserRow,
  decodeRevisionRow,
  decodeSequenceRow,
  decodeStudioMeta,
  decodeWithholdingRow,
  encodeAuditRow,
  encodeDocumentRow,
  encodeRevisionRow,
  encodeSequenceDocId,
  encodeSequenceRow,
  encodeStudioMeta,
  FirestoreAuthRequiredError,
  FirestoreConflictError,
  FirestorePermissionError,
  FirestoreUnauthenticatedError,
  fsCommit,
  fsGetDoc,
  fsListCollection,
  profileDocIdForEmail,
  STUDIO_META_COLLECTION,
  STUDIO_META_DOC_ID,
  SYSTEM_PROFILE_DOC_ID,
  type FirestoreCommitWrite,
  type StudioMetaRecord,
  type StudioRecoveryState,
} from '../lib/firestore-records';
import {getFirestoreUser,listFirestoreUsers} from '../lib/firestore-users';
export const STORE_KEY='optima-records/v1/manifest.json';
const PREFIX='optima-records/v1/chunks/', MAX_BYTES=STORAGE_LIMITS.bytes, SHARDS=32;
type Row=Record<string,unknown>;
type AnyTable={tableName:string;$inferSelect:unknown;$inferInsert:unknown};
type Part={key:string;bytes:number;count:number;sha256:string};
type Manifest={documentIndexSource?:string;documentIndex?:Part;recovery?:{id:string;owner:string;email:string;startedAt:string};format:'OPTIMA_R2_RECORDS_V1';revision:number;commitId:string;committedAt?:number;tables:Record<string,Array<Part|null>>;migration?:Record<string,unknown>};

interface StoreContext {
  dirty: Set<string>;
  metadataDirty: boolean;
  rowsForPrimary(name:string,key:string):Promise<Row[]>;
  rows(name:string):Promise<Row[]>;
  documentMetadata():Promise<Row[]>;
  appendAudit(values:Row[]):Promise<boolean>;
  change(name:string,rows:Row[]):Promise<void>;
  getRecovery():Promise<StudioRecoveryState|null>;
  setRecovery(value:StudioRecoveryState|undefined):Promise<void>;
  statistics():Promise<ReturnType<typeof storageHealth>&{recovery:StudioRecoveryState|null}>;
  commit():Promise<boolean>;
}

const context=new AsyncLocalStorage<StoreContext>();
const primary=(name:string)=>name==='app_users'?'email':name==='document_sequences'?'key':'id';
const systemEmailKey=()=>(process.env.OPTIMA_BOOTSTRAP_EMAIL ?? 'bootstrap-admin@example.invalid').trim().toLowerCase();
const superAdminEmail=()=>(process.env.OPTIMA_BOOTSTRAP_EMAIL ?? '').trim().toLowerCase() || 'thanajirath@optima-training.com';

function shard(key:string){let h=2166136261;for(const c of key)h=Math.imul(h^c.charCodeAt(0),16777619);return (h>>>0)%SHARDS;}
async function digest(bytes:Uint8Array){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(bytes)))).map(b=>b.toString(16).padStart(2,'0')).join('');}

export async function storageReady(){
  if (isFirestoreRecordStoreEnabled()) {
    const raw = await fsGetDoc(`${STUDIO_META_COLLECTION}/${STUDIO_META_DOC_ID}`);
    if (!raw) return true;
    const meta = decodeStudioMeta(raw);
    return meta.verified !== false;
  }
  const ctx=await RecordContext.open();
  return Boolean(ctx.etag&&ctx.manifest.migration?.verified!==false);
}

export async function verifyRecordStorage(){
  if (isFirestoreRecordStoreEnabled()) {
    const ctx = new FirestoreRecordContext();
    const meta = await ctx.ensureMeta();
    if (meta.verified === false) return false;
    for (const table of recordTables) await ctx.rows(table.tableName);
    console.log('OPTIMA_FIRESTORE_STORAGE_VERIFIED', JSON.stringify({
      revision: meta.revision,
      counts: Object.fromEntries(recordTables.map(t => [t.tableName, ctx.loadedCount(t.tableName)])),
      verified: true,
    }));
    return true;
  }
  const ctx=await RecordContext.open();if(!ctx.etag||ctx.manifest.migration?.verified===false)return false;for(const table of recordTables)await ctx.rows(table.tableName);if(ctx.manifest.documentIndex)await ctx.documentMetadata();console.log('OPTIMA_R2_STORAGE_VERIFIED',JSON.stringify({revision:ctx.manifest.revision,counts:Object.fromEntries(recordTables.map(t=>[t.tableName,ctx.loaded.get(t.tableName)?.length??0])),migrationVerified:ctx.manifest.migration?.verified===true,migrationSha256:ctx.manifest.migration?.sha256??null}));return true;
}

class FirestoreRecordContext implements StoreContext {
  dirty = new Set<string>();
  metadataDirty = false;
  private metaLoaded = false;
  private meta: StudioMetaRecord = {
    format: 'OPTIMA_FIRESTORE_V1',
    revision: 0,
    commitId: '',
    committedAt: 0,
    verified: true,
  };
  private loaded = new Map<string, Row[]>();
  private initialRows = new Map<string, Map<string, Row>>();
  private pendingAudits: AuditRow[] = [];
  private whtPartCounts = new Map<string, number>();
  private profilePartCounts = new Map<string, number>();
  private profileStoredEmails = new Map<string, string>();

  loadedCount(name: string): number {
    return this.loaded.get(name)?.length ?? 0;
  }

  async ensureMeta(): Promise<StudioMetaRecord> {
    if (this.metaLoaded) return this.meta;
    const raw = await fsGetDoc(`${STUDIO_META_COLLECTION}/${STUDIO_META_DOC_ID}`);
    this.meta = decodeStudioMeta(raw);
    this.metaLoaded = true;
    return this.meta;
  }

  async getRecovery(): Promise<StudioRecoveryState | null> {
    const meta = await this.ensureMeta();
    return meta.recovery ?? null;
  }

  async setRecovery(value: StudioRecoveryState | undefined): Promise<void> {
    const meta = await this.ensureMeta();
    this.meta = { ...meta, recovery: value };
    this.metadataDirty = true;
  }

  private rememberInitial(name: string, rows: Row[]): void {
    const pk = primary(name);
    const map = new Map<string, Row>();
    for (const row of rows) {
      map.set(String(row[pk]), row);
    }
    this.initialRows.set(name, map);
  }

  async rowsForPrimary(name: string, key: string): Promise<Row[]> {
    if (this.loaded.has(name)) {
      const pk = primary(name);
      return this.loaded.get(name)!.filter(r => r[pk] === key);
    }
    if (name === 'documents') {
      const raw = await fsGetDoc(`studio_documents/${key}`);
      const decoded = raw ? decodeDocumentRow(raw) : null;
      return decoded ? [decoded as unknown as Row] : [];
    }
    if (name === 'document_revisions') {
      const raw = await fsGetDoc(`studio_revisions/${key}`);
      const decoded = raw ? decodeRevisionRow(raw) : null;
      return decoded ? [decoded as unknown as Row] : [];
    }
    if (name === 'audit_logs') {
      const pending = this.pendingAudits.find(a => a.id === key);
      if (pending) return [pending as unknown as Row];
      const raw = await fsGetDoc(`studio_audit_logs/${key}`);
      const decoded = raw ? decodeAuditRow(raw) : null;
      return decoded ? [decoded as unknown as Row] : [];
    }
    if (name === 'document_sequences') {
      const raw = await fsGetDoc(`studio_sequences/${encodeSequenceDocId(key)}`);
      const decoded = raw ? decodeSequenceRow(raw) : null;
      return decoded ? [decoded as unknown as Row] : [];
    }
    if (name === 'withholding_records') {
      const raw = await fsGetDoc(`studio_withholding/${key}`);
      if (!raw) return [];
      const partCount = Number((raw.fields?.partCount as { integerValue?: string } | undefined)?.integerValue ?? 0);
      this.whtPartCounts.set(key, Number.isFinite(partCount) ? partCount : 0);
      const decoded = await decodeWithholdingRow(raw);
      return decoded ? [decoded as unknown as Row] : [];
    }
    if (name === 'app_users') {
      const sysKey = systemEmailKey();
      const normalized = key.trim().toLowerCase();
      const profileId = profileDocIdForEmail(normalized, sysKey);
      const token = getActiveFirestoreToken();
      const [profileDoc, rbacUser] = await Promise.all([
        fsGetDoc(`studio_profiles/${profileId}`),
        profileId === SYSTEM_PROFILE_DOC_ID
          ? Promise.resolve(null)
          : getFirestoreUser(normalized, token).catch(() => null),
      ]);
      const decodedProfile = profileDoc ? await decodeProfileToUserRow(profileDoc, sysKey) : null;
      if (decodedProfile) {
        this.profilePartCounts.set(profileId, decodedProfile.partCount);
        this.profileStoredEmails.set(profileId, decodedProfile.storedEmail);
      }
      if (!decodedProfile && !rbacUser) return [];
      const merged: UserRow = {
        ...(decodedProfile?.row ?? {
          email: normalized,
          role: rbacUser?.role ?? 'USER',
          active: rbacUser?.active ?? true,
          updatedAt: rbacUser?.updatedAt ?? new Date().toISOString(),
        }),
        ...(rbacUser
          ? {
              role: rbacUser.role,
              active: rbacUser.active,
              ...(rbacUser.authProviderUid ? { authProviderUid: rbacUser.authProviderUid } : {}),
              ...(rbacUser.legacyUserId ? { legacyUserId: rbacUser.legacyUserId } : {}),
              ...(rbacUser.inviteSentAt ? { inviteSentAt: rbacUser.inviteSentAt } : {}),
              updatedAt:
                rbacUser.updatedAt && (!decodedProfile?.row.updatedAt || rbacUser.updatedAt > decodedProfile.row.updatedAt)
                  ? rbacUser.updatedAt
                  : (decodedProfile?.row.updatedAt ?? rbacUser.updatedAt),
            }
          : {}),
      };
      return [merged as unknown as Row];
    }
    return this.rows(name);
  }

  async rows(name: string): Promise<Row[]> {
    if (this.loaded.has(name)) return this.loaded.get(name)!;
    let list: Row[] = [];
    if (name === 'documents') {
      const docs = await fsListCollection('studio_documents');
      list = docs.map(decodeDocumentRow).filter((r): r is DocumentRow => Boolean(r)) as unknown as Row[];
    } else if (name === 'document_revisions') {
      const docs = await fsListCollection('studio_revisions');
      list = docs.map(decodeRevisionRow).filter((r): r is RevisionRow => Boolean(r)) as unknown as Row[];
    } else if (name === 'audit_logs') {
      const docs = await fsListCollection('studio_audit_logs');
      const existing = docs.map(decodeAuditRow).filter((r): r is AuditRow => Boolean(r));
      const ids = new Set(existing.map(r => r.id));
      for (const pending of this.pendingAudits) {
        if (!ids.has(pending.id)) existing.push(pending);
      }
      list = existing as unknown as Row[];
    } else if (name === 'document_sequences') {
      const docs = await fsListCollection('studio_sequences');
      list = docs.map(decodeSequenceRow).filter((r): r is SequenceRow => Boolean(r)) as unknown as Row[];
    } else if (name === 'withholding_records') {
      const docs = await fsListCollection('studio_withholding');
      const decoded: WhtStored[] = [];
      for (const doc of docs) {
        const row = await decodeWithholdingRow(doc);
        if (row) {
          const partCount = Number((doc.fields?.partCount as { integerValue?: string } | undefined)?.integerValue ?? 0);
          this.whtPartCounts.set(row.id, Number.isFinite(partCount) ? partCount : 0);
          decoded.push(row);
        }
      }
      list = decoded as unknown as Row[];
    } else if (name === 'app_users') {
      const sysKey = systemEmailKey();
      const token = getActiveFirestoreToken();
      const callerEmail = decodeJwtEmail(token);
      const isSuper = Boolean(callerEmail && callerEmail === superAdminEmail());
      const [profileDocs, rbacList] = await Promise.all([
        fsListCollection('studio_profiles'),
        isSuper
          ? listFirestoreUsers(token).catch(() => null)
          : callerEmail
            ? getFirestoreUser(callerEmail, token).then(u => (u ? [u] : [])).catch(() => [])
            : Promise.resolve([]),
      ]);
      const byEmail = new Map<string, UserRow>();
      for (const doc of profileDocs) {
        const parsed = await decodeProfileToUserRow(doc, sysKey);
        if (parsed) {
          const profileId = profileDocIdForEmail(parsed.row.email, sysKey);
          this.profilePartCounts.set(profileId, parsed.partCount);
          this.profileStoredEmails.set(profileId, parsed.storedEmail);
          byEmail.set(parsed.row.email, parsed.row);
        }
      }
      for (const remote of rbacList ?? []) {
        const email = remote.email.trim().toLowerCase();
        const prev = byEmail.get(email);
        byEmail.set(email, {
          ...(prev ?? {
            email,
            role: remote.role,
            active: remote.active,
            updatedAt: remote.updatedAt,
          }),
          role: remote.role,
          active: remote.active,
          ...(remote.authProviderUid ? { authProviderUid: remote.authProviderUid } : {}),
          ...(remote.legacyUserId ? { legacyUserId: remote.legacyUserId } : {}),
          ...(remote.inviteSentAt ? { inviteSentAt: remote.inviteSentAt } : {}),
          updatedAt:
            remote.updatedAt && (!prev?.updatedAt || remote.updatedAt > prev.updatedAt)
              ? remote.updatedAt
              : (prev?.updatedAt ?? remote.updatedAt),
        });
      }
      list = Array.from(byEmail.values()) as unknown as Row[];
    } else {
      throw Error('Invalid record collection');
    }

    this.loaded.set(name, list);
    this.rememberInitial(name, list);
    return list;
  }

  async documentMetadata(): Promise<Row[]> {
    return (await this.rows('documents')).map(documentMetadata);
  }

  async appendAudit(values: Row[]): Promise<boolean> {
    if (this.loaded.has('audit_logs')) return false;
    for (const raw of values) {
      const row: AuditRow = {
        id: String(raw.id),
        documentId: (raw.documentId as string | null) ?? null,
        documentNo: (raw.documentNo as string | null) ?? null,
        action: String(raw.action ?? ''),
        actorId: String(raw.actorId ?? ''),
        actorEmail: String(raw.actorEmail ?? ''),
        details: String(raw.details ?? ''),
        createdAt: String(raw.createdAt ?? new Date().toISOString()),
      };
      if (this.pendingAudits.some(old => old.id === row.id)) {
        throw Error('Duplicate record audit_logs');
      }
      this.pendingAudits.push(row);
    }
    this.dirty.add('audit_logs');
    return true;
  }

  async change(name: string, rows: Row[]): Promise<void> {
    this.loaded.set(name, rows);
    this.dirty.add(name);
  }

  async statistics() {
    const meta = await this.ensureMeta();
    const counts: Record<string, number> = {};
    let payloadBytes = 0;
    await Promise.all(
      recordTables.map(async (t) => {
        const list = await this.rows(t.tableName);
        counts[t.tableName] = list.length;
        payloadBytes += Buffer.byteLength(JSON.stringify(list), 'utf8');
      }),
    );
    return { ...storageHealth(counts, payloadBytes), recovery: meta.recovery ?? null };
  }

  async commit(): Promise<boolean> {
    if (!this.dirty.size && !this.metadataDirty) return true;
    const meta = await this.ensureMeta();
    if (meta.verified === false) {
      throw Error('Storage verification is incomplete; writes remain paused.');
    }

    const writes: FirestoreCommitWrite[] = [];
    const sysKey = systemEmailKey();
    const callerEmail = decodeJwtEmail(getActiveFirestoreToken());
    const callerIsSuper = Boolean(callerEmail && callerEmail === superAdminEmail());

    for (const name of this.dirty) {
      if (name === 'audit_logs' && !this.loaded.has('audit_logs')) {
        for (const audit of this.pendingAudits) {
          writes.push(
            buildSetWrite(`studio_audit_logs/${audit.id}`, encodeAuditRow(audit), { exists: false }),
          );
        }
        continue;
      }

      const pk = primary(name);
      const nextRows = this.loaded.get(name) ?? [];
      const prevMap = this.initialRows.get(name) ?? new Map<string, Row>();
      const nextMap = new Map<string, Row>();

      for (const row of nextRows) {
        const key = String(row[pk]);
        nextMap.set(key, row);
        const prev = prevMap.get(key);
        if (prev && JSON.stringify(prev) === JSON.stringify(row)) continue;

        if (name === 'documents') {
          writes.push(
            buildSetWrite(`studio_documents/${key}`, encodeDocumentRow(row as unknown as DocumentRow)),
          );
        } else if (name === 'document_revisions') {
          if (!prev) {
            writes.push(
              buildSetWrite(
                `studio_revisions/${key}`,
                encodeRevisionRow(row as unknown as RevisionRow),
                { exists: false },
              ),
            );
          }
        } else if (name === 'audit_logs') {
          if (!prev) {
            writes.push(
              buildSetWrite(
                `studio_audit_logs/${key}`,
                encodeAuditRow(row as unknown as AuditRow),
                { exists: false },
              ),
            );
          }
        } else if (name === 'document_sequences') {
          writes.push(
            buildSetWrite(
              `studio_sequences/${encodeSequenceDocId(key)}`,
              encodeSequenceRow(row as unknown as SequenceRow),
            ),
          );
        } else if (name === 'withholding_records') {
          const prevParts = this.whtPartCounts.get(key) ?? 0;
          writes.push(...buildWithholdingWrites(row as unknown as WhtStored, prevParts));
        } else if (name === 'app_users') {
          const email = key.trim().toLowerCase();
          const profileId = profileDocIdForEmail(email, sysKey);
          const canWrite =
            profileId === SYSTEM_PROFILE_DOC_ID ||
            callerIsSuper ||
            (callerEmail && callerEmail === profileId);
          if (canWrite) {
            const prevParts = this.profilePartCounts.get(profileId) ?? 0;
            const storedEmail = this.profileStoredEmails.get(profileId);
            writes.push(...buildProfileWrites(row as unknown as UserRow, sysKey, prevParts, storedEmail));
          }
        }
      }

      if (name === 'app_users' && callerIsSuper) {
        for (const oldKey of prevMap.keys()) {
          if (!nextMap.has(oldKey)) {
            const email = oldKey.trim().toLowerCase();
            const profileId = profileDocIdForEmail(email, sysKey);
            if (profileId !== SYSTEM_PROFILE_DOC_ID && profileId !== superAdminEmail()) {
              const prevParts = this.profilePartCounts.get(profileId) ?? 0;
              writes.push(buildDeleteWrite(`studio_profiles/${profileId}`));
              for (let i = 0; i < prevParts; i++) {
                writes.push(buildDeleteWrite(`studio_profiles/${profileId}/parts/${i}`));
              }
            }
          }
        }
      }
    }

    const commitId = crypto.randomUUID();
    const nextMeta: StudioMetaRecord = {
      ...meta,
      format: 'OPTIMA_FIRESTORE_V1',
      revision: meta.revision + 1,
      commitId,
      committedAt: Date.now(),
      verified: true,
    };
    const metaWrite = buildSetWrite(
      `${STUDIO_META_COLLECTION}/${STUDIO_META_DOC_ID}`,
      encodeStudioMeta(nextMeta),
      meta.updateTime ? { updateTime: meta.updateTime } : { exists: false },
    );

    try {
      const BATCH_LIMIT = 400;
      if (writes.length + 1 <= BATCH_LIMIT) {
        await fsCommit([...writes, metaWrite]);
      } else {
        const firstBatch = writes.slice(0, BATCH_LIMIT - 1);
        await fsCommit([...firstBatch, metaWrite]);
        for (let i = BATCH_LIMIT - 1; i < writes.length; i += BATCH_LIMIT) {
          await fsCommit(writes.slice(i, i + BATCH_LIMIT));
        }
      }
      return true;
    } catch (error) {
      if (error instanceof FirestoreConflictError) {
        return false;
      }
      throw error;
    }
  }
}

class RecordContext implements StoreContext {
 manifest:Manifest;etag:string|null;loaded=new Map<string,Row[]>();dirty=new Set<string>();initializing=false;metadataDirty=false;
 private constructor(manifest:Manifest,etag:string|null){this.manifest=manifest;this.etag=etag;}
 static async open():Promise<RecordContext>{const object=await env.BUCKET.get(STORE_KEY);const manifest:Manifest=object?await object.json<Manifest>():{format:'OPTIMA_R2_RECORDS_V1',revision:0,commitId:'',tables:Object.fromEntries(recordTables.map(t=>[t.tableName,Array(SHARDS).fill(null)]))};if(manifest.format!=='OPTIMA_R2_RECORDS_V1'||!Number.isSafeInteger(manifest.revision))throw Error('Record store format is invalid');
 if(!Object.prototype.hasOwnProperty.call(manifest.tables,'withholding_records'))manifest.tables={...manifest.tables,withholding_records:Array(SHARDS).fill(null)};
 return new RecordContext(manifest,object?.etag??null);}

 async getRecovery(){return this.manifest.recovery??null;}
 async setRecovery(value:StudioRecoveryState|undefined){this.manifest={...this.manifest,recovery:value};this.metadataDirty=true;}
 async statistics(){const counts=Object.fromEntries(recordTables.map(t=>[t.tableName,(this.manifest.tables[t.tableName]??[]).reduce((s,p)=>s+(p?.count??0),0)]));const payloadBytes=Object.values(this.manifest.tables).flat().reduce((s,p)=>s+(p?.bytes??0),0);return {...storageHealth(counts,payloadBytes),recovery:this.manifest.recovery??null};}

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
async function current():Promise<StoreContext>{
  const active = context.getStore();
  if (active) return active;
  return isFirestoreRecordStoreEnabled() ? new FirestoreRecordContext() : await RecordContext.open();
}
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
 async recovery(){return (await current()).getRecovery();},
 async setRecovery(value:StudioRecoveryState|undefined){const ctx=await current();if(!context.getStore())throw Error('Atomic handler required');await ctx.setRecovery(value);},
 select<S extends Projection|undefined=undefined>(selection?:S){return {from<T extends AnyTable>(table:T){return new Query<S extends Projection?Projected<S>:T['$inferSelect']>(table,selection);}};},
 insert<R extends Row>(table:Table<R>){return {values(value:Partial<R>|Partial<R>[]){return new Write(table,(Array.isArray(value)?value:[value]) as R[],'insert');}};},
 update<R extends Row>(table:Table<R>){return {set(value:Row){return new Write(table,value,'update');}};},
 delete<R extends Row>(table:Table<R>){return {where(filter:Predicate){return new Write(table,{},'delete').where(filter);}};},
 async batch<const T extends readonly PromiseLike<unknown>[]>(commands:T):Promise<{[K in keyof T]:Awaited<T[K]>}>{const result:unknown[]=[];for(const cmd of commands)result.push(await cmd);return result as {[K in keyof T]:Awaited<T[K]>};},
 async statistics(){return (await current()).statistics();}
 };}

export function storageHandler<F extends (...args:never[])=>Promise<Response>>(handler:F,options:{recovery?:boolean}={}):F{
  return (async(...args:unknown[])=>{
    const req = args[0] instanceof Request ? args[0] : undefined;
    const initialToken = extractRequestBearerToken(req) ?? getActiveFirestoreToken();
    return runWithFirestoreToken(initialToken, async () => {
      const useFirestore = isFirestoreRecordStoreEnabled();
      for(let attempt=0;attempt<12;attempt++){
        try{
          if (useFirestore) {
            const ctx = new FirestoreRecordContext();
            const response = await context.run(ctx, () =>
              handler(...(args.map(arg => arg instanceof Request ? arg.clone() : arg) as Parameters<F>)),
            );
            if (!response.ok || (!ctx.dirty.size && !ctx.metadataDirty)) return response;
            const meta = await ctx.ensureMeta();
            if (meta.verified === false) {
              return Response.json({error:'Storage verification is incomplete; writes remain paused.'},{status:503});
            }
            if (meta.recovery && !options.recovery) {
              return Response.json({error:'Recovery in progress; writes paused.'},{status:503});
            }
            if (await ctx.commit()) return response;
          } else {
            const ctx=await RecordContext.open();
            if(ctx.manifest.migration?.verified===false)return Response.json({error:'Storage verification is incomplete; writes remain paused.'},{status:503});
            if(ctx.manifest.recovery&&!options.recovery&&args[0] instanceof Request&&!['GET','HEAD'].includes(args[0].method))return Response.json({error:'Recovery in progress. Writes are paused; your draft is preserved.'},{status:503});
            const response=await context.run(ctx,()=>handler(...(args.map(arg=>arg instanceof Request?arg.clone():arg) as Parameters<F>)));
            if(!response.ok||!ctx.dirty.size&&!ctx.metadataDirty)return response;
            if(ctx.manifest.recovery&&!options.recovery)return Response.json({error:'Recovery in progress; writes paused.'},{status:503});
            if(await ctx.commit())return response;
          }
        }catch(error){
          if (error instanceof FirestoreAuthRequiredError || error instanceof FirestoreUnauthenticatedError) {
            console.warn('record storage auth expired', error.message);
            return Response.json(
              {
                code: 'FIRESTORE_AUTH_EXPIRED',
                error: 'เซสชันยืนยันตัวตนหมดอายุ กรุณารีเฟรชหน้าหรือออกจากระบบแล้วเข้าสู่ระบบใหม่ (ข้อมูลที่กรอกยังอยู่) / Authentication session expired. Please refresh or sign in again.',
              },
              { status: 401, headers: { 'Cache-Control': 'no-store' } },
            );
          }
          if (error instanceof FirestorePermissionError) {
            console.error('record storage permission denied', error);
            return Response.json(
              {
                code: 'FIRESTORE_PERMISSION_DENIED',
                error: 'สิทธิ์การเข้าถึงฐานข้อมูลถูกปฏิเสธ กรุณาออกจากระบบแล้วเข้าสู่ระบบใหม่ หรือติดต่อผู้ดูแลระบบ / Database permission denied. Please sign in again.',
              },
              { status: 403, headers: { 'Cache-Control': 'no-store' } },
            );
          }
          if (
            !(error instanceof FirestoreConflictError) &&
            !/10058|10031|10043|TooManyRequests|ServiceUnavailable|FAILED_PRECONDITION|ABORTED|429|503/.test(String(error))
          ) {
            console.error('record storage',error);
            return Response.json({error:'Record storage is unavailable. No partial records were published; your draft is preserved.'},{status:503});
          }
        }
        await new Promise(resolve=>setTimeout(resolve,useFirestore?250+Math.floor(Math.random()*200):1100+Math.floor(Math.random()*200)));
      }
      return Response.json({error:'Concurrent updates exceeded retry budget. Your draft is preserved; retry.'},{status:409});
    });
  }) as unknown as F;
}

export async function initializeRecords(tables:Record<string,Row[]>,migration:Record<string,unknown>){const ctx=context.getStore();if(!ctx||!(ctx instanceof RecordContext)||ctx.etag)throw Error('Record storage is already initialized');ctx.initializing=true;ctx.manifest.migration=migration;for(const table of recordTables)await ctx.change(table.tableName,tables[table.tableName]??[]);}
