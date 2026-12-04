export type CustomerContact={id:string;name:string;email:string;phone:string};
export type CustomerEntry={id:string;company:string;branch:string;address:string;taxId:string;contacts:CustomerContact[];active:boolean};
export type ServiceEntry={id:string;name:string;details:string;unit:string;unitPrice:number|null;currency:'THB'|'USD'|'SGD';priceMode:'EXCLUDE'|'INCLUDE';mode:'QUANTITY'|'TEXT';active:boolean};
export type BusinessDirectory={revision:number;customers:CustomerEntry[];services:ServiceEntry[]};
export const emptyDirectory=():BusinessDirectory=>({revision:0,customers:[],services:[]});
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const text=(v:unknown,max:number,required=false)=>typeof v==='string'&&v.length<=max&&(!required||!!v.trim());
const id=(v:unknown)=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(v);
const keys=(v:Record<string,unknown>,expected:string[])=>Object.keys(v).length===expected.length&&expected.every(k=>k in v);
export function validDirectory(v:unknown):v is BusinessDirectory{
 if(!object(v)||!keys(v,['revision','customers','services'])||!Number.isSafeInteger(v.revision)||Number(v.revision)<0||!Array.isArray(v.customers)||!Array.isArray(v.services)||v.customers.length>500||v.services.length>500)return false;
 const ids=new Set<string>(),identities=new Set<string>();
 for(const r of v.customers){
  if(!object(r)||!keys(r,['id','company','branch','address','taxId','contacts','active'])||!id(r.id)||ids.has(String(r.id))||!text(r.company,240,true)||!text(r.branch,100)||!text(r.address,5000)||!text(r.taxId,100)||typeof r.active!=='boolean'||!Array.isArray(r.contacts)||r.contacts.length>20)return false;
  ids.add(String(r.id));const identity=(String(r.taxId).trim()||String(r.company).trim()).toLowerCase()+'|'+String(r.branch).trim().toLowerCase();if(identities.has(identity))return false;identities.add(identity);
  const contacts=new Set<string>();for(const c of r.contacts){if(!object(c)||!keys(c,['id','name','email','phone'])||!id(c.id)||contacts.has(String(c.id))||!text(c.name,500,true)||!text(c.phone,100)||!text(c.email,254)||c.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(c.email)))return false;contacts.add(String(c.id));}
 }
 ids.clear();identities.clear();for(const r of v.services){
  if(!object(r)||!keys(r,['id','name','details','unit','unitPrice','currency','priceMode','mode','active'])||!id(r.id)||ids.has(String(r.id))||!text(r.name,500,true)||!text(r.details,20000)||!text(r.unit,100)||!['THB','USD','SGD'].includes(String(r.currency))||!['INCLUDE','EXCLUDE'].includes(String(r.priceMode))||!['QUANTITY','TEXT'].includes(String(r.mode))||typeof r.active!=='boolean'||r.unitPrice!==null&&(typeof r.unitPrice!=='number'||!Number.isFinite(r.unitPrice)||r.unitPrice<0||r.unitPrice>1e11||Number(r.unitPrice.toFixed(2))!==r.unitPrice))return false;
  const identity=String(r.name).trim().toLowerCase();if(identities.has(identity))return false;identities.add(identity);ids.add(String(r.id));
 }
 return new TextEncoder().encode(JSON.stringify(v)).length<=1024*1024;
}
export function customerFields(customer:CustomerEntry,contact?:CustomerContact){return {clientCompany:customer.company,clientBranch:customer.branch,clientAddress:customer.address,clientTaxId:customer.taxId,contactName:contact?.name??'',contactEmail:contact?.email??'',contactPhone:contact?.phone??''};}
export function serviceItem(service:ServiceEntry,id:string){return {id,mode:service.mode,category:'',description:service.name,details:service.details,unit:service.unit,qty:service.mode==='TEXT'?0:1,unitPrice:service.mode==='TEXT'?0:service.unitPrice??0,discount:0};}
