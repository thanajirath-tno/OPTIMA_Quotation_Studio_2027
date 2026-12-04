import {validQuotationDiscountContext} from "./pricing-calculator-state";
import {validSignatureScale} from './signature-size';
import {validCompanySettings} from './settings';
import { monetaryNumber, validDocumentDate } from "./document-items";
import {validateRichFields} from './rich-text';

const textFields: Record<string, number> = {
  projectCode:100,clientPo:200,clientBranch:100,
  id:100, documentNo:80, documentType:20, documentStatus:20, issueDate:10, validUntil:10, dueDate:10,paymentDate:10,currency:8,
  issuerName:500, issuerPosition:500, issuerPhone:100, issuerEmail:254,
  clientCompany:240, clientAddress:500000, clientTaxId:100, contactName:500, contactPhone:100, contactEmail:254,
  programTitle:5000, paymentTerms:500000, notes:500000,
  optimaSignatoryName:500, optimaSignatoryPosition:500, clientSignatoryName:500, clientSignatoryPosition:500,
  signatureKey:100, signatureDataUrl:2100000, paymentMethod:500, paymentReference:500,
  relatedInvoiceNo:80, relatedQuotationId:100, relatedQuotationNo:80, requestId:100,
};

const requiredMetadata = new Set(["id", "documentNo", "documentType", "documentStatus", "issueDate", "validUntil", "currency"]);

// Shared by new saves and recovery. Reject values that would crash the editor
// or render '[object Object]' into a customer's financial document.
export function validateDocumentFields(value: Record<string, unknown>, recovery = false) {
  if(value.discountPresentation!==undefined&&(typeof value.discountPresentation!=='string'||!['PERCENT','PRICES'].includes(value.discountPresentation)))throw new Error('Invalid discount presentation');
  if(value.showProgramTitle!==undefined&&typeof value.showProgramTitle!=='boolean')throw new Error('Invalid program title display');
  if(value.workflowVersion!==undefined&&value.workflowVersion!==1)throw new Error('Invalid payment workflow version');
  validateRichFields(value.richText,value,['programTitle','paymentTerms','notes']);
  if(value.signatureScale!==undefined&&!validSignatureScale(value.signatureScale))throw new Error("Signature size must be an integer from 50 to 300 percent");
  if(value.companySnapshot!==undefined&&!validCompanySettings(value.companySnapshot))throw new Error("Invalid company snapshot");
  if (value.calculationVersion !== undefined && value.calculationVersion !== 1 && value.calculationVersion !== 2 && value.calculationVersion !== 3) throw new Error("Unsupported document calculation version");
  for (const [field, max] of Object.entries(textFields)) {
    const entry = value[field];
    // Optional presentation text was nullable in historical records. Recovery
    // preserves those bytes; only the read DTO converts it to empty text.
    if (recovery && entry === null && !requiredMetadata.has(field)) continue;
    // Earlier releases bounded the whole payload, not each presentation field.
    // Do not make their own previously valid backups unrestorable by imposing
    // new editor field lengths on historical data.
    const limit = recovery && !["id","documentNo","documentType","documentStatus","issueDate","validUntil","currency","signatureKey"].includes(field) ? Math.max(max,500000) : max;
    if (entry !== undefined && (typeof entry !== "string" || entry.length > limit)) throw new Error(`Invalid document text field: ${field}`);
  }
  for (const field of ["issueDate", "validUntil","dueDate","paymentDate"]) {
    if (value[field] !== undefined && value[field] !== "" && !validDocumentDate(String(value[field]))) throw new Error(`Invalid document date: ${field}`);
  }
  const enums: Record<string, readonly string[]> = {
    lang:["th","en"], documentType:["QUOTATION","INVOICE","RECEIPT"],
    documentStatus:recovery ? ["DRAFT","SAVED","ISSUED","PAID","CANCELLED"] : ["DRAFT","SAVED","ISSUED","PAID"], currency:["THB","USD","SGD"],
    priceMode:["INCLUDE","EXCLUDE"], hiddenDiscountAmount:["GROSS","NET"],
  };
  for (const [field, options] of Object.entries(enums)) if (value[field] !== undefined && !options.includes(String(value[field]))) throw new Error(`Invalid document option: ${field}`);
  if (value.showDiscount !== undefined && typeof value.showDiscount !== "boolean") throw new Error("Invalid discount display option");
  for (const [field, max] of [["vatRate",100],["documentDiscount",100000000000]] as const) if (value[field] !== undefined) monetaryNumber(value[field],max);
  if (value.withholdingTaxRate !== undefined && value.withholdingTaxRate !== 0 && value.withholdingTaxRate !== 3) throw new Error("Withholding rate must be 0 or 3");
  if (value.signatureKey && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(String(value.signatureKey))) throw new Error("Invalid signature reference");
  if (value.pricingContext !== undefined && value.pricingContext !== null) {
    if (typeof value.pricingContext !== "object" || Array.isArray(value.pricingContext)) throw new Error("Invalid internal Pricing inputs");
    const context = value.pricingContext as Record<string,unknown>;
    if(context.quotationDiscounts!==undefined&&!validQuotationDiscountContext(context.quotationDiscounts))throw new Error("Invalid Quotation pricing context");
    for (const [field,max] of Object.entries({days:1000000,participants:1000000,prepUnits:1000000,prepRate:100000000000,deliveryRate:100000000000,materialRate:100000000000,trainerCost:100000000000,preparationCost:100000000000,materialCost:100000000000,travelCost:100000000000,otherCost:100000000000,prepDiscount:100,deliveryDiscount:100,materialDiscount:100,extraDiscount:100,vatRate:100,targetMargin:100,minimumMargin:100})) {
      if (context[field] !== undefined) monetaryNumber(context[field],max);
    }
    if (context.client !== undefined && typeof context.client !== "string") throw new Error("Invalid internal Pricing client");
  }
}

export function documentDisplayPayload(value: Record<string, unknown>) {
  const result = { ...value };
  for (const field of Object.keys(textFields)) {
    if(field==="dueDate"||field==="paymentDate")continue;
    if (!requiredMetadata.has(field) && result[field] == null) result[field] = "";
  }
  // Existing arithmetic treats an absent VAT rate as zero. A read must not
  // substitute the seven-percent default used for a newly created document.
  if (result.vatRate == null) result.vatRate = 0;
  return result;
}
