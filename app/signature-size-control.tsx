'use client';
import NumberInput from './number-input';
import {SIGNATURE_SCALE_MIN,SIGNATURE_SCALE_MAX,SIGNATURE_SCALE_DEFAULT,signatureScale} from '../lib/signature-size';
export default function SignatureSizeControl({value,lang,onChange}:{value:number;lang:'th'|'en';onChange:(value:number)=>void}){
 const th=lang==='th',change=(v:number)=>onChange(signatureScale(v));
 return <div className="field span signature-size-control"><span>{th?'ขนาดลายเซ็น':'Signature size'}</span><div className="signature-size-actions"><input type="range" aria-label={th?'แถบปรับขนาดลายเซ็น':'Signature size slider'} min={SIGNATURE_SCALE_MIN} max={SIGNATURE_SCALE_MAX} step={1} value={value} onChange={e=>change(Number(e.target.value))}/><div className="signature-size-value"><NumberInput aria-label={th?'ขนาดลายเซ็น (%)':'Signature size (%)'} min={SIGNATURE_SCALE_MIN} max={SIGNATURE_SCALE_MAX} integer fractionDigits={0} value={value} onValueChange={change}/><span aria-hidden="true">%</span></div><button type="button" className="button" disabled={value===SIGNATURE_SCALE_DEFAULT} onClick={()=>change(SIGNATURE_SCALE_DEFAULT)}>{th?'คืนขนาดเดิม':'Reset size'}</button></div><small>{th?'ปรับได้ 50–300% คงสัดส่วนภาพ และบันทึกขนาดเฉพาะเอกสารนี้ ตัวอย่างและ PDF ใช้ขนาดเดียวกัน':'Adjust from 50–300%. Keeps image proportions and saves the size for this document. Preview and PDF use the same size.'}</small></div>;
}
