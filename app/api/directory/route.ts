import {storageHandler,getDb} from '../../../db';
import {eq} from '../../../db/query';
import {appUsers,auditLogs} from '../../../db/schema';
import {getAllowedUser,isAdmin,BOOTSTRAP_ADMIN} from '../../../lib/authorization';
import {emptyDirectory,validDirectory} from '../../../lib/business-directory';
import {readJsonObject,requestInputResponse} from '../../../lib/request-input';
export const dynamic='force-dynamic';
export const GET=storageHandler(async()=>{if(!await getAllowedUser())return Response.json({error:'Unauthorized'},{status:401});const [row]=await getDb().select().from(appUsers).where(eq(appUsers.email,BOOTSTRAP_ADMIN)).limit(1);return Response.json({directory:row?.businessDirectory??emptyDirectory()},{headers:{'Cache-Control':'no-store'}});});
export const POST=storageHandler(async(request:Request)=>{
 const user=await getAllowedUser();if(!user||!await isAdmin(user))return Response.json({error:'Administrator access required'},{status:403});
 let input;try{input=await readJsonObject(request,1100000);}catch(e){return requestInputResponse(e)??Response.json({error:'Invalid request'},{status:400});}
 if(!validDirectory(input))return Response.json({error:'Check required fields, duplicate names/tax ID + branch, contact email, prices and directory limits (500 entries per list / 1 MB). ไม่สามารถบันทึกข้อมูลซ้ำหรือไม่ครบได้'},{status:400});
 const db=getDb(),[old]=await db.select().from(appUsers).where(eq(appUsers.email,BOOTSTRAP_ADMIN)).limit(1),current=old?.businessDirectory??emptyDirectory();
 if(input.revision!==current.revision)return Response.json({error:'Directory changed. Your edits are retained; reload the latest directory before saving. ข้อมูลถูกแก้ไขแล้ว กรุณาโหลดฉบับล่าสุด'},{status:409});
 const directory={...input,revision:current.revision+1},now=new Date().toISOString();
 await db.batch([db.insert(appUsers).values({email:BOOTSTRAP_ADMIN,role:old?.role??'ADMIN',active:old?.active??true,updatedAt:now,businessDirectory:directory}).onConflictDoUpdate({target:appUsers.email,set:{businessDirectory:directory,updatedAt:now}}),db.insert(auditLogs).values({id:crypto.randomUUID(),action:'BUSINESS_DIRECTORY_UPDATED',actorId:user.userId,actorEmail:user.email,details:`Customers ${directory.customers.length}, services ${directory.services.length}`,createdAt:now})]);
 return Response.json({directory});
});
