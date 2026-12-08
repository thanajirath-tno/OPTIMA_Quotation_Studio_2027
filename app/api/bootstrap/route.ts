import { initializeRecords,storageHandler,storageReady } from "../../../db";
import { getChatGPTUser } from "../../chatgpt-auth";
import { bootstrapAdminEmail,normalizedEmail } from "../../../lib/authorization";

export async function POST(request:Request){
 const local=process.env.OPTIMA_RUNTIME==="local"||!process.env.OPTIMA_GCS_BUCKET;
 if(!local&&process.env.OPTIMA_ENABLE_BOOTSTRAP!=="1")return new Response(null,{status:404});
 const user=await getChatGPTUser();
 if(!user)return new Response(null,{status:401,headers:{"Cache-Control":"no-store"}});
 const bootstrapAdmin=bootstrapAdminEmail();
 if(!bootstrapAdmin||normalizedEmail(user.email)!==bootstrapAdmin)return new Response(null,{status:403,headers:{"Cache-Control":"no-store"}});
 const originHeader=request.headers.get("origin");
 const expectedOrigin=local?("http://127.0.0.1:"+(process.env.PORT||"3000")):process.env.OPTIMA_PUBLIC_ORIGIN;
 const hostHeader=request.headers.get("x-forwarded-host")||request.headers.get("host");
 let parsedOriginHost="";
 if(originHeader){try{parsedOriginHost=new URL(originHeader).host;}catch{return new Response(null,{status:403});}}
 const sameHost=Boolean(local&&parsedOriginHost&&hostHeader&&parsedOriginHost===hostHeader);
 if(!originHeader||(originHeader!==expectedOrigin&&!sameHost))return new Response(null,{status:403});
 const completed=await storageHandler(async(req:Request)=>{
  void req;
  if(await storageReady())return Response.json({error:"Storage is already initialized"},{status:409});
  await initializeRecords({}, {verified:true,platform:local?"local":"gcs",initializedAt:new Date().toISOString()});
  return new Response(null,{status:204});
 })(request);
 return completed.ok ? new Response(null,{status:303,headers:{Location:"/"}}) : completed;
}
