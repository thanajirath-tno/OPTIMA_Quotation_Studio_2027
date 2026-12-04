if(process.env.OPTIMA_RUNTIME==="local")throw Error("Local demo is disabled in the Cloud Run image");
for(const key of ["OPTIMA_BOOTSTRAP_EMAIL","OPTIMA_GCS_BUCKET","OPTIMA_IAP_AUDIENCE"]){
 if(!process.env[key]?.trim()) throw Error(key+" must be configured");
}
await import("./server.js");
