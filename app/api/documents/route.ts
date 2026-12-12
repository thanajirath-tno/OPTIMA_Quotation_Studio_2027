import {filterDocumentMetadata} from '../../../lib/document-list';
import { storageHandler } from "../../../db";
import { requireApiUser } from "../../../lib/authorization";
import { and, eq, ne } from "../../../db/query";
import { getDb } from "../../../db";
import { auditLogs, documents, documentRevisions } from "../../../db/schema";
import { calculatePricing, roundMoney, type PricingInput } from "../../../lib/pricing";
import { normalizeDocumentItems, monetaryNumber, validDocumentDate } from "../../../lib/document-items";
import { validDocumentNumber } from "../../../lib/document-number";
import { issuedRecord, recordedBeforeVatMinor } from "../../../lib/reconciliation";
import { captureReference, type ReferenceSnapshots } from "../../../lib/document-reference";
import { paymentGuardError } from "../../../lib/payment-guard-errors";
import { readJsonObject, requestInputResponse } from "../../../lib/request-input";
import {secondaryDocumentDate,receiptPaymentError,sourceIsIssued} from "../../../lib/payment-workflow";
import { validateDocumentFields } from "../../../lib/document-validation";
import { isPropagatedFirestoreError } from "../../../lib/firestore-records";

export const dynamic = "force-dynamic";
const VALID_STATUS = new Set(["DRAFT", "ISSUED", "PAID"]);
function requestFingerprint(payload: Record<string, unknown>) {
  const business = { ...payload }; delete business.id; delete business.revision; delete business.requestId;
  const sort = (value: unknown): unknown => Array.isArray(value) ? value.map(sort) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, sort(entry)])) : value;
  return JSON.stringify(sort(business));
}

function unavailable(error: unknown) {
  console.error("documents api", error);
  return Response.json({ error: "ระบบจัดเก็บเอกสารไม่พร้อมใช้งาน กรุณาลองใหม่" }, { status: 500 });
}

