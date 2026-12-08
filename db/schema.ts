import type {WhtStored} from '../lib/withholding';
import type {BusinessDirectory} from '../lib/business-directory';
import type {DocumentDefaults,CompanySettings} from '../lib/settings';
/** SQL-free record shapes. Historical SQL schema is retained only in legacy/. */
export type DocumentRow = {id:string;documentNo:string;documentType:string;clientCompany:string;issueDate:string;currency:string;totalMinor:number;status:string;revision:number;payload:string;createdById:string;createdByEmail:string;updatedById:string;updatedByEmail:string;createdAt:string;updatedAt:string};
export type RevisionRow = {id:string;documentId:string;revision:number;payload:string;documentNo:string;status:string;createdAt:string;actorEmail:string};
export type AuditRow = {id:string;documentId:string|null;documentNo:string|null;action:string;actorId:string;actorEmail:string;details:string;createdAt:string};
export type IdentityConflict = { attemptedUid: string; detectedAt: string; reason: string };
export type UserRow = {email:string;role:string;active:boolean;updatedAt:string;legacyUserId?:string;authProviderUid?:string;authLinkedAt?:string;identityConflict?:IdentityConflict|null;inviteSentAt?:string;issuerProfile?:{name:string;position:string;phone:string};documentDefaults?:DocumentDefaults;companySettings?:CompanySettings;businessDirectory?:BusinessDirectory};
export type SequenceRow = {key:string;lastNumber:number;updatedAt:string};
export type Column<T=unknown> = {key:string;value:(row:Record<string,unknown>)=>T};
export type Table<R extends Record<string,unknown>=Record<string,unknown>> = {[K in keyof R]:Column<R[K]>}&{tableName:string;$inferSelect:R;$inferInsert:R};
function table<R extends Record<string,unknown>>(name:string,keys:Array<keyof R>):Table<R>{return Object.assign({tableName:name},Object.fromEntries(keys.map(key=>[key,{key,value:(row:Record<string,unknown>)=>row[String(key)]}]))) as Table<R>;}
export const documents=table<DocumentRow>('documents',['id','documentNo','documentType','clientCompany','issueDate','currency','totalMinor','status','revision','payload','createdById','createdByEmail','updatedById','updatedByEmail','createdAt','updatedAt']);
export const documentRevisions=table<RevisionRow>('document_revisions',['id','documentId','revision','payload','documentNo','status','createdAt','actorEmail']);
export const auditLogs=table<AuditRow>('audit_logs',['id','documentId','documentNo','action','actorId','actorEmail','details','createdAt']);
export const appUsers=table<UserRow>('app_users',['email','role','active','updatedAt','legacyUserId','authProviderUid','authLinkedAt','identityConflict','inviteSentAt','issuerProfile','documentDefaults','companySettings','businessDirectory']);
export const documentSequences=table<SequenceRow>('document_sequences',['key','lastNumber','updatedAt']);
export const withholdingRecords=table<WhtStored>('withholding_records',['id','revision','payload','createdBy','createdAt','updatedAt']);
export const recordTables=[documents,documentRevisions,auditLogs,appUsers,documentSequences,withholdingRecords];
