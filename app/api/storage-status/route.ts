import {pendingViewAudits,retryViewAudits} from '../../../lib/view-audit';
import {storageHandler,getDb,verifyRecordStorage} from '../../../db';
import {getAllowedUser,isAdmin} from '../../../lib/authorization';
export const GET=storageHandler(async(request:Request)=>{const user=await getAllowedUser();if(!user||!await isAdmin(user))return Response.json({error:'Admin access required'},{status:403});try{const stats=await getDb().statistics(),pendingAudit=await pendingViewAudits();const verified=new URL(request.url).searchParams.get('verify')==='1'?await verifyRecordStorage():undefined;return Response.json({mode:'r2',...stats,pendingAudit,verified},{headers:{'Cache-Control':'no-store'}});}catch{return Response.json({error:'Storage check unavailable'},{status:503});}});

export async function POST(){const user=await getAllowedUser();if(!user||!await isAdmin(user))return Response.json({error:'Admin access required'},{status:403});try{return Response.json(await retryViewAudits());}catch(error){return Response.json({error:error instanceof Error?error.message:'Unable to retry activity'},{status:503});}}
