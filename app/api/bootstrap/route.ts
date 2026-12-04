import { initializeRecords,storageHandler,storageReady } from "../../../db";
import { getChatGPTUser } from "../../chatgpt-auth";
import { BOOTSTRAP_ADMIN,normalizedEmail } from "../../../lib/authorization";

export async function POST(request:Request){
 const local=process.env.OPTIMA_RUNTIME==="local"||!process.env.OPTIMA_GCS_BUCKET;
 if(!local&&process.env.OPTIMA_ENABLE_BOOTSTRAP!=="1")return new Response(null,{status:404});
 const user=await getChatGPTUser();
 if(!user||!BOOTSTRAP_ADMIN||normalizedEmail(user.email)!==BOOTSTRAP_ADMIN)return new Response(null,{status:403});
 const originHeader=request.headers.get("origin");
 const expectedOrigin=local?("http://127.0.0.1:"+(process.env.PORT||"3000")):process.env.OPTIMA_PUBLIC_ORIGIN;
 const hostHeader=request.headers.get("x-forwarded-host")||request.headers.get("host");
 const sameHost=Boolean(local&&originHeader&&hostHeader&&new URL(originHeader).host===hostHeader);
 if(!originHeader||(originHeader!==expectedOrigin&&!sameHost))return new Response(null,{status:403});
 const completed=await storageHandler(async(req:Request)=>{
  void req;
  if(await storageReady())return Response.json({error:"Storage is already initialized"},{status:409});
  await initializeRecords({}, {verified:true,platform:local?"local":"gcs",initializedAt:new Date().toISOString()});
  return new Response(null,{status:204});
 })(request);
 return completed.ok ? new Response(null,{status:303,headers:{Location:"/"}}) : completed;
}
