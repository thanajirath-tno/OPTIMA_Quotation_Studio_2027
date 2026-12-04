import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import {verifyIap,verifiedUser} from "./identity.ts";
test("Google identity is bound to the signed issuer, key, audience and expiry",async()=>{
 const {publicKey,privateKey}=generateKeyPairSync("ec",{namedCurve:"P-256"});
 const keys=[{...publicKey.export({format:"jwk"}),kid:"fixture"}], audience="/projects/123/locations/asia-southeast1/services/optima";
 const now=10000;
 const encode=v=>Buffer.from(JSON.stringify(v)).toString("base64url");
 const claims={iss:"https://cloud.google.com/iap",aud:audience,sub:"google-sub",email:"Admin@example.com",iat:now-10,exp:now+60};
 function token(overrides={}){
  const body=encode({alg:"ES256",kid:"fixture"})+"."+encode({...claims,...overrides});
  return body+"."+sign("sha256",Buffer.from(body),{key:privateKey,dsaEncoding:"ieee-p1363"}).toString("base64url");
 }
 assert.equal(verifyIap(token(),audience,keys,now)?.email,"admin@example.com");
 assert.equal(verifyIap(token(),audience+"-other",keys,now),null);
 assert.equal(verifyIap(token({iat:now-200,exp:now-100}),audience,keys,now),null);
 assert.equal(verifyIap(token({iss:"https://example.com"}),audience,keys,now),null);
 const parts=token().split(".");parts[1]=encode({...claims,email:"forged@example.com"});
 assert.equal(verifyIap(parts.join("."),audience,keys,now),null);
 const previous=process.env.K_SERVICE;
 process.env.K_SERVICE="fixture-cloud-service";
 try{ assert.equal(await verifiedUser(new Headers({"oai-authenticated-user-email":"admin@example.com","x-goog-authenticated-user-email":"accounts.google.com:admin@example.com"})),null); }
 finally{if(previous===undefined)delete process.env.K_SERVICE;else process.env.K_SERVICE=previous;}
});
