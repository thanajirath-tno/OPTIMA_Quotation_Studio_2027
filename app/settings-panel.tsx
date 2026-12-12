'use client';
import {type ChangeEvent,useEffect,useRef,useState} from 'react';
import IssuerProfileForm from './issuer-profile';
import BusinessDirectoryPanel from './business-directory';
import StorageStatus from './storage-status';
import AccessManager from './access-manager';
import {fetchWithAuth,parseApiBody} from '../lib/api-read';
import {useAuthenticatedSignatureSrc} from '../lib/use-signature-src';
import type {IssuerProfile} from '../lib/issuer-profile';
import {companyTextFields,type CompanySettings,type DocumentDefaults,validCompanySettings,validDocumentDefaults} from '../lib/settings';
export default function SettingsPanel({lang,email,role,isSuperAdmin,profile,defaults,company,ready,error,onRetry,onProfile,onDefaults,onCompany,onDirty}:{lang:'th'|'en';email:string;role:'ADMIN'|'USER';isSuperAdmin?:boolean;profile:IssuerProfile|null;defaults:DocumentDefaults;company:CompanySettings;ready:boolean;error:string;onRetry:()=>void;onProfile:(p:IssuerProfile)=>void;onDefaults:(p:DocumentDefaults)=>void;onCompany:(p:CompanySettings)=>void;onDirty:(dirty:boolean)=>void}){
 const canManageUsers=typeof isSuperAdmin==='boolean'?isSuperAdmin:email.trim().toLowerCase()==='thanajirath@optima-training.com';
 const [section,setSection]=useState('0');
 const [directoryDirty,setDirectoryDirty]=useState(false);
 const [accessDirty,setAccessDirty]=useState(false),[profileDirty,setProfileDirty]=useState(false),[messageKind,setMessageKind]=useState(''),[messageIsError,setMessageIsError]=useState(false);
 const th=lang==='th';const [personal,setPersonal]=useState(defaults),[organization,setOrganization]=useState(company),[pendingSignatureDataUrl,setPendingSignatureDataUrl]=useState(''),[readingSignature,setReadingSignature]=useState(false),[busy,setBusy]=useState(''),[message,setMessage]=useState('');const edited=useRef({personal:false,company:false});
 const companyDirty=Boolean(pendingSignatureDataUrl)||JSON.stringify(organization)!==JSON.stringify(company);
 useEffect(()=>{onDirty(directoryDirty||accessDirty||profileDirty||JSON.stringify(personal)!==JSON.stringify(defaults)||companyDirty);},[directoryDirty,accessDirty,profileDirty,personal,defaults,companyDirty,onDirty]);
 useEffect(()=>{if(!edited.current.personal)setPersonal(defaults);},[defaults]);useEffect(()=>{if(!edited.current.company){setOrganization(company);setPendingSignatureDataUrl('');}},[company]);
 function handleSignatureFile(event:ChangeEvent<HTMLInputElement>){
  const file=event.target.files?.[0];event.target.value='';if(!file)return;
  if(!['image/png','image/jpeg','image/jpg','image/webp'].includes(file.type)||file.size>1_572_864){setMessageKind('company');setMessageIsError(true);setMessage(th?'รองรับ PNG, JPG, WebP ขนาดไม่เกิน 1.5 MB':'Use PNG, JPG or WebP up to 1.5 MB.');return;}
  setReadingSignature(true);setMessage('');setMessageIsError(false);
  const reader=new FileReader();
  const failed=()=>{setReadingSignature(false);setMessageKind('company');setMessageIsError(true);setMessage(th?'อ่านไฟล์ลายเซ็นไม่สำเร็จ กรุณาเลือกไฟล์ใหม่':'Unable to read the signature. Select the file again.');};
  reader.onerror=failed;reader.onabort=failed;
  reader.onload=()=>{setReadingSignature(false);if(typeof reader.result!=='string'){failed();return;}edited.current.company=true;setPendingSignatureDataUrl(reader.result.replace(/^data:image\/jpg;base64,/i,'data:image/jpeg;base64,'));};
  try{reader.readAsDataURL(file);}catch{failed();}
 }
 function removeCompanySignature(){edited.current.company=true;setPendingSignatureDataUrl('');setOrganization(p=>({...p,signatureKey:''}));setMessage('');}
 async function save(kind:'personal'|'company'){
  setBusy(kind);setMessageKind(kind);setMessage('');setMessageIsError(false);
  try{
   let value:DocumentDefaults|CompanySettings=kind==='personal'?personal:organization;
   if(kind==='company'){
    let nextCompany:CompanySettings={...organization};
    if(pendingSignatureDataUrl){
     const upload=await fetchWithAuth('/api/signatures',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({dataUrl:pendingSignatureDataUrl})});
     const uploaded=await parseApiBody<{key?:string;error?:string}>(upload);
     if(!upload.ok||!uploaded.key){
      if(upload.status===401)throw Error(th?'เซสชันหมดอายุ กรุณารีเฟรชหน้าหรือออกจากระบบแล้วเข้าสู่ระบบใหม่':'Your session has expired. Please refresh or sign in again.');
      throw Error(uploaded.error||(th?'อัปโหลดลายเซ็นไม่สำเร็จ':'Signature upload failed.'));
     }
     nextCompany={...nextCompany,signatureKey:uploaded.key};
    }
    if(!nextCompany.signatureKey)delete nextCompany.signatureKey;
    value=nextCompany;
   }
   const r=await fetchWithAuth('/api/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind,value})});
   const data=await parseApiBody<{value:DocumentDefaults & CompanySettings;error?:string}>(r);
   if(!r.ok||!(kind==='personal'?validDocumentDefaults(data.value):validCompanySettings(data.value))){
    if(r.status===401)throw Error(th?'เซสชันหมดอายุ กรุณารีเฟรชหน้าหรือออกจากระบบแล้วเข้าสู่ระบบใหม่':'Your session has expired. Please refresh or sign in again.');
    throw Error(data.error||(th?'บันทึกการตั้งค่าไม่สำเร็จ':'Unable to save settings'));
   }
   edited.current[kind]=false;
   if(kind==='personal')onDefaults(data.value);else{setPendingSignatureDataUrl('');setOrganization(data.value);onCompany(data.value);}
   setMessageIsError(false);
   setMessage(th?'บันทึกแล้ว ใช้กับเอกสารใหม่เท่านั้น':'Saved. Applies to new documents only.');
  }catch(e){setMessageIsError(true);setMessage(e instanceof Error?e.message:(th?'บันทึกการตั้งค่าไม่สำเร็จ':'Unable to save settings'));}finally{setBusy('');}
 }
 const companySigSrc=useAuthenticatedSignatureSrc(organization.signatureKey,pendingSignatureDataUrl);
 const titles=th?['โพรไฟล์ผู้ออกเอกสาร','ค่าเริ่มต้นเอกสาร','ข้อมูลบริษัทและผู้ลงนาม','ผู้ใช้และสิทธิ์การใช้งาน','สำรองและกู้คืนข้อมูล']:['Issuer profile','Document defaults','Company and signatory','Users and access','Backup and restore'];
 const navItems=[
  {key:'0',title:titles[0]},
  {key:'1',title:titles[1]},
  {key:'2',title:titles[2]},
  ...(canManageUsers?[{key:'3',title:titles[3]}]:[]),
  {key:'4',title:titles[4]},
  {key:'directory',title:th?'ลูกค้าและคลังบริการ':'Customers and services'},
  {key:'storage',title:th?'สถานะข้อมูล':'Storage health'},
 ];
 return <section className="settings-view" data-settings-section={section}><p className="settings-intro">{th?'ค่าเริ่มต้นจะใช้เมื่อสร้างเอกสารใหม่ เอกสารเดิมและฉบับร่างจะคงข้อมูลเดิม':'Defaults apply when you create a new document. Existing documents and drafts retain their original values.'}</p><nav className="settings-links" aria-label={th?'หมวดการตั้งค่า':'Settings sections'}>{navItems.map(({key,title})=><button type="button" key={key} aria-current={section===key?'page':undefined} className={section===key?'active':''} onClick={()=>setSection(key)}>{title}{((key==='0'&&profileDirty)||(key==='1'&&JSON.stringify(personal)!==JSON.stringify(defaults))||(key==='2'&&companyDirty)||(key==='directory'&&directoryDirty)||((key==='3'||key==='4')&&accessDirty))&&<span className="unsaved-dot" title={th?'ยังไม่ได้บันทึก':'Unsaved changes'}> •</span>}</button>)}</nav>{error&&<p role="alert">{error} <button className="button" onClick={onRetry}>{th?'ลองใหม่':'Retry'}</button></p>}{!ready&&!error&&<p role="status">{th?'กำลังโหลดการตั้งค่า…':'Loading settings…'}</p>}<section id="settings-0" className="panel form-section"><h2>{titles[0]}</h2><IssuerProfileForm profile={profile} email={email} lang={lang} onSaved={onProfile} onDirty={setProfileDirty}/></section><form id="settings-1" className="panel form-section" onSubmit={e=>{e.preventDefault();save('personal');}}><h2>{titles[1]}</h2><fieldset disabled={!ready||!!busy}><div className="form-grid two"><label className="field"><span>{th?'ภาษาเอกสารเริ่มต้น':'Default document language'}</span><select aria-label={th?'ภาษาเอกสารเริ่มต้น':'Default document language'} value={personal.lang} onChange={e=>{edited.current.personal=true;setPersonal(p=>({...p,lang:e.target.value as 'th'|'en'}));}}><option value="th">ไทย</option><option value="en">English</option></select></label><label className="field"><span>{th?'สกุลเงินเริ่มต้น':'Default currency'}</span><select aria-label={th?'สกุลเงินเริ่มต้น':'Default currency'} value={personal.currency} onChange={e=>{edited.current.personal=true;setPersonal(p=>({...p,currency:e.target.value as DocumentDefaults['currency']}));}}>{['THB','USD','SGD'].map(c=><option key={c}>{c}</option>)}</select></label><label className="field"><span>{th?'ราคาที่กรอกเริ่มต้น':'Default entered prices'}</span><select aria-label={th?'ราคาที่กรอกเริ่มต้น':'Default entered prices'} value={personal.priceMode} onChange={e=>{edited.current.personal=true;setPersonal(p=>({...p,priceMode:e.target.value as DocumentDefaults['priceMode']}));}}><option value="EXCLUDE">{th?'ยังไม่รวม VAT':'Exclude VAT'}</option><option value="INCLUDE">{th?'รวม VAT แล้ว':'Include VAT'}</option></select></label><label className="field span"><span>{th?'เงื่อนไขชำระเงินเริ่มต้นสำหรับ Quotation':'Default quotation payment terms'}</span><textarea aria-label={th?'เงื่อนไขชำระเงินเริ่มต้นสำหรับ Quotation':'Default quotation payment terms'} maxLength={20000} value={personal.paymentTerms} onChange={e=>{edited.current.personal=true;setPersonal(p=>({...p,paymentTerms:e.target.value}));}}/></label></div><div className="settings-actions"><button className="button primary" disabled={!!busy}>{busy==='personal'?(th?'กำลังบันทึก…':'Saving…'):(th?'บันทึกค่าเริ่มต้นของฉัน':'Save my defaults')}</button></div></fieldset>{message&&messageKind==='personal'&&<p className="settings-status" role={messageIsError?'alert':'status'}>{message}</p>}<p className="settings-footnote">{th?'Invoice และ Receipt ใช้รายละเอียดการชำระเงินจริงที่กรอกในแต่ละฉบับ':'Invoice and Receipt retain their own billing and payment details.'}</p></form><form id="settings-2" className="panel form-section" onSubmit={e=>{e.preventDefault();save('company');}}><h2>{titles[2]}</h2><p>{th?'แก้ไขข้อมูลบริษัท ผู้ลงนาม และลายเซ็นเริ่มต้นสำหรับเอกสารใหม่ได้':'Update company defaults, signatory details, and default signature for new documents.'}</p><fieldset disabled={!ready||!!busy}><div className="form-grid two">{companyTextFields.map((key,i)=><label className="field" key={key}><span>{(th?['ชื่อบริษัท (ไทย)','ชื่อบริษัท (อังกฤษ)','ที่อยู่ (ไทย)','ที่อยู่ (อังกฤษ)','เลขประจำตัวผู้เสียภาษี','โทรศัพท์บริษัท','ผู้มีอำนาจลงนามเริ่มต้น','ตำแหน่งผู้ลงนามเริ่มต้น']:['Company name (Thai)','Company name (English)','Address (Thai)','Address (English)','Company tax ID','Company phone','Default authorized signatory','Default signatory position'])[i]}</span>{key.startsWith('address')?<textarea required maxLength={2000} value={organization[key]} onChange={e=>{edited.current.company=true;setOrganization(p=>({...p,[key]:e.target.value}));}}/>:<input required maxLength={key==='taxId'?100:200} value={organization[key]} onChange={e=>{edited.current.company=true;setOrganization(p=>({...p,[key]:e.target.value}));}}/>}</label>)}<div className="field span"><span>{th?'ลายเซ็นผู้มีอำนาจลงนามเริ่มต้น (PNG / JPG / WebP ไม่เกิน 1.5 MB)':'Default authorized signature (PNG / JPG / WebP, max 1.5 MB)'}</span><div className="signature-upload company-signature-upload" aria-busy={readingSignature}>{companySigSrc?<img src={companySigSrc} alt={th?'ลายเซ็นผู้มีอำนาจลงนามเริ่มต้น':'Default authorized signature'}/>:<span>{th?'ยังไม่ได้ตั้งค่าลายเซ็นเริ่มต้น':'No default signature configured'}</span>}<input type="file" aria-label={th?'อัปโหลดลายเซ็นเริ่มต้น':'Upload default signature'} accept="image/png,image/jpeg,image/webp" onChange={handleSignatureFile}/>{readingSignature&&<span role="status">{th?'กำลังอ่านไฟล์ลายเซ็น…':'Reading signature…'}</span>}{companySigSrc&&<button type="button" onClick={removeCompanySignature}>{th?'นำออก':'Remove'}</button>}</div><small className="settings-field-help">{th?'ระบบจะใส่ลายเซ็นนี้ให้อัตโนมัติเมื่อสร้างเอกสารใหม่ และยังสามารถเปลี่ยนหรือนำออกเฉพาะฉบับได้ในหน้าสร้างเอกสาร':'Automatically applied to new documents. You can still replace or remove it per document in the builder.'}</small></div></div><div className="settings-actions"><button className="button primary" disabled={!!busy||readingSignature}>{busy==='company'?(th?'กำลังบันทึก…':'Saving…'):(th?'บันทึกข้อมูลบริษัท':'Save company information')}</button></div></fieldset>{message&&messageKind==='company'&&<p className="settings-status" role={messageIsError?'alert':'status'}>{message}</p>}</form><BusinessDirectoryPanel lang={lang} role={role} onDirty={setDirectoryDirty}/><StorageStatus lang={lang}/><div id="settings-3"><AccessManager lang={lang} email={email} isSuperAdmin={canManageUsers} onDirty={setAccessDirty} section={canManageUsers&&section==='3'?'users':'backup'}/></div></section>;
}
