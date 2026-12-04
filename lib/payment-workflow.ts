import {validDocumentDate} from './document-items';

export function paymentDocumentDates(type:'INVOICE'|'RECEIPT',today:string){
  return {issueDate:today,dueDate:type==='INVOICE'?'':undefined,paymentDate:type==='RECEIPT'?today:undefined,validUntil:type==='RECEIPT'?today:''};
}
export function secondaryDocumentDate(value:{documentType?:string;dueDate?:string;paymentDate?:string;validUntil?:string}){
  return value.documentType==='INVOICE'?value.dueDate??value.validUntil??'':value.documentType==='RECEIPT'?value.paymentDate??value.validUntil??'':value.validUntil??'';
}
export function receiptNeedsReference(method:string){return /transfer|bank|cheque|check|card|โอน|เช็ค|บัตร|พร้อมเพย์|promptpay/i.test(method);}
export function receiptPaymentError(value:{paymentDate?:string;validUntil?:string;issueDate?:string;paymentMethod?:string;paymentReference?:string}):string|null{
  const date=value.paymentDate??value.validUntil??'';
  if(!validDocumentDate(date))return 'กรุณากรอกวันที่รับชำระเงินจริง / Enter the actual payment date.';
  if(value.issueDate&&date>value.issueDate)return 'วันที่รับเงินต้องไม่หลังวันที่ออก Receipt / Payment date cannot be after the receipt issue date.';
  if(!value.paymentMethod?.trim())return 'กรุณาระบุวิธีรับชำระเงิน / Enter the payment method.';
  if(receiptNeedsReference(value.paymentMethod)&&!value.paymentReference?.trim())return 'กรุณาระบุเลขอ้างอิงการชำระเงิน / Enter the transaction, cheque or card reference.';
  return null;
}
export const sourceIsIssued=(status:string)=>status==='ISSUED'||status==='PAID';
