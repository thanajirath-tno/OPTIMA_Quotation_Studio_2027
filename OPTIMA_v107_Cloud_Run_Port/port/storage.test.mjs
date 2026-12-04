import test from "node:test";
import assert from "node:assert/strict";
import Module from "node:module";
import {build} from "esbuild";
test("Cloud runtime ties exact bytes to generation and returns null when conditional write loses",async()=>{
 const result=await build({entryPoints:["port/runtime.ts"],bundle:true,write:false,platform:"node",format:"cjs",packages:"external"});
 const m=new Module(import.meta.url);m.filename=process.cwd()+"/storage-fixture.cjs";m.paths=Module._nodeModulePaths(process.cwd());m._compile(result.outputFiles[0].text,m.filename);
 const {BUCKET}=m.exports.env;
 const native=globalThis.fetch, old=process.env.OPTIMA_GCS_BUCKET, service=process.env.K_SERVICE;
 process.env.OPTIMA_GCS_BUCKET="qa-bucket";process.env.K_SERVICE="qa-service";
 try {
 const seen=[];
 globalThis.fetch=async(url,options)=>{
  const u=new URL(url);
  if(u.hostname==="metadata.google.internal")return Response.json({access_token:"fixture",expires_in:3600});
  assert.equal(new Headers(options.headers).get("authorization"),"Bearer fixture");
  seen.push([u,options]);
  if(options.method==="POST")return u.searchParams.get("ifGenerationMatch")==="42"?Response.json({generation:"43"}):new Response(null,{status:412});
  if(u.searchParams.has("alt")){assert.equal(u.searchParams.get("generation"),"42");return new Response('{"value":1}');}
  return Response.json({generation:"42",contentType:"application/json"});
 };
 const value=await BUCKET.get("data/key");
 assert.equal(value.etag,"42");
 assert.deepEqual(await value.json(),{value:1});
 assert.equal((await BUCKET.put("data/key","{}",{onlyIf:{etagMatches:"42"}})).etag,"43");
 assert.equal(await BUCKET.put("data/key","{}",{onlyIf:new Headers({"if-none-match":"*"})}),null);
 assert.equal(seen[3][0].searchParams.get("ifGenerationMatch"),"0");
 }finally{
  globalThis.fetch=native;
  if(old===undefined)delete process.env.OPTIMA_GCS_BUCKET;else process.env.OPTIMA_GCS_BUCKET=old;
  if(service===undefined)delete process.env.K_SERVICE;else process.env.K_SERVICE=service;
 }
});
