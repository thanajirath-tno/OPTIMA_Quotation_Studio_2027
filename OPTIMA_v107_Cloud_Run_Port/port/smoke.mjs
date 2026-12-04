import {spawn} from "node:child_process";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import assert from "node:assert/strict";
const dir=await mkdtemp(join(tmpdir(),"optima-smoke-"));
const servers=[];
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function start(port,store,signedOut=false){
 const base="http://127.0.0.1:"+port;
 const env={...process.env,OPTIMA_RUNTIME:"local",OPTIMA_LOCAL_STORE:join(dir,store),OPTIMA_LOCAL_SIGNED_OUT:signedOut?"1":"0",PORT:String(port)};
 const child=spawn(process.execPath,["scripts/start-port.mjs"],{env,stdio:"pipe"});servers.push(child);
 let logs="";
 child.stdout.on("data",d=>logs+=d);child.stderr.on("data",d=>logs+=d);
 for(let i=0;i<80;i++){
  try{ const res=await fetch(base);if(res.ok)return {base,home:await res.text()};throw Error("home "+res.status); }catch(error){if(child.exitCode!==null)throw Error(logs);await delay(150);}
 }
 throw Error("Server unavailable: "+logs);
}
async function req(base,path,method="GET",input,allowed=200){
 const headers={Origin:base};let body;
 if(input!==undefined){if(input instanceof ArrayBuffer)body=input;else {headers["Content-Type"]="application/json";body=JSON.stringify(input);}}
 const response=await fetch(base+path,{method,headers,body,redirect:"manual"});
 if(response.status!==allowed)throw Error(method+" "+path+" expected "+allowed+" got "+response.status+": "+(await response.text()).slice(0,250));
 return response;
}
const issueDate="2026-12-03";
const make=(type,no,amount,extra={})=>{
 const p={documentType:type,documentNo:no,issueDate,documentStatus:type==="RECEIPT"?"PAID":"ISSUED",clientCompany:"Migration QA",currency:"THB",priceMode:"EXCLUDE",vatRate:7,withholdingTaxRate:type==="QUOTATION"?0:3,items:[{id:"demo-line",mode:"QUANTITY",description:"Training QA",details:"First line\nSecond line",qty:1,unitPrice:amount,discount:0}],...(type==="RECEIPT"?{paymentDate:issueDate,paymentMethod:"Bank transfer",paymentReference:"QA reference"}:{}),...extra};
 return {...p,payload:p,requestId:"request-"+no};
};
const whtDraft=()=>({version:1,direction:'OUTGOING',status:'DRAFT',number:'',book:'',issueDate:'2026-10-14',payer:{name:'บริษัท ออพติมา คอนซัลติ้ง จำกัด',address:'7 อาคารซัมเมอร์ พอยท์ ชั้น 2 ห้อง 41 ซอยสุขุมวิท 69 แขวงพระโขนงเหนือ เขตวัฒนา กรุงเทพมหานคร',taxId:'0105562015900',kind:'COMPANY'},payee:{name:'นาย ทดสอบ ระบบ',address:'99 ถนนสุขุมวิท กรุงเทพมหานคร',taxId:'0105562015900',kind:'INDIVIDUAL'},lines:[{description:'ค่าบริการฝึกอบรม\nTraining services',category:'5',paymentDate:'2026-10-14',amount:10000,rate:3,mode:'DEDUCT',manualTax:0,manual:false}],form:'PND3',formSequence:'',reference:'QA payment',notes:'',accountingNote:'Accounting approved QA',paymentConfirmed:true,signatory:'Vincent Pourre',signatoryPosition:'Managing Director',sourceId:'',sourceNumber:'',sourceRevision:0,expectedTax:0,expectedBase:0,received:false,receivedTax:0,receivedBase:0,receivedTaxId:'',receivedNumber:'',receivedDate:'',remittance:{done:false,date:'',reference:''}});
try{
 const {base,home}=await start(4382,"source");
 assert.match(home,/Initialize empty storage/);
 await req(base,"/api/bootstrap","POST",undefined,303);
 assert.match(await (await req(base,"/")).text(),/app-boot|Create Document|Pricing Calculator/);
 assert.equal((await req(base,"/assets/quotation-studio/horizontal.webp")).headers.get("content-type"),"image/webp");
 const save=async draft=>(await req(base,"/api/documents","POST",draft)).json();
 const quote=await save(make("QUOTATION","QT-202612-001",1000));
 const inv=await save(make("INVOICE","IN-202612-001",800,{relatedQuotationId:quote.id}));
 await req(base,"/api/documents/"+quote.id,"DELETE",undefined,409);
 const receiptInput=make("RECEIPT","RE-202612-001",500,{relatedQuotationId:quote.id,relatedInvoiceNo:inv.documentNo});
 const receipt=await save(receiptInput);
 assert.equal((await save(receiptInput)).id,receipt.id);
 const response=await req(base,"/api/documents/"+inv.id+"/reconciliation");
 const balances=await response.json();
 assert.match(JSON.stringify(balances),/PARTIAL/);
 await req(base,"/api/bootstrap","POST",undefined,409);
 const writeWht=async input=>(await (await req(base,"/api/withholding","POST",input)).json()).record;
 let wht=await writeWht({payload:whtDraft()});
 wht=await writeWht({id:wht.id,revision:wht.revision,action:"review"});
 wht=await writeWht({id:wht.id,revision:wht.revision,action:"issue"});
 const whtPdf=await req(base,"/api/withholding/print?id="+wht.id);
 assert.equal(whtPdf.headers.get("content-type"),"application/pdf");
 assert.ok((await whtPdf.arrayBuffer()).byteLength>10000);
 const snapshot=await (await req(base,"/api/backup")).arrayBuffer();
 const dest=(await start(4383,"target")).base;
 await req(dest,"/api/bootstrap","POST",undefined,303);
 await req(dest,"/api/backup","POST",snapshot);
 const existing=await (await req(dest,"/api/documents/"+receipt.id)).json();
 assert.equal(existing.document.totalMinor,53500);
 assert.match(JSON.stringify(existing),/First line/);
 const restoredWht=await (await req(dest,"/api/withholding?id="+wht.id)).json();
 assert.equal(restoredWht.record.payload.number,wht.payload.number);
 const signed=await start(4384,"source",true);
 assert.match(signed.home,/Continue with Google/);
 await req(signed.base,"/api/documents","GET",undefined,401);
 const result=await fetch(signed.base+"/api/documents",{headers:{"oai-authenticated-user-email":"demo-admin@example.invalid"}});
 assert.equal(result.status,401);
 console.log("PASS: Next production build rendered, initialized, saved QT/IN/RE, reconciled, replayed, rejected incorrect cancellation, produced a 50 Tawi PDF, restored across independent stores, and rejected unauthenticated requests.");
}finally{
 for(const child of servers)child.kill("SIGTERM");
 await delay(150);
 await rm(dir,{recursive:true,force:true});
}