async function handleGET(request: Request) {
  const auth = await requireApiUser(request);
  if (!auth.ok) return auth.response;
  try {
    const params = new URL(request.url).searchParams;
    const db=getDb();
    const metadata=typeof db.documentMetadata==='function'?await db.documentMetadata():await db.select({ id: documents.id, documentNo: documents.documentNo, documentType: documents.documentType, clientCompany: documents.clientCompany, issueDate: documents.issueDate, currency: documents.currency, totalMinor: documents.totalMinor, status: documents.status, revision: documents.revision, updatedByEmail: documents.updatedByEmail, updatedAt: documents.updatedAt }).from(documents);
    let filtered;try{filtered=filterDocumentMetadata(metadata as Array<import('../../../db/schema').DocumentRow>,params);}catch(error){return Response.json({error:error instanceof Error?error.message:'Invalid filters'},{status:400});}
    const offset=Math.min(10000000,Math.max(0,Math.floor(Number(params.get('offset'))||0))),rows=filtered.slice(offset,offset+100);
    return Response.json({ documents: rows }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (isPropagatedFirestoreError(error)) throw error;
    return unavailable(error);
  }
}

async function handlePOST(request: Request) {
  const auth = await requireApiUser(request);
  if (!auth.ok) return auth.response;
  const user = auth.user;
  try {
    const input = await readJsonObject(request);
    if (!input || typeof input !== "object" || Array.isArray(input)) return Response.json({ error: "ข้อมูลเอกสารไม่ถูกต้อง" }, { status: 400 });
    try { validateDocumentFields(input); }
    catch (error) { return Response.json({error:error instanceof Error ? error.message : "Invalid document fields"},{status:400}); }
    const requestedId = typeof input.id === "string" && input.id ? input.id : "";
    const id = requestedId || crypto.randomUUID();
    if (!["QUOTATION", "INVOICE", "RECEIPT"].includes(String(input.documentType))) return Response.json({error:"Invalid document type"},{status:400});
    const documentType = input.documentType === "INVOICE" || input.documentType === "RECEIPT" ? input.documentType : "QUOTATION";
    const clientCompany = String(input.clientCompany ?? "").trim().slice(0, 240);
    const issueDate = String(input.issueDate ?? "").slice(0, 10);
    const currency = String(input.currency ?? "THB").slice(0, 8);
    const payloadValue = input.payload;
    if (!payloadValue || typeof payloadValue !== "object" || Array.isArray(payloadValue)) return Response.json({ error: "ข้อมูลเอกสารไม่ถูกต้อง" }, { status: 400 });
    try { validateDocumentFields(payloadValue as Record<string,unknown>); }
    catch (error) { return Response.json({error:error instanceof Error ? error.message : "Invalid document fields"},{status:400}); }
    const documentNo = String(input.documentNo ?? (payloadValue as Record<string, unknown>).documentNo ?? "").trim();
    if (!documentNo || !clientCompany || !validDocumentDate(issueDate)) return Response.json({ error: "กรุณากรอกเลขที่เอกสาร บริษัทลูกค้า และวันที่ออกเอกสาร" }, { status: 400 });
    if (documentNo.length > 80) return Response.json({ error: "เลขที่เอกสารต้องไม่เกิน 80 ตัวอักษร" }, { status: 400 });
    const now = new Date().toISOString();
    const db = getDb();
    const [existing] = requestedId ? await db.select().from(documents).where(eq(documents.id, requestedId)).limit(1) : [];
    if (requestedId && !existing) return Response.json({ error: "ไม่พบเอกสารที่ต้องการแก้ไข" }, { status: 404 });
    const staleRevision = existing && input.revision !== existing.revision;
    if (existing?.status === "CANCELLED") return Response.json({ error: "เอกสารถูกยกเลิกแล้ว กรุณากู้คืนก่อนแก้ไข" }, { status: 409 });
    if (existing && existing.documentType !== documentType) return Response.json({ error: "เปลี่ยนประเภทเอกสารต้องบันทึกเป็นเอกสารใหม่" }, { status: 400 });
    if (!validDocumentNumber(documentNo, documentType, issueDate) && !(existing && existing.documentNo === documentNo)) return Response.json({ error: "เลขที่เอกสารต้องตรงกับประเภทและปีเดือนของวันที่ออกเอกสาร โดยกรอกตัวเลขท้ายเอง" }, { status: 400 });
    const storedPayload = existing ? JSON.parse(existing.payload) : null;
    const referencesFrozen = Boolean(existing && issuedRecord(existing));
    const relatedQuotationId = documentType === "QUOTATION" ? "" : String((payloadValue as Record<string, unknown>).relatedQuotationId ?? "");
    const [quotation] = relatedQuotationId ? await db.select().from(documents).where(eq(documents.id, relatedQuotationId)).limit(1) : [];
    if (relatedQuotationId && (!quotation || quotation.documentType !== "QUOTATION")) return Response.json({ error: "ไม่พบ Quotation ต้นทาง" }, { status: 400 });
    if (referencesFrozen && (relatedQuotationId !== String(storedPayload.relatedQuotationId??"") || documentType==="RECEIPT" && String((payloadValue as Record<string,unknown>).relatedInvoiceNo??"").trim()!==String(storedPayload.relatedInvoiceNo??"").trim())) return Response.json({error:"Issued document references are fixed. Create a new document to use a different source revision."},{status:409});
    const quotationIdentity = referencesFrozen && storedPayload.referenceSnapshots?.quotation || quotation;
    if (quotationIdentity && (quotationIdentity.clientCompany !== clientCompany || quotationIdentity.currency !== currency)) return Response.json({ error: "ลูกค้าและสกุลเงินต้องตรงกับ Quotation ต้นทาง / Customer and currency must match the source quotation." }, { status: 400 });
    if (quotation?.status === "CANCELLED" && (!existing || JSON.parse(existing.payload).relatedQuotationId !== relatedQuotationId)) return Response.json({ error: "Source quotation is cancelled" }, { status: 400 });
    const duplicateWhere = requestedId ? and(eq(documents.documentNo, documentNo), ne(documents.id, requestedId)) : eq(documents.documentNo, documentNo);
    const [duplicate] = await db.select().from(documents).where(duplicateWhere).limit(1);
    const retryCandidate = duplicate && !requestedId && typeof input.requestId === "string" && input.requestId && JSON.parse(duplicate.payload).requestId === input.requestId && duplicate.createdById === user.userId;
    if (duplicate && !retryCandidate) return Response.json({ error: `เลขที่เอกสาร ${documentNo} มีอยู่ในระบบแล้ว กรุณาใช้เลขอื่น` }, { status: 409 });
    const requestedStatus = String(input.documentStatus ?? "DRAFT");
    if (documentType === "QUOTATION" && requestedStatus === "PAID" && existing?.status !== "PAID" || documentType === "RECEIPT" && requestedStatus === "ISSUED" && existing?.status !== "ISSUED") return Response.json({error:"Invalid status for this document type"},{status:400});
    if(documentType==="INVOICE"&&requestedStatus==="PAID"&&existing?.status!=="PAID")return Response.json({error:"สถานะรับเงินของ Invoice คำนวณจาก Receipt / Invoice payment status is calculated from receipts. Use Issued for the document."},{status:400});
    const documentStatus = existing?.status === "ISSUED" || existing?.status === "PAID" ? existing.status : VALID_STATUS.has(requestedStatus) ? requestedStatus : "DRAFT";
    const revision = existing ? existing.revision + 1 : 1;
    let normalizedPayload: PricingInput & Record<string, unknown>;
    try {
      const raw = payloadValue as Record<string, unknown>;
      if (!["THB", "USD", "SGD"].includes(currency)) throw new Error("สกุลเงินไม่ถูกต้อง / Invalid currency.");
      const validUntil = secondaryDocumentDate({...raw,documentType} as Parameters<typeof secondaryDocumentDate>[0]);
      if (validUntil && !validDocumentDate(validUntil)) throw new Error("วันที่กำหนดชำระ/รับชำระไม่ถูกต้อง / Invalid secondary date.");
      if (raw.withholdingTaxRate !== undefined && raw.withholdingTaxRate !== 0 && raw.withholdingTaxRate !== 3) throw new Error("Withholding rate must be 0 or 3");
      normalizedPayload = { ...raw, requestId: String(input.requestId ?? ""), calculationVersion: existing ? storedPayload?.calculationVersion===3?3:storedPayload?.calculationVersion===2?2:1 : 3, id, revision, documentNo, documentType, documentStatus, clientCompany, issueDate, currency, validUntil,
        referenceSnapshots: {}, relatedQuotationId, relatedQuotationNo: existing && existing.documentType !== "QUOTATION" && JSON.parse(existing.payload).relatedQuotationId === relatedQuotationId ? String(JSON.parse(existing.payload).relatedQuotationNo ?? quotation?.documentNo ?? "") : quotation?.documentNo ?? "",
        items: normalizeDocumentItems(raw.items, Boolean(existing && ![2,3].includes(storedPayload?.calculationVersion)), documentType === "QUOTATION",documentType === "INVOICE"),
        ...(documentType==="QUOTATION"?{}:{...(existing?storedPayload?.workflowVersion===1?{workflowVersion:1}:{}:{workflowVersion:1}),...(documentType==="INVOICE"?{dueDate:validUntil}:{paymentDate:validUntil})}),
        priceMode: raw.priceMode === "INCLUDE" ? "INCLUDE" as const : "EXCLUDE" as const,
        vatRate: monetaryNumber(raw.vatRate, 100),
        documentDiscount: monetaryNumber(raw.documentDiscount, 100000000000),
        withholdingTaxRate: raw.withholdingTaxRate === 0 || raw.withholdingTaxRate === undefined && documentType === "RECEIPT" ? 0 : 3,
        showDiscount: raw.showDiscount === undefined ? documentType === "QUOTATION" : raw.showDiscount !== false,
        hiddenDiscountAmount: raw.hiddenDiscountAmount === "GROSS" ? "GROSS" : "NET",
        relatedInvoiceNo: documentType === "RECEIPT" ? String(raw.relatedInvoiceNo ?? "").trim() : "",
      };
      if ((normalizedPayload.calculationVersion === 2||normalizedPayload.calculationVersion === 3) && [normalizedPayload.vatRate, normalizedPayload.documentDiscount].some(value => roundMoney(Number(value)) !== value)) throw new Error("VAT rate and document discount support up to 2 decimal places.");
    } catch (error) {
      return Response.json({ error: error instanceof Error ? error.message : "ข้อมูลไม่ถูกต้อง" }, { status: 400 });
    }
    if (staleRevision || retryCandidate) {
      const record = staleRevision ? existing : duplicate;
      const original = record ? JSON.parse(record.payload) : null;
      const sameRequest = record && record.status !== "CANCELLED" && original && typeof input.requestId === "string" && input.requestId && original.requestId === input.requestId && record.updatedById === user.userId && (!requestedId || input.revision === record.revision - 1) && requestFingerprint({...normalizedPayload,referenceSnapshots:original.referenceSnapshots??{}}) === requestFingerprint({...original,referenceSnapshots:original.referenceSnapshots??{}});
      if (sameRequest) return Response.json({id:record.id,documentNo:record.documentNo,documentStatus:record.status,relatedQuotationNo:original.relatedQuotationNo??"",revision:record.revision,payload:original,action:"RETRY_CONFIRMED"});
      return Response.json({error:"Document changed or retry contents differ. Your draft is preserved; reopen the latest version before saving."},{status:409});
    }
    const summary = calculatePricing(normalizedPayload);
    if (documentStatus !== "DRAFT" && (summary.total <= 0 || !(normalizedPayload.items as Array<{description: string}>).every(item => item.description.trim()))) return Response.json({ error: "เอกสารที่ออกแล้วต้องมีรายการและยอดเงินมากกว่า 0 / Issued documents require descriptions and a positive total." }, { status: 400 });
    // Receipt paymentDate shares this legacy field with quotation expiry and
    // invoice dueDate. A payment can occur before its receipt is prepared.
    if (documentType !== "RECEIPT" && normalizedPayload.validUntil && String(normalizedPayload.validUntil) < issueDate) return Response.json({ error: "วันที่กำหนดต้องไม่ก่อนวันที่ออกเอกสาร / Secondary date precedes issue date." }, { status: 400 });
    const relatedInvoiceNo = documentType === "RECEIPT" ? String(normalizedPayload.relatedInvoiceNo ?? "").trim() : "";
    const [invoice] = relatedInvoiceNo ? await db.select().from(documents).where(eq(documents.documentNo, relatedInvoiceNo)).limit(1) : [];
    if (relatedInvoiceNo && (!invoice || invoice.documentType !== "INVOICE" || invoice.status === "CANCELLED" || invoice.clientCompany !== clientCompany || invoice.currency !== currency)) return Response.json({ error: "Invoice reference must be an active invoice for the same customer and currency." }, { status: 400 });
    if (invoice && relatedQuotationId && JSON.parse(invoice.payload).relatedQuotationId && JSON.parse(invoice.payload).relatedQuotationId !== relatedQuotationId) return Response.json({error:"Receipt and invoice refer to different quotations."},{status:400});
    let referenceSnapshots: ReferenceSnapshots = {};
    if (referencesFrozen) referenceSnapshots = storedPayload.referenceSnapshots ?? {};
    else if (documentStatus!=="DRAFT" && documentType!=="QUOTATION") {
      const invoiceReferences=invoice ? JSON.parse(invoice.payload).referenceSnapshots : null;
      if (quotation) referenceSnapshots.quotation = invoiceReferences?.quotation?.sourceId===quotation.id ? invoiceReferences.quotation : captureReference(quotation,now);
      if (invoice) referenceSnapshots.invoice = captureReference(invoice,now);
    }
    if (documentType!=="QUOTATION") normalizedPayload.referenceSnapshots=referenceSnapshots;
    else delete normalizedPayload.referenceSnapshots;
    const warnings: string[] = [];
    if (referencesFrozen && (relatedQuotationId && !referenceSnapshots.quotation || relatedInvoiceNo && !referenceSnapshots.invoice)) warnings.push("Legacy reference revision was not recorded. Existing references are preserved; no historical revision has been inferred.");
    const context = normalizedPayload.pricingContext;
    try {
    if (context && typeof context === "object" && !Array.isArray(context) && documentType === "QUOTATION") {
      const c = context as Record<string, unknown>;
      const costs = ["trainerCost","preparationCost","materialCost","travelCost","otherCost"].map(key => monetaryNumber(c[key], 100000000000));
      const target = monetaryNumber(c.targetMargin,100), minimum = monetaryNumber(c.minimumMargin,100);
      const directCost = monetaryNumber(c.days,1000000)*costs[0]+costs[1]+monetaryNumber(c.participants,1000000)*costs[2]+costs[3]+costs[4];
      if (minimum > target) warnings.push("Minimum margin exceeds target margin. Review the Pricing settings.");
      else if (directCost > 0 && summary.beforeVat > 0 && (summary.beforeVat-directCost)/summary.beforeVat*100 < target) warnings.push("Margin is below target. Review before sending this quotation.");
    }
    } catch { return Response.json({error:"Invalid internal Pricing inputs"},{status:400}); }
    if (quotation && documentType === "INVOICE") {
      const siblings = await db.select().from(documents).where(and(eq(documents.documentType, "INVOICE"), ne(documents.status, "CANCELLED"), requestedId ? ne(documents.id, requestedId) : undefined));
      const billed = siblings.filter(row => JSON.parse(row.payload).relatedQuotationId === relatedQuotationId && issuedRecord(row)).reduce((sum, row) => sum + recordedBeforeVatMinor(row), 0);
      if (billed + Math.round(summary.beforeVat*100) > recordedBeforeVatMinor(quotation)) {
        if (documentStatus !== "DRAFT") return Response.json({error:paymentGuardError("OPTIMA_INVOICE_LIMIT")},{status:409});
        warnings.push("Draft invoices exceed the source quotation. Reduce the amount before issuing.");
      }
    }
    if (invoice) {
      const receipts = await db.select().from(documents).where(and(eq(documents.documentType, "RECEIPT"), ne(documents.status, "CANCELLED"), requestedId ? ne(documents.id, requestedId) : undefined));
      const received = receipts.filter(row => String(JSON.parse(row.payload).relatedInvoiceNo??"").trim() === relatedInvoiceNo && issuedRecord(row)).reduce((sum, row) => sum + recordedBeforeVatMinor(row), 0);
      const receivedTotal = receipts.filter(row => String(JSON.parse(row.payload).relatedInvoiceNo??"").trim() === relatedInvoiceNo && issuedRecord(row)).reduce((sum,row)=>sum+row.totalMinor,0);
      if (received + Math.round(summary.beforeVat*100) > recordedBeforeVatMinor(invoice) || receivedTotal + Math.round(summary.total*100) > invoice.totalMinor) {
        if (documentStatus !== "DRAFT") return Response.json({error:paymentGuardError("OPTIMA_RECEIPT_LIMIT")},{status:409});
        warnings.push("Draft receipts exceed the invoice. Reduce the amount before issuing.");
      }
    }
    const firstIssue=documentStatus!=="DRAFT"&&(!existing||!issuedRecord(existing));
    if(firstIssue&&quotation&&!sourceIsIssued(quotation.status))return Response.json({error:paymentGuardError("OPTIMA_SOURCE_NOT_ISSUED")},{status:409});
    if(firstIssue&&invoice&&!sourceIsIssued(invoice.status))return Response.json({error:paymentGuardError("OPTIMA_SOURCE_NOT_ISSUED")},{status:409});
    if(documentType==="RECEIPT"&&documentStatus==="PAID"&&(firstIssue||normalizedPayload.workflowVersion===1)){
      const paymentError=receiptPaymentError(normalizedPayload as Parameters<typeof receiptPaymentError>[0]);if(paymentError)return Response.json({error:paymentError},{status:400});
    }
    const totalMinor = Math.round(summary.total * 100);
    if (!Number.isSafeInteger(totalMinor) || !Number.isSafeInteger(Math.round(summary.gross * 100))) return Response.json({ error: "ยอดเงินเกินขอบเขตที่รองรับ" }, { status: 400 });
    const payload = JSON.stringify(normalizedPayload);
    if (payload.length > 500_000) return Response.json({ error: "ข้อมูลเอกสารมีขนาดใหญ่เกินไป" }, { status: 413 });
    const action = existing ? "UPDATED" : "CREATED";
    const writes = [
      ...(existing ? [db.insert(documentRevisions).values({ id: crypto.randomUUID(), documentId: id, revision: existing.revision, payload: existing.payload, documentNo: existing.documentNo, status: existing.status, createdAt: now, actorEmail: user.email })] : []),
      db.insert(documents).values({ id, revision, documentNo, documentType, clientCompany, issueDate, currency, totalMinor, status: documentStatus, payload, createdById: user.userId, createdByEmail: user.email, updatedById: user.userId, updatedByEmail: user.email, createdAt: now, updatedAt: now })
        .onConflictDoUpdate({ target: documents.id, set: { revision, documentNo, documentType, clientCompany, issueDate, currency, totalMinor, status: documentStatus, payload, updatedById: user.userId, updatedByEmail: user.email, updatedAt: now } }),
      db.insert(auditLogs).values({ id: crypto.randomUUID(), documentId: id, documentNo, action, actorId: user.userId, actorEmail: user.email, details: action === "CREATED" ? `สร้างเอกสาร สถานะ ${documentStatus}` : `แก้ไขเอกสาร สถานะ ${documentStatus}`, createdAt: now }),
    ];
    await db.batch(writes as [typeof writes[number], ...typeof writes[number][]]);
    return Response.json({ id, documentNo, documentStatus, relatedQuotationNo: normalizedPayload.relatedQuotationNo, revision, payload: normalizedPayload, warnings, action, updatedAt: now });
  } catch (error) {
    if (isPropagatedFirestoreError(error)) throw error;
    const inputError = requestInputResponse(error);
    if (inputError) return inputError;
    const paymentError = paymentGuardError(error);
    if (paymentError) return Response.json({error:paymentError},{status:409});
    if (String(error).includes("document_revisions")) return Response.json({ error: "Document changed. Reopen the latest version before saving." }, { status: 409 });
    if (String(error).includes("UNIQUE constraint failed: documents.document_no")) {
      return Response.json({ error: "เลขที่เอกสารนี้มีอยู่ในระบบแล้ว กรุณาใช้เลขอื่น" }, { status: 409 });
    }
    return unavailable(error);
  }
}

export const GET = storageHandler(handleGET);
export const POST = storageHandler(handlePOST);
