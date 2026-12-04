import {getDb,storageHandler,verifyRecordStorage} from '../../../db';
import {getAllowedUser,isAdmin} from '../../../lib/authorization';
import {readJsonObject,requestInputResponse} from '../../../lib/request-input';
export const GET=storageHandler(async()=>{const user=await getAllowedUser();if(!user||!await isAdmin(user))return Response.json({error:'Admin access required'},{status:403});return Response.json({recovery:await getDb().recovery()},{headers:{'Cache-Control':'no-store'}});});
export const POST=storageHandler(async(request:Request)=>{
 const user=await getAllowedUser();if(!user||!await isAdmin(user))return Response.json({error:'Admin access required'},{status:403});let input;try{input=await readJsonObject(request,4096);}catch(e){return requestInputResponse(e)??Response.json({error:'Unable to read recovery request'},{status:400});}
 const db=getDb(),current=await db.recovery();
 if(input.action==='begin'){
  if(current&&current.owner!==user.userId)return Response.json({error:'Recovery belongs to another administrator'},{status:409});
  const recovery=current??{id:crypto.randomUUID(),owner:user.userId,email:user.email,startedAt:new Date().toISOString()};if(!current)await db.setRecovery(recovery);return Response.json({recovery});
 }
 if(input.action==='finish'&&input.reviewed===true){if(!current||input.id!==current.id)return Response.json({error:'Recovery session changed; refresh before finishing'},{status:409});if(!await verifyRecordStorage())return Response.json({error:'Storage verification failed; recovery stays active'},{status:409});await db.setRecovery(undefined);return Response.json({recovery:null});}
 return Response.json({error:'Invalid recovery action'},{status:400});
},{recovery:true});
