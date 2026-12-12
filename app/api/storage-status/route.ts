import {pendingViewAudits,retryViewAudits} from '../../../lib/view-audit';
import {storageHandler,getDb,verifyRecordStorage} from '../../../db';
import {requireApiUser} from '../../../lib/authorization';
import {isFirestoreRecordStoreEnabled} from '../../../lib/firestore-context';
export const GET=storageHandler(async(request:Request)=>{const auth=await requireApiUser(request);if(!auth.ok)return auth.response;try{const stats=await getDb().statistics(),pendingAudit=await pendingViewAudits();const verified=new URL(request.url).searchParams.get('verify')==='1'?await verifyRecordStorage():undefined;return Response.json({mode:isFirestoreRecordStoreEnabled()?'firestore':'r2',...stats,pendingAudit,verified},{headers:{'Cache-Control':'no-store'}});}catch{return Response.json({error:'Storage check unavailable'},{status:503});}});

export const POST=storageHandler(async(request:Request)=>{const auth=await requireApiUser(request);if(!auth.ok)return auth.response;try{return Response.json(await retryViewAudits(),{headers:{'Cache-Control':'no-store'}});}catch(error){return Response.json({error:error instanceof Error?error.message:'Unable to retry activity'},{status:503,headers:{'Cache-Control':'no-store'}});}});
