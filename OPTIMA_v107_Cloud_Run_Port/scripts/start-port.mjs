import { spawn } from "node:child_process";
import { cp } from "node:fs/promises";
import { resolve } from "node:path";
const args=process.argv.slice(2);
const local=process.env.OPTIMA_RUNTIME==="local";
if(local&&process.env.K_SERVICE)throw Error("Local demo is not permitted on Cloud Run");
if(!local)for (const name of ["OPTIMA_GCS_BUCKET","OPTIMA_IAP_AUDIENCE","OPTIMA_BOOTSTRAP_EMAIL"])if(!process.env[name]?.trim())throw Error(name+" is required");
const hostname=local?"127.0.0.1":"0.0.0.0", port=process.env.PORT||"8080";
let command, cwd=process.cwd();
if(args[0]==="dev"){
 command=["node_modules/next/dist/bin/next","dev","--hostname",hostname,"--port",port,...args.slice(1)];
}else{
 await cp(".next/static",".next/standalone/.next/static",{recursive:true});
 await cp("public",".next/standalone/public",{recursive:true});
 cwd+=""+"/.next/standalone";
 command=["server.js"];
}
const cli=spawn(process.execPath,command,{cwd,stdio:"inherit",env:{...process.env,HOSTNAME:hostname,PORT:port,...(local?{OPTIMA_LOCAL_STORE:resolve(process.env.OPTIMA_LOCAL_STORE||".optima-local")}: {})}});
for(const signal of ["SIGTERM","SIGINT"])process.on(signal,()=>cli.kill(signal));
cli.on("exit",code=>{process.exitCode=code??0});
