"use client";

import { ChangeEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;
import { Archive, ArrowDown, ArrowRight, ArrowUp, Calculator, Check, Cloud, Copy, Download, FileText, History, LogOut, Plus, Printer, RotateCcw, Save, Search, Settings, Trash2 } from "lucide-react";
import { onAuthStateChanged, signOut as firebaseSignOut } from "firebase/auth";
import { getFirebaseAuthClient, testFirestoreConnection } from "../lib/firebase-client";
import { classifyAutoSaveError, deleteDraftFromFirestore, draftContentFingerprint, draftDocIdFor, formatAutoSaveTimeBangkok, loadDraftFromFirestore, sanitizeDraftForFirestore, saveDraftToFirestore } from "../lib/firestore-autosave";
import { calculateLineGross, calculateLineAmount, reverseDiscountPercent, roundMoney, calculatePricing, isComplimentary, complimentaryLabel, type PricingSummary } from "../lib/pricing";
import { composeDocumentNumber, documentNumberSuffix, documentPrefix, documentYearMonth, validDocumentNumber } from "../lib/document-number";
import {CompactItem, EditorNavigation, FoldSection, type EditorStage} from "./workspace-ui";
import {emptyActivityFilters} from "../lib/activity-filter";
import ActivityView from "./activity-view";
import SettingsPanel from "./settings-panel";
import WithholdingPanel from "./withholding-panel";
import WorkspaceDateTime from "./workspace-datetime";
import {defaultCompanySettings,defaultDocumentSettings,validCompanySettings,validDocumentDefaults,type CompanySettings,type DocumentDefaults} from "../lib/settings";
import {defaultIssuerFields,quotationContacts,validIssuerProfile,type IssuerProfile} from "../lib/issuer-profile";
import BackupDownload from "./backup-download";
import type { ReferenceSnapshots } from "../lib/document-reference";
import PricingCalculator from "./pricing-calculator";
import { blankPricingValues, validQuotationDiscountContext, pricingDraftFromValues, pricingValuesFromQuotation, type PricingQuotationDraft, type PricingValues } from "../lib/pricing-calculator-state";
import NumberInput from "./number-input";
import SourceDocumentPicker from "./source-document-picker";
import {paymentDocumentDates,secondaryDocumentDate,receiptPaymentError} from "../lib/payment-workflow";
import {quotationPricePairs,type PricePair} from "../lib/quotation-price-display";
import {fetchWithAuth,parseApiBody,postApiJson,readApiJson} from "../lib/api-read";
import {useAuthenticatedSignatureSrc} from "../lib/use-signature-src";
import SignatureSizeControl from "./signature-size-control";
import {signatureScale,signatureImageSize} from "../lib/signature-size";
import { activateDraft, createDraftRegistry, findFamilyDraft, rememberDraft, type DraftRegistry } from "../lib/workspace-drafts";
import {DirectoryPicker} from './business-directory';
import {duplicateDocumentDraft} from '../lib/document-copy';
import { waitForPrintAssets } from "../lib/print-assets";
import type { PaymentSummary } from "../lib/reconciliation";
import { invoiceItemsFromQuotation, type InvoiceScopeLayout } from "../lib/invoice-scope";

import RichTextEditor, {RichEditingDisabled} from "./rich-text-editor";
import {RichTextView} from "./rich-text-view";
import {type RichFields} from "../lib/rich-text";

function currentEpochMs(): number { return Date.now(); }

type Item = { amountDisplay?:"OFFERED"|"INCLUDED"; richText?:RichFields; id: string; category: string; description: string; details: string; qty: number; unit: string; unitPrice: number; discount: number; mode?: "QUANTITY" | "AMOUNT" | "TEXT"; amount?: number; quantityText?: string; discountPrecision?: 6; netUnitPrice?: number };
type DocumentType = "QUOTATION" | "INVOICE" | "RECEIPT";
type DocumentStatus = "DRAFT" | "ISSUED" | "PAID";
type State = {
  workflowVersion?:1; dueDate?:string; paymentDate?:string; showProgramTitle?:boolean;
  discountPresentation?:"PERCENT"|"PRICES";
  richText?:RichFields;
  companySnapshot?:CompanySettings; id?: string; revision?: number; referenceSnapshots?: ReferenceSnapshots; cancelled?: boolean; historyVersion?: boolean; calculationVersion?: number; pricingContext?: PricingValues; lang: "th" | "en"; documentType: DocumentType; documentStatus: DocumentStatus; documentNo: string; issueDate: string; validUntil: string; currency: string;
  issuerName: string; issuerPosition: string; issuerPhone: string; issuerEmail: string;
  projectCode:string;clientPo:string;clientBranch:string;
  clientCompany: string; clientAddress: string; clientTaxId: string; contactName: string; contactPhone: string; contactEmail: string;
  programTitle: string; items: Item[]; priceMode: "EXCLUDE" | "INCLUDE"; vatRate: number; documentDiscount: number; withholdingTaxRate: 0 | 3; showDiscount: boolean; hiddenDiscountAmount: "GROSS" | "NET"; paymentTerms: string; notes: string;
  optimaSignatoryName: string; optimaSignatoryPosition: string; clientSignatoryName: string; clientSignatoryPosition: string;
  signatureScale: number; signatureDataUrl: string; signatureKey: string; paymentMethod: string; paymentReference: string; relatedInvoiceNo: string; relatedQuotationId: string; relatedQuotationNo: string;
};
type Summary = PricingSummary;
type SavedRow = { id: string; documentNo: string; documentType: string; clientCompany: string; issueDate: string; currency: string; totalMinor: number; status: string; updatedByEmail: string; updatedAt: string };
type LogRow = { id: string; documentNo: string | null; action: string; actorEmail: string; details: string; createdAt: string };

const dateInBangkok = (offsetDays = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() + offsetDays * 86400000));
const newId = () => typeof crypto.randomUUID === "function" ? crypto.randomUUID() : "item-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
const paymentCopy = {
  th: { pending: "- 50% at order confirmation to book dates and trainers\n- 50% within 14 days of project completion", received: "ได้รับชำระเงินเรียบร้อยแล้ว" },
  en: { pending: "- 50% at order confirmation to book dates and trainers\n- 50% within 14 days of project completion", received: "Payment received in full." },
};
const fresh = (lang: "th" | "en" = "th"): State => ({
  lang, calculationVersion: 3, documentType: "QUOTATION", documentStatus: "DRAFT", documentNo: "", issueDate: dateInBangkok(), validUntil: dateInBangkok(30), currency: "THB",
  projectCode:"",clientPo:"",clientBranch:"",
  issuerName: "", issuerPosition: "", issuerPhone: "", issuerEmail: "", clientCompany: "", clientAddress: "", clientTaxId: "", contactName: "", contactPhone: "", contactEmail: "", programTitle: "",
  items: [{ id: newId(), category: lang === "th" ? "อบรม" : "Training", description: lang === "th" ? "หลักสูตรฝึกอบรมภายในองค์กร" : "In-house Training Program", details: "", qty: 1, unit: lang === "th" ? "วัน" : "Day", unitPrice: 0, discount: 0 }],
  priceMode: "EXCLUDE", vatRate: 7, documentDiscount: 0, withholdingTaxRate: 3, showDiscount: true, hiddenDiscountAmount: "NET", paymentTerms: paymentCopy[lang].pending, notes: "",
  optimaSignatoryName: "", optimaSignatoryPosition: "", clientSignatoryName: "", clientSignatoryPosition: "", signatureScale:100, signatureDataUrl: "", signatureKey: "", paymentMethod: "", paymentReference: "", relatedInvoiceNo: "", relatedQuotationId: "", relatedQuotationNo: "",
});

const paymentItem = (type: DocumentType, lang: "th" | "en"): Item => ({ id: newId(), mode: type === "QUOTATION" ? "QUANTITY" : "AMOUNT", amount: 0, quantityText: "", category: "", description: "", details: "", qty: type === "QUOTATION" ? 1 : 0, unit: type === "QUOTATION" ? (lang === "th" ? "โครงการ" : "Project") : "", unitPrice: 0, discount: 0 });
function termsLabel(type: DocumentType, lang: "th" | "en", labels: typeof copy.th, document = false) {
  if (type === "INVOICE") {
    const label = lang === "th" ? "รายละเอียดงวด / เงื่อนไขเรียกเก็บ" : "Billing details / Payment terms";
    return document ? label : `${label} (Free Text)`;
  }
  return type === "RECEIPT" ? labels.paymentDetails : labels.paymentTerms;
}

const safeNumber = (value: unknown, max = Number.POSITIVE_INFINITY) => Math.min(max, Math.max(0, Number(value) || 0));
function normalizeState(value: Partial<State>): State {
  const lang = value.lang === "en" ? "en" : "th";
  const base = fresh(lang);
  const documentType: DocumentType = value.documentType === "INVOICE" || value.documentType === "RECEIPT" ? value.documentType : "QUOTATION";
  const documentStatus: DocumentStatus = value.documentStatus === "ISSUED" || value.documentStatus === "PAID" ? value.documentStatus : "DRAFT";
  const priceMode: State["priceMode"] = value.priceMode === "INCLUDE" ? "INCLUDE" : "EXCLUDE";
  const items = Array.isArray(value.items) && value.items.length ? value.items.map((item): Item => ({
    mode: item.mode === "AMOUNT" || item.mode === "TEXT" ? item.mode : "QUANTITY",
    amount: safeNumber(item.amount),
    quantityText: String(item.quantityText ?? ""),
    id: typeof item.id === "string" && item.id ? item.id : newId(),
    richText:item.richText,
    ...(documentType==="QUOTATION"&&isComplimentary(item)?{amountDisplay:item.amountDisplay}:{}),
    category: String(item.category ?? ""),
    description: String(item.description ?? ""),
    details: String(item.details ?? ""),
    qty: safeNumber(item.qty),
    unit: String(item.unit ?? ""),
    unitPrice: safeNumber(item.unitPrice),
    discount: safeNumber(item.discount, 100),
    ...(documentType !== "RECEIPT" && item.discountPrecision === 6 ? {discountPrecision:6 as const,...(typeof item.netUnitPrice === "number"?{netUnitPrice:safeNumber(item.netUnitPrice)}:{})}:{}),
  })) : base.items;
  return {
    ...base,
    ...value,
    lang,
    documentType,
    calculationVersion: value.calculationVersion ?? (value.id ? 1 : 2),
    documentStatus,
    ...(documentType==="QUOTATION"?{}:{validUntil:secondaryDocumentDate({...value,documentType}),...(documentType==="INVOICE"?{dueDate:secondaryDocumentDate({...value,documentType})}:{paymentDate:secondaryDocumentDate({...value,documentType})})}),
    priceMode,
    signatureScale:signatureScale(value.signatureScale),
    showDiscount: value.showDiscount ?? documentType === "QUOTATION",
    discountPresentation:(value.discountPresentation==="PRICES"||value.discountPresentation==="PERCENT")?value.discountPresentation:undefined,
    hiddenDiscountAmount: value.hiddenDiscountAmount === "GROSS" ? "GROSS" : "NET",
    currency: value.currency === "USD" || value.currency === "SGD" ? value.currency : "THB",
    vatRate: safeNumber(value.vatRate ?? base.vatRate, 100),
    documentDiscount: safeNumber(value.documentDiscount),
    // Older saved invoices did not include withholding; keep their original totals until edited explicitly.
    withholdingTaxRate: value.withholdingTaxRate === undefined && documentType !== "QUOTATION" ? 0 : value.withholdingTaxRate === 0 ? 0 : 3,
    programTitle: String(value.programTitle ?? ""),
    paymentTerms: String(value.paymentTerms ?? (documentType === "QUOTATION" ? base.paymentTerms : "")),
    relatedQuotationId: String(value.relatedQuotationId ?? ""),
    relatedQuotationNo: String(value.relatedQuotationNo ?? ""),
    projectCode:String(value.projectCode??""),clientPo:String(value.clientPo??""),clientBranch:String(value.clientBranch??""),
    signatureKey: typeof value.signatureKey === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.signatureKey.trim()) ? value.signatureKey.trim().toLowerCase() : "",
    documentNo: value.id ? String(value.documentNo ?? "") : composeDocumentNumber(documentType, String(value.issueDate ?? base.issueDate), documentNumberSuffix(String(value.documentNo ?? ""), documentType, String(value.issueDate ?? base.issueDate)).replace(/\D/g, "")),
    items,
  };
}

function stableFingerprint(value: unknown): string {
  const sort = (entry: unknown): unknown => Array.isArray(entry) ? entry.map(sort) : entry && typeof entry === "object" ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, sort(item)])) : entry;
  return JSON.stringify(sort(value));
}
const stateFingerprint = (value: State) => stableFingerprint(normalizeState(value));

const copy = {
  th: { builder: "สร้างเอกสาร", documents: "เอกสารทั้งหมด", logs: "ประวัติการใช้งาน", save: "บันทึกเอกสาร", saving: "กำลังบันทึก...", saved: "บันทึกแล้ว", print: "พิมพ์ / PDF", newDoc: "เอกสารใหม่", signOut: "ออกจากระบบ", collapseSidebar: "ย่อเมนูด้านข้าง", expandSidebar: "ขยายเมนูด้านข้าง", docInfo: "ข้อมูลเอกสาร", issuer: "ข้อมูลผู้ออกเอกสาร", client: "ข้อมูลลูกค้า", items: "รายการและราคา", terms: "เงื่อนไขและผู้ลงนาม", preview: "ตัวอย่างเอกสาร", addItem: "เพิ่มรายการ", search: "ค้นหาเลขที่เอกสาร ลูกค้า รหัสโครงการ หรือ PO", noDocs: "ยังไม่มีเอกสารที่บันทึก", noLogs: "ยังไม่มีประวัติการใช้งาน", open: "เปิดเอกสาร", delete: "ยกเลิกเอกสาร", deleting: "กำลังดำเนินการ...", deleteConfirm: "ต้องการยกเลิกเอกสารนี้หรือไม่? เอกสารจะถูกเก็บไว้และสามารถกู้คืนได้จากถังเก็บเอกสาร", deleteSuccess: "ยกเลิกเอกสารเรียบร้อยแล้ว", deleteError: "ไม่สามารถยกเลิกเอกสารได้", priceMode: "ราคาที่กรอก", exclude: "ยังไม่รวม VAT", include: "รวม VAT แล้ว", gross: "มูลค่ารวมก่อนส่วนลด", discount: "ส่วนลด", showDiscount: "แสดงส่วนลดในเอกสาร", showDiscountHelp: "ปิดเพื่อซ่อนรายละเอียดส่วนลดในตัวอย่างและไฟล์ PDF โดยยังคำนวณส่วนลดตามเดิม", beforeVat: "ราคาก่อน VAT", vat: "ภาษีมูลค่าเพิ่ม", total: "ยอดสุทธิ", perItemDiscount: "ส่วนลด", docDiscount: "ส่วนลดท้ายเอกสาร", valid: "ใช้ได้ถึงวันที่", due: "กำหนดชำระ", paid: "วันที่รับชำระ", paymentTerms: "เงื่อนไขการชำระเงิน", paymentDetails: "รายละเอียดการชำระเงิน", quotation: "ใบเสนอราคา", invoice: "ใบแจ้งหนี้", receipt: "ใบเสร็จรับเงิน", customer: "ลูกค้า", issuedBy: "ผู้ออกเอกสาร", acceptedBy: "ผู้มีอำนาจฝั่งลูกค้า", authorizedBy: "ผู้มีอำนาจฝั่ง OPTIMA", upload: "อัปโหลดลายเซ็น OPTIMA", session: "ผู้ใช้งาน", required: "กรุณากรอกเลขที่เอกสาร บริษัทลูกค้า และวันที่ออกเอกสาร", loadError: "ไม่สามารถโหลดข้อมูลได้", saveError: "ไม่สามารถบันทึกเอกสารได้", saveSuccess: "บันทึกเอกสารเรียบร้อยแล้ว", archive: "ถังเก็บเอกสาร", activeDocs: "เอกสารใช้งาน", restore: "กู้คืน", restoreSuccess: "กู้คืนเอกสารเรียบร้อยแล้ว", exportCsv: "ส่งออก CSV", backupJson: "สำรอง JSON" },
  en: { builder: "Create Document", documents: "All Documents", logs: "Activity Log", save: "Save Document", saving: "Saving...", saved: "Saved", print: "Print / PDF", newDoc: "New Document", signOut: "Sign Out", collapseSidebar: "Collapse sidebar", expandSidebar: "Expand sidebar", docInfo: "Document Details", issuer: "Document Issuer", client: "Client Information", items: "Items and Pricing", terms: "Terms and Signatories", preview: "Document Preview", addItem: "Add Item", search: "Search document, customer, project or PO", noDocs: "No saved documents yet", noLogs: "No activity recorded yet", open: "Open Document", delete: "Cancel Document", deleting: "Processing...", deleteConfirm: "Cancel this document? It will be archived and can be restored from Document Archive.", deleteSuccess: "Document cancelled successfully.", deleteError: "Unable to cancel the document.", priceMode: "Entered prices", exclude: "Exclude VAT", include: "Include VAT", gross: "Gross Amount", discount: "Discount", showDiscount: "Show discounts on document", showDiscountHelp: "Turn off to hide discount details in the preview and PDF. Discount calculations remain unchanged.", beforeVat: "Amount before VAT", vat: "Value Added Tax", total: "Grand Total", perItemDiscount: "Discount", docDiscount: "Document Discount", valid: "Valid Until", due: "Payment Due Date", paid: "Payment Date", paymentTerms: "Payment Terms", paymentDetails: "Payment Details", quotation: "QUOTATION", invoice: "INVOICE", receipt: "RECEIPT", customer: "Customer", issuedBy: "Issued By", acceptedBy: "Client Authorized Signatory", authorizedBy: "OPTIMA Authorized Signatory", upload: "Upload OPTIMA Signature", session: "Signed in as", required: "Document number, client company and issue date are required.", loadError: "Unable to load data.", saveError: "Unable to save the document.", saveSuccess: "Document saved successfully.", archive: "Document Archive", activeDocs: "Active Documents", restore: "Restore", restoreSuccess: "Document restored successfully.", exportCsv: "Export CSV", backupJson: "Backup JSON" },
};

function money(value: number, lang: "th" | "en") { return new Intl.NumberFormat(lang === "th" ? "th-TH" : "en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value || 0); }
function quantity(value: number, lang: "th" | "en") { return new Intl.NumberFormat(lang === "th" ? "th-TH" : "en-US", { maximumFractionDigits: 12 }).format(value || 0); }
function dateText(value: string, lang: "th" | "en") { return value ? new Intl.DateTimeFormat(lang === "th" ? "th-TH" : "en-GB", { day: "2-digit", month: "long", year: "numeric" }).format(new Date(value + "T00:00:00")) : "—"; }
function typeLabel(type: DocumentType, labels: typeof copy.th) { return type === "QUOTATION" ? labels.quotation : type === "INVOICE" ? labels.invoice : labels.receipt; }
function secondaryDateLabel(type: DocumentType, labels: typeof copy.th) { return type === "QUOTATION" ? labels.valid : type === "INVOICE" ? labels.due : labels.paid; }
function Field({ label, children, span = false, className = "", rich = false }: { label: string; children: React.ReactNode; span?: boolean; className?: string; rich?:boolean }) { const Tag=rich?"div":"label"; return <Tag className={(span ? "field span" : "field") + (className ? " " + className : "")}><span>{label}</span>{children}</Tag>; }
function QuotationItemFields({item, lang, calculationVersion, update}: {item: Item; lang: "th" | "en"; calculationVersion?: number; update: (values: Partial<Item>) => void}) {
  const mode = item.mode ?? "QUANTITY";
  const complimentary=isComplimentary(item);
  const legacyUnitPrecision=roundMoney(item.unitPrice)!==item.unitPrice;
  const netUnitPrice=item.netUnitPrice??roundMoney(calculateLineAmount({...item,qty:1,mode:"QUANTITY"},calculationVersion));
  return <div className="form-grid item-grid quotation-item-grid">
    <Field label={lang === "th" ? "ประเภทรายการ" : "Item type"}><select value={mode} onChange={e=>update({mode:e.target.value as Item["mode"]})}><option value="QUANTITY">{lang === "th" ? "จำนวน × ราคาต่อหน่วย" : "Quantity × Unit Price"}</option>{mode === "AMOUNT" && <option value="AMOUNT">{lang === "th" ? "จำนวนเงิน" : "Amount"}</option>}<option value="TEXT">{lang === "th" ? "ข้อความเท่านั้น" : "Free Text"}</option></select></Field>
    <Field label={lang === "th" ? "หมวด" : "Category"}><input value={item.category} onChange={e=>update({category:e.target.value})}/></Field>
    <Field label={lang==="th"?"การแสดงจำนวนเงิน":"Amount display"}><select value={item.amountDisplay??"NUMBER"} onChange={e=>update({amountDisplay:e.target.value==="NUMBER"?undefined:e.target.value as Item["amountDisplay"]})}><option value="NUMBER">{lang==="th"?"จำนวนเงิน (คิดเงินตามปกติ)":"Amount (billable)"}</option><option value="OFFERED">Offered</option><option value="INCLUDED">Included</option></select></Field>
    {complimentary&&<div className="quotation-no-charge-note" role="status"><strong>{complimentaryLabel(item)} · {lang==="th"?"ไม่คิดเงิน":"No charge"}</strong><span>{lang==="th"?"ไม่นำรายการนี้ไปคำนวณยอดรวม ส่วนลด หรือ VAT ระบบเก็บราคาเดิมไว้เมื่อเปลี่ยนกลับเป็นจำนวนเงิน":"Excluded from totals, discounts and VAT. Previous prices are retained when switching back to Amount."}</span></div>}
    <Field rich span label={lang === "th" ? "รายการ" : "Description"}><RichTextEditor itemDescription lang={lang} label={lang==="th"?"รายการ":"Description"} value={item.description} doc={item.richText?.description} maxLength={5000} onChange={(description,doc)=>update({description,richText:{...item.richText,description:doc}})}/></Field>
    {!complimentary && mode === "QUANTITY" && <><Field label={lang === "th" ? "จำนวน" : "Quantity"}><NumberInput fractionDigits={12} min={0} value={item.qty} onValueChange={qty=>update({qty})}/></Field><Field label={lang === "th" ? "หน่วย" : "Unit"}><input value={item.unit} onChange={e=>update({unit:e.target.value})}/></Field><Field className="money-field" label={lang === "th" ? "ราคาต่อหน่วย" : "Unit Price"}><NumberInput min={0} value={item.unitPrice} max={100000000000} onValueChange={unitPrice=>update({unitPrice,netUnitPrice:undefined})}/></Field></>}
    {!complimentary && mode === "AMOUNT" && <Field className="money-field" label={lang === "th" ? "จำนวนเงิน" : "Amount"}><NumberInput min={0} value={item.amount??0} onValueChange={amount=>update({amount})}/></Field>}
    {!complimentary && mode === "QUANTITY" && <Field className="money-field quotation-net-field" label={lang === "th" ? "ราคาต่อหน่วยหลังส่วนลด" : "Unit Price after Discount"}><NumberInput aria-label={lang === "th" ? "ราคาต่อหน่วยหลังส่วนลด" : "Unit Price after Discount"} min={0} max={item.unitPrice} disabled={item.unitPrice<=0 || legacyUnitPrecision} value={netUnitPrice} onValueChange={net=>update({netUnitPrice:net,discountPrecision:6,discount:reverseDiscountPercent(item.unitPrice,net)})}/><small className="quotation-net-help">{legacyUnitPrecision?(lang==="th"?"ราคาเดิมมีทศนิยมเกิน 2 ตำแหน่ง ปรับราคาเต็มเป็น 2 ตำแหน่งก่อนกำหนดราคาสุทธิ":"This legacy price has more than 2 decimals. Edit the full unit price to 2 decimals before setting a net price."):item.netUnitPrice!==undefined?(lang === "th" ? "ฐาน VAT เดียวกับราคาต่อหน่วย · ยอดยึดราคาที่กรอก ส่วนลดปัด 6 ตำแหน่ง" : "Same VAT basis as Unit Price. Totals use the entered net price; the rate is rounded to 6 decimals."):(lang === "th"?"ราคาคำนวณแสดง 2 ตำแหน่ง · แก้ช่องนี้เพื่อกำหนดราคาสุทธิต่อหน่วย":"Calculated unit price shown to 2 decimals. Edit here to set the net unit price.")}</small></Field>}
    {!complimentary && mode !== "TEXT" && <Field label={(lang === "th" ? "ส่วนลด" : "Discount") + " (%)"}><NumberInput min={0} max={100} fractionDigits={6} minimumFractionDigits={6} step={0.000001} value={item.discount} onValueChange={discount=>update({discount,discountPrecision:6,netUnitPrice:undefined})}/></Field>}
    <Field rich span label={lang === "th" ? "รายละเอียด" : "Details"}><RichTextEditor lang={lang} label={lang==="th"?"รายละเอียด":"Details"} value={item.details} doc={item.richText?.details} maxLength={50000} onChange={(details,doc)=>update({details,richText:{...item.richText,details:doc}})}/></Field>
  </div>;
}

const DRAFT_KEY = "optima-quote-draft-v3:";
const RECOVERY_KEY = "optima-quote-recovery-v4:";
function tabRecoveryKey(email: string) {
  const key = "optima-quote-tab-v4:" + email;
  try {
    const existing = window.sessionStorage.getItem(key);
    if (existing) return RECOVERY_KEY + email + ":" + existing;
    const id = newId();
    window.sessionStorage.setItem(key, id);
    return RECOVERY_KEY + email + ":" + id;
  } catch { return RECOVERY_KEY + email + ":" + newId(); }
}
function readDraft(key: string) {
  try { const active = window.sessionStorage.getItem(key); if (active) return active; } catch { /* Try the account-specific recovery copies. */ }
  try {
    const email = key.slice(DRAFT_KEY.length);
    const prefix = RECOVERY_KEY + email + ":";
    let latest = "", timestamp = 0;
    for (let i = 0; i < window.localStorage.length; i++) {
      const name = window.localStorage.key(i);
      if (!name?.startsWith(prefix)) continue;
      const value = window.localStorage.getItem(name) ?? "";
      try {
        const parsed = JSON.parse(value);
        if (parsed.ownerEmail === email && typeof parsed.backupAt === "number" && parsed.backupAt > timestamp) { latest = value; timestamp = parsed.backupAt; }
      } catch { /* Preserve malformed copies; never import another account. */ }
    }
    return latest;
  } catch { return ""; }
}
const subscribeDraft = (notify: () => void) => { window.addEventListener("storage", notify); return () => window.removeEventListener("storage", notify); };
const draftSignature = (value: unknown) => typeof value === "string" && value.length <= 2100000 && /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(value) ? value.replace(/^data:image\/jpg;base64,/, "data:image/jpeg;base64,") : "";
function restoreDraft(serialized: string): State {
  const base = fresh();
  if (!serialized) return base;
  try {
    const parsed = JSON.parse(serialized) as Partial<State> & Record<string, unknown>;
    const manualDocumentNumbering = Boolean(parsed.manualDocumentNumbering);
    const draft = { ...parsed };
    delete draft.manualDocumentNumbering;
    delete draft.typeDrafts;
    delete draft.draftRegistry;
    delete draft.savedSnapshots;
    delete draft.ownerEmail;
    delete draft.backupAt;
    return normalizeState({ ...draft, documentNo: manualDocumentNumbering ? String(parsed.documentNo ?? "") : "", signatureDataUrl: draftSignature(parsed.signatureDataUrl) });
  } catch { return base; }
}

function restoreRegistry(serialized: string, initial: State, drafts: TypeDrafts): DraftRegistry<State> {
  try {
    const source = JSON.parse(serialized).draftRegistry;
    if (source && typeof source.activeKey === "string" && source.entries && typeof source.entries === "object") {
      const entries: DraftRegistry<State>["entries"] = {};
      for (const [key, entry] of Object.entries(source.entries) as Array<[string, {family: string; state: Partial<State>}]>) {
        if (entry && typeof entry.family === "string" && entry.state && ["QUOTATION", "INVOICE", "RECEIPT"].includes(String(entry.state.documentType)) && !entry.state.historyVersion) entries[key] = { family: entry.family, state: normalizeState({ ...entry.state, signatureDataUrl: draftSignature(entry.state.signatureDataUrl) }) };
      }
      if (entries[source.activeKey]) { entries[source.activeKey].state = initial; return { activeKey: source.activeKey, entries }; }
    }
  } catch { /* Upgrade v3 conservatively without treating drafts as saved. */ }
  return createDraftRegistry(initial, drafts);
}

function restoreSavedSnapshots(serialized: string): Record<string, string> {
  try {
    const saved = JSON.parse(serialized).savedSnapshots;
    if (saved && typeof saved === "object") {
      const result: Record<string, string> = {};
      for (const [id, value] of Object.entries(saved)) {
        try { if (typeof value === "string" && JSON.parse(value).id === id) result[id] = stateFingerprint(JSON.parse(value)); } catch { /* Unknown baseline remains dirty. */ }
      }
      return result;
    }
  } catch { /* Unknown baselines are dirty, not assumed saved. */ }
  return {};
}

function restorePricingDraft(storageKey: string): {values: PricingValues; baseline: string; unmappedItems?:number; sourceQuotationId?:string} {
  const blank = blankPricingValues();
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(storageKey + ":pricing") ?? "null");
    if (parsed?.values && typeof parsed.values === "object") {
      const values = { ...blank };
      for (const key of Object.keys(blank) as Array<keyof PricingValues>) {
        const value = parsed.values[key];
        if (["client", "currency", "priceMode"].includes(key)) { if (typeof value === "string") Object.assign(values, {[key]: value}); }
        else if (value === null || typeof value === "number" && Number.isFinite(value) && value >= 0) Object.assign(values, {[key]: value});
      }
      if(validQuotationDiscountContext(parsed.values.quotationDiscounts))values.quotationDiscounts=parsed.values.quotationDiscounts;
      values.priceMode = values.priceMode === "INCLUDE" ? "INCLUDE" : "EXCLUDE";
      if (parsed.values.calculationVersion === 1 || parsed.values.calculationVersion === 2 || parsed.values.calculationVersion === 3) values.calculationVersion = parsed.values.calculationVersion;
      return {values, baseline: typeof parsed.baseline === "string" ? parsed.baseline : stableFingerprint(blank), unmappedItems:Number.isInteger(parsed.unmappedItems)&&parsed.unmappedItems>=0&&parsed.unmappedItems<=500?parsed.unmappedItems:undefined, sourceQuotationId:typeof parsed.sourceQuotationId==="string"?parsed.sourceQuotationId:undefined};
    }
  } catch { /* Start blank without discarding a blocked/unreadable copy. */ }
  return {values: blank, baseline: stableFingerprint(blank)};
}

type TypeDrafts = Partial<Record<DocumentType, State>>;
function restoreTypeDrafts(serialized: string): TypeDrafts {
  const drafts: TypeDrafts = {};
  try {
    const parsed = JSON.parse(serialized);
    for (const type of ["QUOTATION", "INVOICE", "RECEIPT"] as const) {
      const value = parsed?.typeDrafts?.[type];
      if (value && value.documentType === type) drafts[type] = normalizeState({ ...value, signatureDataUrl: draftSignature(value.signatureDataUrl) });
    }
  } catch { /* Old single-document drafts remain supported. */ }
  return drafts;
}

export default function Workspace({ user, role, isSuperAdmin, signOutPath }: { user: { displayName: string; email: string }; role: "ADMIN" | "USER"; isSuperAdmin?: boolean; signOutPath: string }) {
  const storageKey = DRAFT_KEY + user.email.trim().toLowerCase();
  const serializedDraft = useSyncExternalStore<string | null>(subscribeDraft, () => readDraft(storageKey), () => null);
  if (serializedDraft === null) return <div className="app-boot" aria-label="Loading"><strong>OPTIMA</strong></div>;
  return <WorkspaceApp key={storageKey} user={user} role={role} isSuperAdmin={isSuperAdmin} signOutPath={signOutPath} initialState={restoreDraft(serializedDraft)} initialDrafts={restoreTypeDrafts(serializedDraft)} serializedDraft={serializedDraft} storageKey={storageKey}/>;
}

function WorkspaceApp({ user, role, isSuperAdmin, signOutPath, initialState, initialDrafts, serializedDraft, storageKey }: { user: { displayName: string; email: string }; role: "ADMIN" | "USER"; isSuperAdmin?: boolean; signOutPath: string; initialState: State; initialDrafts: TypeDrafts; serializedDraft: string; storageKey: string }) {
  const effectiveSuperAdmin = typeof isSuperAdmin === "boolean" ? isSuperAdmin : user.email.trim().toLowerCase() === "thanajirath@optima-training.com";
  const [issuerProfile,setIssuerProfile]=useState<IssuerProfile|null>(null);
  const [hasDocumentDefaults,setHasDocumentDefaults]=useState(false);
  const [profileReady,setProfileReady]=useState(false);
  const [documentDefaults,setDocumentDefaults]=useState<DocumentDefaults>(defaultDocumentSettings);
  const [companySettings,setCompanySettings]=useState<CompanySettings>(defaultCompanySettings);
  const [settingsReady,setSettingsReady]=useState(false),[settingsError,setSettingsError]=useState(''),[profileError,setProfileError]=useState(''),[settingsRetry,setSettingsRetry]=useState(0);
  const profileRequest=useRef(0),settingsRequest=useRef(0);
  const newDocument=useCallback((lang:'th'|'en')=>({...fresh(hasDocumentDefaults?documentDefaults.lang:lang),...documentDefaults,lang:hasDocumentDefaults?documentDefaults.lang:lang,companySnapshot:{...companySettings},...defaultIssuerFields(issuerProfile,user.email),optimaSignatoryName:companySettings.signatoryName,optimaSignatoryPosition:companySettings.signatoryPosition,signatureKey:companySettings.signatureKey??""}),[hasDocumentDefaults,documentDefaults,companySettings,issuerProfile,user.email]);
  const [state, setState] = useState<State>(()=>serializedDraft?initialState:{...initialState,...defaultIssuerFields(null,user.email)});
  function useProfile(profile:IssuerProfile){++profileRequest.current;setIssuerProfile(profile);setProfileReady(true);setProfileError('');}
  function useDefaults(value:DocumentDefaults){++settingsRequest.current;setDocumentDefaults(value);setHasDocumentDefaults(true);}
  function useCompany(value:CompanySettings){++settingsRequest.current;setCompanySettings(value);}
  useEffect(()=>{let active=true;const request=++profileRequest.current;(async()=>{const {response,data}=await readApiJson<{profile?:unknown} >('/api/profile',15000);if(!response.ok)throw Error('Unable to load issuer profile');if(data.profile!==null&&!validIssuerProfile(data.profile))throw Error('Invalid issuer profile response');if(active&&request===profileRequest.current){setProfileError('');setIssuerProfile(data.profile as IssuerProfile|null);setProfileReady(true);}})().catch(()=>{if(active&&request===profileRequest.current)setProfileError('Unable to load issuer profile. Please retry.');});return()=>{active=false;};},[user.email,settingsRetry]);
  useEffect(()=>{let active=true;const request=++settingsRequest.current;(async()=>{const {response,data}=await readApiJson<{defaults:unknown;company:unknown;hasDefaults?:boolean;error?:string} >('/api/settings',15000);if(!response.ok||!validDocumentDefaults(data.defaults)||!validCompanySettings(data.company))throw Error(data.error||'Unable to load settings');if(active&&request===settingsRequest.current){setSettingsError('');setDocumentDefaults(data.defaults);setHasDocumentDefaults(!!data.hasDefaults);setCompanySettings(data.company);setSettingsReady(true);}})().catch(e=>{if(active&&request===settingsRequest.current)setSettingsError(e instanceof Error?e.message:'Unable to load settings');});return()=>{active=false;};},[user.email,settingsRetry]);
  const initialFingerprint=useRef(stableFingerprint(state)),initialDefaultsApplied=useRef(!!serializedDraft);
  useEffect(()=>{if(!initialDefaultsApplied.current&&settingsReady&&profileReady){initialDefaultsApplied.current=true;setState(current=>stableFingerprint(current)===initialFingerprint.current?newDocument(current.lang):current);}},[settingsReady,profileReady,newDocument]);
  const [savedSnapshotsState, setSavedSnapshotsState] = useState<Record<string, string>>(() => restoreSavedSnapshots(serializedDraft));
  const savedSnapshots = useRef<Record<string, string>>(savedSnapshotsState);
  const recordSavedSnapshot = useCallback((id: string, fp: string) => {
    savedSnapshots.current = { ...savedSnapshots.current, [id]: fp };
    setSavedSnapshotsState((prev) => ({ ...prev, [id]: fp }));
  }, []);
  const registry = useRef(restoreRegistry(serializedDraft, initialState, initialDrafts));
  const [recoveryKey] = useState(() => tabRecoveryKey(user.email.trim().toLowerCase()));
  const searchRequest = useRef(0),logRequest=useRef(0);
  const saveAttempts = useRef(new Map<string,{requestId:string; original:State; submitted?:State}>());
  const saveInFlight = useRef(false);
  const typeDrafts = useRef<TypeDrafts>({ ...initialDrafts, [initialState.documentType]: initialState });
  const documentRequest = useRef(0);
  const [documentGen, setDocumentGen] = useState(0);
  const nextDocumentGeneration = useCallback(() => {
    const next = ++documentRequest.current;
    setDocumentGen(next);
    return next;
  }, []);
  const signatureRequest=useRef(0);
  const [signatureRead,setSignatureRead]=useState({generation:0,busy:false});
  const readingSignature=signatureRead.busy&&signatureRead.generation===documentGen;
  const printPreparing = useRef(false);
  const revisionRequest = useRef(0);
  const activeDocument = useRef(state);
  useEffect(() => { activeDocument.current = state; }, [state]);
  const storageWarning = useRef(false);
  const leaving = useRef(false);
  const [draftRevision, setDraftRevision] = useState(0);
  const replaceDocument = (next: State, previous = state) => {
    rememberDraft(registry.current, previous);
    activateDraft(registry.current, next);
    if (!previous.historyVersion) typeDrafts.current[previous.documentType] = previous;
    typeDrafts.current[next.documentType] = next;
    ++revisionRequest.current;
    setRevisionRows([]);
    setCurrentVersion(null);
    setState(next);
    setEditorStage("details");setExpandedItem(next.items[0]?.id??"");
  };
  const [withholdingVisited,setWithholdingVisited]=useState(false),[withholdingDirty,setWithholdingDirty]=useState(false);
  const [settingsVisited,setSettingsVisited]=useState(false),[settingsDirty,setSettingsDirty]=useState(false);
  const menuRef = useRef<HTMLElement>(null);
  const toolbarRef = useRef<HTMLElement>(null);
  const editorRef = useRef<HTMLElement>(null);
  const pendingItemFocus = useRef<string | null>(null);
  const [editorStage,setEditorStage]=useState<EditorStage>("details");
  const [previewMode,setPreviewMode]=useState<"split"|"edit"|"preview">("split");
  const [previewZoom,setPreviewZoom]=useState<"fit"|"actual">("fit");
  const [expandedItem,setExpandedItem]=useState<string>(initialState.items[0]?.id??"");
  const [filtersOpen,setFiltersOpen]=useState(false);
  const lastEditorIdentity=useRef({id:state.id,type:state.documentType,first:state.items[0]?.id});
  useEffect(()=>{const prior=lastEditorIdentity.current;if(prior.type!==state.documentType||prior.id!==state.id&&prior.first!==state.items[0]?.id){setEditorStage("details");setExpandedItem(state.items[0]?.id??"");}else if(expandedItem&&!state.items.some(item=>item.id===expandedItem)){setExpandedItem(state.items[0]?.id??"");}lastEditorIdentity.current={id:state.id,type:state.documentType,first:state.items[0]?.id};},[state.id,state.documentType,state.items,expandedItem]);
  const workspacePositions=useRef<Record<string,number>>({edit:0,split:0,preview:0});
  const changePreviewMode=(mode:"edit"|"split"|"preview")=>{workspacePositions.current[previewMode]=window.scrollY;setPreviewMode(mode);requestAnimationFrame(()=>window.scrollTo({top:workspacePositions.current[mode]??0,behavior:"instant"}));};
  const [view, setView] = useState<"pricing" | "builder" | "documents" | "logs" | "settings" | "withholding">("pricing");
  const activeView = useRef(view);
  useEffect(() => {
    if (activeView.current !== view && typeof window !== "undefined" && window.scrollY > 0) {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
    activeView.current = view;
  }, [view]);
  useIsomorphicLayoutEffect(() => {
    const menu = menuRef.current, toolbar = toolbarRef.current;
    if (!menu || !toolbar) return;
    let frame = 0, disposed = false;
    const update = () => {
      const root = menu.parentElement;
      if (!root || disposed) return;
      const menuHeight = Math.ceil(menu.getBoundingClientRect().height);
      const toolbarHeight = Math.ceil(toolbar.getBoundingClientRect().height);
      const pinnedToolbar = getComputedStyle(toolbar).position === "sticky";
      const nextMenu = `${menuHeight}px`;
      const nextToolbar = `${toolbarHeight}px`;
      const nextPreviewTop = `${menuHeight + (pinnedToolbar ? toolbarHeight + 8 : 0) + 12}px`;
      if (root.style.getPropertyValue("--workspace-menu-height") !== nextMenu) root.style.setProperty("--workspace-menu-height", nextMenu);
      if (root.style.getPropertyValue("--workspace-toolbar-height") !== nextToolbar) root.style.setProperty("--workspace-toolbar-height", nextToolbar);
      if (root.style.getPropertyValue("--workspace-preview-top") !== nextPreviewTop) root.style.setProperty("--workspace-preview-top", nextPreviewTop);
    };
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(update); };
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(menu); observer?.observe(toolbar);
    window.addEventListener("resize", schedule);
    window.addEventListener("afterprint", schedule);
    window.visualViewport?.addEventListener("resize", schedule);
    void document.fonts?.ready.then(() => { if (!disposed) schedule(); });
    return () => {
      disposed = true; cancelAnimationFrame(frame); observer?.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("afterprint", schedule);
      window.visualViewport?.removeEventListener("resize", schedule);
    };
  }, [view, previewMode]);
  const duplicateInFlight = useRef(false);
  const [duplicating, setDuplicating] = useState(false);
  const restoredQuotation = initialState.documentType === "QUOTATION" ? initialState : initialDrafts.QUOTATION;
  const [initialPricing] = useState(() => restorePricingDraft(storageKey));
  const [pricingValues, setPricingValues] = useState(() => initialPricing.values);
  const [pricingBaselineState, setPricingBaselineState] = useState(() => initialPricing.baseline);
  const pricingBaseline = useRef(initialPricing.baseline);
  const updatePricingBaseline = useCallback((fp: string) => {
    pricingBaseline.current = fp;
    setPricingBaselineState(fp);
  }, []);
  const [unmappedPricingItems, setUnmappedPricingItems] = useState(()=>{
    if(initialPricing.unmappedItems!==undefined)return initialPricing.unmappedItems;
    // Compatibility with existing calculator sessions: infer a partial import
    // only when its recorded baseline matches this quotation, never a new login.
    const imported=restoredQuotation?.id?pricingValuesFromQuotation(restoredQuotation):null;
    return imported&&initialPricing.baseline===stableFingerprint(imported.values)?imported.unmappedItems:0;
  });
  const [loadedQuotationId, setLoadedQuotationId] = useState(() => initialPricing.sourceQuotationId ?? restoredQuotation?.id ?? "");
  const [status, setStatus] = useState(() => {
    try {
      if (typeof window !== "undefined" && window.localStorage.getItem("optima-quote-draft-v2")) {
        return initialState.lang === "th"
          ? "พบฉบับร่างรุ่นเก่าที่ไม่ระบุบัญชีเจ้าของ ระบบเก็บต้นฉบับไว้และยังไม่นำเข้า เพื่อป้องกันข้อมูลข้ามบัญชี"
          : "An older draft has no verified account owner. Its original copy is preserved and has not been imported to prevent cross-account exposure.";
      }
    } catch { /* Storage access is optional. */ }
    return "";
  });
  const [receiptSourceState, setReceiptSourceState] = useState<{
    key: string;
    data: { id: string; no: string; source: State; balance: PaymentSummary } | null;
    error: string;
    loading: boolean;
  }>({ key: "", data: null, error: "", loading: false });
  const [receiptSourceRetry,setReceiptSourceRetry]=useState(0);
  const receiptSourceKey = state.documentType === "RECEIPT" && state.relatedInvoiceNo
    ? `${state.relatedInvoiceNo}\0${state.id ?? ""}\0${state.revision ?? ""}\0${receiptSourceRetry}`
    : "";
  const receiptSource = receiptSourceKey && receiptSourceState.key === receiptSourceKey ? receiptSourceState.data : null;
  const receiptSourceError = receiptSourceKey && receiptSourceState.key === receiptSourceKey ? receiptSourceState.error : "";
  const receiptSourceLoading = Boolean(receiptSourceKey) && (receiptSourceState.key !== receiptSourceKey || receiptSourceState.loading);
  const [rows, setRows] = useState<SavedRow[]>([]);

  const [logs, setLogs] = useState<LogRow[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [importingInvoice, setImportingInvoice] = useState(false);
  const [invoiceScopeLayout, setInvoiceScopeLayout] = useState<InvoiceScopeLayout>("GROUPED");
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState("");
  const [cancelTarget, setCancelTarget] = useState<SavedRow | null>(null);
  const [cancelError, setCancelError] = useState("");
  const cancelDialog = useRef<HTMLDialogElement>(null);
  const cancelling = useRef(false);
  useEffect(() => {
    const dialog = cancelDialog.current;
    if (!cancelTarget || !dialog) return;
    dialog.showModal();
    dialog.querySelector<HTMLButtonElement>("button")?.focus();
    return () => { if (dialog.open) dialog.close(); };
  }, [cancelTarget]);
  const [archived, setArchived] = useState(false);
  const [revisionRows, setRevisionRows] = useState<Array<{revision: number; payload: Partial<State>; status: string; createdAt: string}>>([]);
  const [currentVersion, setCurrentVersion] = useState<State | null>(null);
  const [listOffset, setListOffset] = useState(0);
  const [documentFilters,setDocumentFilters]=useState({type:'',status:'',currency:'',owner:'',from:'',to:''});
  const documentFilterQuery=new URLSearchParams(Object.entries(documentFilters).filter(([,value])=>value)).toString();
  const [logFilters,setLogFilters]=useState(emptyActivityFilters);
  const logFilterQuery=new URLSearchParams(Object.entries(logFilters).filter(([,v])=>v)).toString();
  const [logOffset, setLogOffset] = useState(0);
  const [printOptionsOpen, setPrintOptionsOpen] = useState(false);
  const [pdfGenerating, setPdfGenerating] = useState<"fit" | "paginate" | null>(null);
  const signingOutRef = useRef(false);
  const [payment, setPayment] = useState<{documentId:string; summary:PaymentSummary} | null>(null);
  const [paymentErrorState, setPaymentErrorState] = useState<{documentId:string; message:string} | null>(null);
  const paymentError = state.id && paymentErrorState?.documentId === state.id ? paymentErrorState.message : "";
  const [paymentRefresh, setPaymentRefresh] = useState(0);
  const t = copy[state.lang];
  const duplicateLabel = state.lang === "th" ? "ทำสำเนาเป็นร่างใหม่" : "Duplicate as draft";
  const duplicateShortLabel = state.lang === "th" ? "ทำสำเนา" : "Duplicate";
  const duplicateDisabled = saving || loading || duplicating || readingSignature || !settingsReady || !profileReady;
  const summary = useMemo(() => calculatePricing(state), [state]);
  const legacyNumber = Boolean(state.id && state.documentNo && !validDocumentNumber(state.documentNo, state.documentType, state.issueDate));
  const checkDraftDirty = useCallback((draft: State, snapshots: Record<string, string>) => {
    if (draft.historyVersion) return false;
    if (draft.id) return stateFingerprint(draft) !== snapshots[draft.id];
    const base = newDocument(draft.lang);
    const defaults: State = draft.documentType === "QUOTATION" ? base : { ...base, documentType: draft.documentType, documentStatus: "DRAFT",workflowVersion:1, withholdingTaxRate: draft.documentType === "RECEIPT" ? 0 : 3, ...paymentDocumentDates(draft.documentType,base.issueDate), items: [paymentItem(draft.documentType, draft.lang)], showDiscount: false, paymentTerms: "" };
    const fingerprint = (value: State) => {
      const normalized = normalizeState(value);
      // Item identifiers distinguish drafts, not whether the user edited them.
      return stableFingerprint({ ...normalized, cancelled: Boolean(normalized.cancelled), historyVersion: Boolean(normalized.historyVersion), items: normalized.items.map(item => ({ ...item, id: "" })) });
    };
    return fingerprint(draft) !== fingerprint(defaults);
  }, [newDocument]);
  const isDirty = useCallback((draft: State) => checkDraftDirty(draft, savedSnapshots.current), [checkDraftDirty]);
  const dirty = useMemo(() => checkDraftDirty(state, savedSnapshotsState), [state, savedSnapshotsState, checkDraftDirty]);
  const pricingDirty = useMemo(() => stableFingerprint(pricingValues) !== pricingBaselineState, [pricingValues, pricingBaselineState]);
  const hasPendingDrafts = useCallback(() => {
    if (withholdingDirty || settingsDirty || pricingDirty) return true;
    if (Object.entries(registry.current.entries).some(([key, entry]) => key !== registry.current.activeKey && checkDraftDirty(entry.state, savedSnapshots.current))) return true;
    const active = state.historyVersion ? registry.current.entries[registry.current.activeKey]?.state ?? state : state;
    return checkDraftDirty(active, savedSnapshots.current);
  }, [withholdingDirty, settingsDirty, pricingDirty, state, checkDraftDirty]);
  const confirmDiscard = (draft: State = state) => !isDirty(draft) || window.confirm(state.lang === "th" ? "มีการแก้ไขที่ยังไม่บันทึก ต้องการทำต่อและแทนฉบับร่างนี้หรือไม่?" : "You have unsaved changes. Continue and replace this draft?");
  const patch = (values: Partial<State>) => setState((current) => ({ ...current, ...values }));
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => { if (!leaving.current && hasPendingDrafts()) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [hasPendingDrafts]);
  useEffect(() => {
    const id = pendingItemFocus.current;
    if (!id) return;
    pendingItemFocus.current = null;
    if (view !== "builder") return;
    const card = Array.from(editorRef.current?.querySelectorAll<HTMLElement>("[data-item-id]") ?? []).find(element => element.dataset.itemId === id);
    const description = card?.querySelector<HTMLElement>("[data-item-description]");
    if (!description || description.matches(":disabled")) return;
    description.focus({preventScroll:true});
    card?.scrollIntoView?.({block:"start",behavior:"auto"});
  }, [state.items, view]);
  const updateItem = (id: string, values: Partial<Item>) => setState((current) => ({ ...current, items: current.items.map((item) => item.id === id ? { ...item, ...values } : item) }));
  const addItem = (afterId?: string, prepared?:Item) => {
    if (saving || importingInvoice || state.cancelled || state.historyVersion || state.items.length >= 500) return;
    const item: Item = prepared ?? (state.documentType === "QUOTATION"
      ? {id:newId(),category:"",description:"",details:"",qty:1,unit:state.lang === "th" ? "วัน" : "Day",unitPrice:0,discount:0}
      : paymentItem(state.documentType,state.lang));
    pendingItemFocus.current = item.id;
    setExpandedItem(item.id);setEditorStage("items");
    setState(current => {
      if (current.items.length >= 500 || current.cancelled || current.historyVersion || current.documentType !== state.documentType) return current;
      const index = afterId ? current.items.findIndex(row => row.id === afterId) : current.items.length - 1;
      if (index < 0) return current;
      const items = [...current.items];
      items.splice(index+1,0,item);
      return {...current,items};
    });
  };
  const moveItem = (id: string, direction: -1 | 1) => setState((current) => {
    const index = current.items.findIndex((item) => item.id === id);
    const nextIndex = index + direction;
    if (index < 0 || nextIndex < 0 || nextIndex >= current.items.length) return current;
    const items = [...current.items];
    [items[index], items[nextIndex]] = [items[nextIndex], items[index]];
    return { ...current, items };
  });

  const loadDocuments = useCallback(async (q = "", showArchived = archived, offset = 0) => {
    const requestId = ++searchRequest.current;
    setLoading(true);
    try { const {response,data}=await readApiJson<{ error?: string; documents: SavedRow[] } >("/api/documents?q=" + encodeURIComponent(q) + "&offset=" + offset + (showArchived ? "&archived=1" : "") + (documentFilterQuery?"&"+documentFilterQuery:""));  if (!response.ok||!Array.isArray(data.documents)) throw new Error(data.error||"Invalid document response"); if (requestId === searchRequest.current) { setRows(data.documents); setListOffset(offset); } }
    catch { if (requestId === searchRequest.current) setStatus(copy[state.lang].loadError); }
    finally { if (requestId === searchRequest.current) setLoading(false); }
  }, [state.lang, archived, documentFilterQuery]);
  const loadLogs = useCallback(async (offset = 0) => {
    const request=++logRequest.current;
    setLoading(true);
    try { const {response,data}=await readApiJson<{ error?: string; logs: LogRow[] } >("/api/audit-logs?offset=" + offset + (logFilterQuery?"&"+logFilterQuery:""));  if (!response.ok||!Array.isArray(data.logs)) throw new Error(data.error||"Invalid activity response"); if(request===logRequest.current){setLogs(data.logs);setLogOffset(offset);} }
    catch {if(request===logRequest.current)setStatus(copy[state.lang].loadError);}
    finally {if(request===logRequest.current)setLoading(false);}
  }, [state.lang,logFilterQuery]);
  useEffect(()=>{if(view!=="logs")return;const timer=setTimeout(()=>void loadLogs(0),300);return()=>clearTimeout(timer);},[logFilterQuery,view,loadLogs]);

  useEffect(() => { const timer = window.setTimeout(() => { if (view === "documents") loadDocuments(query); }, 300); return () => window.clearTimeout(timer); }, [query, view, loadDocuments]);
  useEffect(() => {
    if (state.historyVersion) return;
    rememberDraft(registry.current, state);
    typeDrafts.current[state.documentType] = state;
    const snapshots = Object.fromEntries(Object.entries(typeDrafts.current).map(([type, draft]) => [type, { ...draft }]));
    const backup = JSON.stringify({ ...state, manualDocumentNumbering: true, typeDrafts: snapshots, draftRegistry: registry.current, savedSnapshots: savedSnapshots.current, ownerEmail: user.email.trim().toLowerCase(), backupAt: currentEpochMs() });
    let sessionSaved = false, recoverySaved = false;
    try { window.sessionStorage.setItem(storageKey, backup); sessionSaved = true; } catch { /* In-memory drafts remain intact. */ }
    try { window.localStorage.setItem(recoveryKey, backup); recoverySaved = true; } catch { /* Preserve the previous successful recovery copy. */ }
    if (sessionSaved && recoverySaved) storageWarning.current = false;
    else if (!storageWarning.current) {
      storageWarning.current = true;
      const warning = state.lang === "th" ? "เบราว์เซอร์สำรองฉบับร่างได้ไม่ครบ กรุณาบันทึกเอกสารก่อนรีเฟรชหรือปิดหน้า" : "Browser draft backup is incomplete. Save your documents before refreshing or closing this page.";
      queueMicrotask(() => setStatus(warning));
    }
  }, [state, draftRevision, storageKey, recoveryKey, user.email]);

  // --- Periodic Firestore Auto-Save ---
  const [firestoreUid, setFirestoreUid] = useState<string | null>(null);
  const [autoSaveStatus, setAutoSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [autoSaveErrorReason, setAutoSaveErrorReason] = useState<string>("");
  const [autoSaveFeedback, setAutoSaveFeedback] = useState<"hidden" | "saving" | "completed">("hidden");
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [autoSaveMode, setAutoSaveMode] = useState<"firestore" | "local" | null>(null);
  const firestoreExistsRef = useRef<Record<string, boolean>>({});
  const firestoreFingerprintRef = useRef<Record<string, string>>({});
  const autoSaveInFlightRef = useRef(false);
  const hydratedRemoteDraftsRef = useRef<Set<string>>(new Set());
  const hydrationInFlightRef = useRef<Record<string, Promise<void>>>({});
  const autoSaveFeedbackTimerRef = useRef<number | null>(null);
  const autoSaveRetryTimerRef = useRef<number | null>(null);
  const autoSaveRetryCountRef = useRef(0);

  const clearAutoSaveFeedbackTimer = useCallback(() => {
    if (autoSaveFeedbackTimerRef.current !== null) {
      window.clearTimeout(autoSaveFeedbackTimerRef.current);
      autoSaveFeedbackTimerRef.current = null;
    }
  }, []);

  const clearAutoSaveRetryTimer = useCallback(() => {
    if (autoSaveRetryTimerRef.current !== null) {
      window.clearTimeout(autoSaveRetryTimerRef.current);
      autoSaveRetryTimerRef.current = null;
    }
  }, []);

  const flashAutoSaveCompleted = useCallback(() => {
    clearAutoSaveFeedbackTimer();
    setAutoSaveFeedback("completed");
    autoSaveFeedbackTimerRef.current = window.setTimeout(() => {
      autoSaveFeedbackTimerRef.current = null;
      setAutoSaveFeedback("hidden");
    }, 2_400);
  }, [clearAutoSaveFeedbackTimer]);

  useEffect(() => () => {
    clearAutoSaveFeedbackTimer();
    clearAutoSaveRetryTimer();
  }, [clearAutoSaveFeedbackTimer, clearAutoSaveRetryTimer]);

  useEffect(() => {
    void testFirestoreConnection();
    const auth = getFirebaseAuthClient();
    const expectedEmail = user.email.trim().toLowerCase();
    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      if (!fbUser) {
        setFirestoreUid(null);
        return;
      }
      const fbEmail = fbUser.email?.trim().toLowerCase() ?? "";
      if (fbEmail && fbEmail !== expectedEmail) {
        setFirestoreUid(null);
        void firebaseSignOut(auth).catch(() => {});
        return;
      }
      setFirestoreUid(fbUser.uid);
    });
    return () => unsubscribe();
  }, [user.email]);

  useEffect(() => {
    if (!firestoreUid || view !== "builder" || state.historyVersion || state.cancelled) return;
    const draftId = draftDocIdFor(state.documentType, state.id);
    const cacheKey = `${firestoreUid}:${draftId}`;
    if (hydratedRemoteDraftsRef.current.has(cacheKey)) return;
    let active = true;
    const loadPromise = loadDraftFromFirestore(firestoreUid, draftId)
      .then((loaded) => {
        firestoreExistsRef.current[draftId] = loaded.exists;
        if (!active) return;
        hydratedRemoteDraftsRef.current.add(cacheKey);
        if (!loaded.exists) return;
        if (loaded.fingerprint) firestoreFingerprintRef.current[draftId] = loaded.fingerprint;
        if (loaded.updatedAtMs) {
          setLastSavedAt(loaded.updatedAtMs);
          setAutoSaveMode("firestore");
          setAutoSaveStatus("saved");
          setAutoSaveErrorReason("");
        }
        const current = activeDocument.current;
        const isBlankNewDraft =
          !current.id &&
          !current.clientCompany.trim() &&
          !current.programTitle.trim() &&
          current.items.every((item) => !item.unitPrice && !item.amount);
        const hasRemoteContent = Boolean(
          loaded.draft &&
            (loaded.draft.clientCompany.trim() ||
              loaded.draft.programTitle.trim() ||
              loaded.draft.documentNo.trim()),
        );
        if (
          isBlankNewDraft &&
          hasRemoteContent &&
          loaded.draft &&
          current.documentType === loaded.draft.documentType
        ) {
          setState((prev) =>
            normalizeState({
              ...prev,
              ...loaded.draft,
              id: prev.id,
            }),
          );
        }
      })
      .catch(() => {
        // Error already logged with structured context via handleFirestoreError.
        if (active) hydratedRemoteDraftsRef.current.add(cacheKey);
      })
      .finally(() => {
        if (hydrationInFlightRef.current[cacheKey] === loadPromise) {
          delete hydrationInFlightRef.current[cacheKey];
        }
      });
    hydrationInFlightRef.current[cacheKey] = loadPromise;
    return () => {
      active = false;
    };
  }, [firestoreUid, view, state.documentType, state.id, state.historyVersion, state.cancelled]);

  const persistAutoSaveRef = useRef<(snapshot: State, options?: { force?: boolean }) => Promise<void>>(async () => {});

  const persistAutoSave = useCallback(
    async (snapshot: State, options?: { force?: boolean }) => {
      if (
        snapshot.historyVersion ||
        snapshot.cancelled ||
        saveInFlight.current ||
        autoSaveInFlightRef.current ||
        leaving.current
      ) {
        return;
      }
      const draftId = draftDocIdFor(snapshot.documentType, snapshot.id);
      const sanitized = sanitizeDraftForFirestore(snapshot);
      const fingerprint = draftContentFingerprint(sanitized);
      if (!options?.force && firestoreFingerprintRef.current[draftId] === fingerprint) return;

      if (!firestoreUid) {
        clearAutoSaveRetryTimer();
        autoSaveRetryCountRef.current = 0;
        firestoreFingerprintRef.current[draftId] = fingerprint;
        clearAutoSaveFeedbackTimer();
        setAutoSaveErrorReason("");
        setAutoSaveStatus("saving");
        setAutoSaveFeedback("saving");
        autoSaveFeedbackTimerRef.current = window.setTimeout(() => {
          autoSaveFeedbackTimerRef.current = null;
          setLastSavedAt(Date.now());
          setAutoSaveMode("local");
          setAutoSaveStatus("saved");
          flashAutoSaveCompleted();
        }, 220);
        return;
      }

      const cacheKey = `${firestoreUid}:${draftId}`;
      const pendingHydration = hydrationInFlightRef.current[cacheKey];
      if (pendingHydration) {
        await Promise.race([
          pendingHydration,
          new Promise<void>((resolve) => window.setTimeout(resolve, 2_000)),
        ]);
        if (leaving.current || saveInFlight.current || autoSaveInFlightRef.current) return;
        if (!options?.force && firestoreFingerprintRef.current[draftId] === fingerprint) return;
      }

      autoSaveInFlightRef.current = true;
      clearAutoSaveRetryTimer();
      clearAutoSaveFeedbackTimer();
      setAutoSaveStatus("saving");
      setAutoSaveFeedback("saving");
      try {
        const result = await saveDraftToFirestore(
          firestoreUid,
          draftId,
          snapshot,
          Boolean(firestoreExistsRef.current[draftId]),
        );
        firestoreExistsRef.current[draftId] = result.existsOnServer;
        firestoreFingerprintRef.current[draftId] = result.fingerprint;
        autoSaveRetryCountRef.current = 0;
        setLastSavedAt(result.savedAtMs);
        setAutoSaveMode("firestore");
        setAutoSaveErrorReason("");
        setAutoSaveStatus("saved");
        flashAutoSaveCompleted();
      } catch (error) {
        const diagnosis = classifyAutoSaveError(error, snapshot.lang);
        setAutoSaveErrorReason(diagnosis.message);
        setAutoSaveStatus("error");
        setAutoSaveFeedback("hidden");
        const retryDelaysMs = [10_000, 30_000, 60_000];
        if (diagnosis.retryable && autoSaveRetryCountRef.current < retryDelaysMs.length) {
          const delay = retryDelaysMs[autoSaveRetryCountRef.current++];
          autoSaveRetryTimerRef.current = window.setTimeout(() => {
            autoSaveRetryTimerRef.current = null;
            void persistAutoSaveRef.current(activeDocument.current, { force: true });
          }, delay);
        }
      } finally {
        autoSaveInFlightRef.current = false;
      }
    },
    [firestoreUid, clearAutoSaveFeedbackTimer, clearAutoSaveRetryTimer, flashAutoSaveCompleted],
  );

  useEffect(() => {
    persistAutoSaveRef.current = persistAutoSave;
  }, [persistAutoSave]);

  const retryAutoSave = useCallback(() => {
    clearAutoSaveRetryTimer();
    autoSaveRetryCountRef.current = 0;
    setAutoSaveErrorReason("");
    void persistAutoSave(activeDocument.current, { force: true });
  }, [clearAutoSaveRetryTimer, persistAutoSave]);

  useEffect(() => {
    if (view !== "builder" || state.historyVersion || state.cancelled) return;
    const handleOnline = () => {
      if (autoSaveStatus === "error") {
        retryAutoSave();
      }
    };
    window.addEventListener("online", handleOnline);
    return () => window.removeEventListener("online", handleOnline);
  }, [view, state.historyVersion, state.cancelled, autoSaveStatus, retryAutoSave]);

  const autoSaveEditVersionRef = useRef(0);
  const autoSaveLastAttemptVersionRef = useRef(0);

  useEffect(() => {
    if (view !== "builder" || state.historyVersion || state.cancelled) return;
    const version = ++autoSaveEditVersionRef.current;
    const debounceTimer = window.setTimeout(() => {
      autoSaveLastAttemptVersionRef.current = version;
      void persistAutoSave(activeDocument.current);
    }, 3_000);
    return () => window.clearTimeout(debounceTimer);
  }, [state, view, persistAutoSave]);

  useEffect(() => {
    if (view !== "builder" || state.historyVersion || state.cancelled) return;
    const periodicTimer = window.setInterval(() => {
      if (autoSaveEditVersionRef.current === autoSaveLastAttemptVersionRef.current) return;
      autoSaveLastAttemptVersionRef.current = autoSaveEditVersionRef.current;
      void persistAutoSave(activeDocument.current);
    }, 15_000);
    return () => window.clearInterval(periodicTimer);
  }, [view, state.historyVersion, state.cancelled, persistAutoSave]);
  useEffect(() => {
    if (leaving.current) return;
    try { window.sessionStorage.setItem(storageKey + ":pricing", JSON.stringify({values: pricingValues, baseline: pricingBaseline.current, unmappedItems:unmappedPricingItems, sourceQuotationId:loadedQuotationId})); }
    catch {
      if (pricingDirty) {
        const warning = state.lang === "th" ? "สำรองข้อมูล Pricing ไม่ได้ กรุณาสร้างและบันทึก Quotation ก่อนปิดหน้า" : "Pricing backup is unavailable. Create and save a quotation before closing this page.";
        queueMicrotask(() => setStatus(warning));
      }
    }
  }, [pricingValues, pricingDirty, storageKey, state.lang, unmappedPricingItems, loadedQuotationId]);
  useEffect(() => { document.documentElement.lang = state.lang; }, [state.lang]);
  useEffect(() => {
    if (!state.id || state.documentType !== "INVOICE" || state.historyVersion || state.cancelled) return;
    let active = true;
    const id = state.id;
    (async()=>{
      const {response,data}=await readApiJson<{documentId:string;payment:PaymentSummary;error?:string} >(`/api/documents/${encodeURIComponent(id)}/reconciliation`);

      if (!active || activeDocument.current.id !== id || activeDocument.current.documentType !== "INVOICE") return;
      if (!response.ok || data.documentId !== id || !data.payment) throw new Error(data.error || "Unable to load payment status.");
      setPaymentErrorState(null);
      setPayment({documentId:id,summary:data.payment});
    })().catch(error=>{if(active && activeDocument.current.id===id)setPaymentErrorState({documentId:id,message:error instanceof Error?error.message:"Unable to load payment status."});});
    return ()=>{active=false;};
  }, [state.id,state.documentType,state.revision,state.historyVersion,state.cancelled,paymentRefresh]);
  useEffect(() => {
    if (!printOptionsOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const dialog = document.querySelector<HTMLElement>(".pdf-options");
    dialog?.querySelector<HTMLButtonElement>("button")?.focus();
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPrintOptionsOpen(false);
      if (event.key === "Tab" && dialog) {
        const controls = Array.from(dialog.querySelectorAll<HTMLElement>("button:not(:disabled), select, input, [tabindex='0']"));
        const index = controls.indexOf(document.activeElement as HTMLElement);
        if (controls.length && (event.shiftKey ? index <= 0 : index === controls.length - 1 || index < 0)) { event.preventDefault(); controls[event.shiftKey ? controls.length - 1 : 0].focus(); }
      }
    };
    window.addEventListener("keydown", close);
    return () => { window.removeEventListener("keydown", close); previous?.focus(); };
  }, [printOptionsOpen]);
  const printBaseTitle = useRef<string | null>(null);
  useEffect(() => {
    const cleanup = () => {
      delete document.documentElement.dataset.pdfMode;
      ["--pdf-fit-scale", "--pdf-fit-width", "--pdf-fit-padding-x", "--pdf-fit-padding-y"].forEach((property) =>
        document.documentElement.style.removeProperty(property),
      );
      if (printBaseTitle.current !== null) {
        document.title = printBaseTitle.current;
        printBaseTitle.current = null;
      }
    };
    window.addEventListener("afterprint", cleanup);
    return () => { window.removeEventListener("afterprint", cleanup); cleanup(); };
  }, []);

  async function resolvePdfSignatureDataUrl(doc: State): Promise<string> {
    const raw = doc.signatureDataUrl?.trim() || "";
    if (!raw || !raw.startsWith("data:image/")) return "";
    if (/^data:image\/(png|jpeg|jpg);base64,/i.test(raw)) return raw;
    try {
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("Signature decode failed"));
        img.src = raw;
      });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, img.naturalWidth || img.width);
      canvas.height = Math.max(1, img.naturalHeight || img.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) return "";
      ctx.drawImage(img, 0, 0);
      return canvas.toDataURL("image/png");
    } catch {
      return "";
    }
  }

  function buildDocumentFilename(doc: State): string {
    const filenameParts = [
      (doc.documentNo || typeLabel(doc.documentType, copy[doc.lang])).trim(),
      doc.clientCompany.trim(),
    ].filter(Boolean);
    const safeTitle = filenameParts
      .join(" - ")
      .replace(/[\\/:*?"<>|]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120);
    return safeTitle || `${doc.documentType || "OPTIMA-Document"}`;
  }

  async function downloadDocumentPdf(mode: "fit" | "paginate") {
    if (pdfGenerating || readingSignature) return;
    const doc = activeDocument.current;
    setPdfGenerating(mode);
    setStatus("");
    try {
      const signatureDataUrl = await resolvePdfSignatureDataUrl(doc);
      const response = await fetchWithAuth("/api/documents/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          document: {
            ...doc,
            companySnapshot: doc.companySnapshot ?? companySettings,
            signatureDataUrl,
          },
        }),
      });
      if (!response.ok) {
        const data = await parseApiBody<{ error?: string }>(response);
        throw new Error(
          data.error ||
            (doc.lang === "th"
              ? "สร้างไฟล์ PDF ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
              : "Unable to generate PDF. Please try again."),
        );
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${buildDocumentFilename(doc)}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setPrintOptionsOpen(false);
      setStatus(
        doc.lang === "th"
          ? "ดาวน์โหลดไฟล์ PDF เรียบร้อยแล้ว"
          : "PDF downloaded successfully.",
      );
    } catch (error) {
      setStatus(
        error instanceof Error
          ? error.message
          : doc.lang === "th"
            ? "สร้างไฟล์ PDF ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
            : "Unable to generate PDF. Please try again.",
      );
    } finally {
      setPdfGenerating(null);
    }
  }

  async function printDocument(mode: "fit" | "paginate") {
    if(printPreparing.current||readingSignature||pdfGenerating)return;
    const inIframe = typeof window !== "undefined" && window.self !== window.top;
    if (inIframe) {
      await downloadDocumentPdf(mode);
      return;
    }
    printPreparing.current=true;
    setStatus("");
    const generation=documentRequest.current, fingerprint=stateFingerprint(activeDocument.current);
    try {await waitForPrintAssets(document);}
    catch(error){if(generation===documentRequest.current)setStatus(state.lang==="th"?"รูปภาพหรือแบบอักษรเอกสารยังโหลดไม่สำเร็จ กรุณาลองใหม่ก่อนพิมพ์":error instanceof Error?error.message:"Unable to prepare PDF");return;}
    finally {printPreparing.current=false;}
    if(generation!==documentRequest.current || fingerprint!==stateFingerprint(activeDocument.current))return;
    const root = document.documentElement;
    const paper = document.querySelector<HTMLElement>(".paper");
    if (!paper) {
      await downloadDocumentPdf(mode);
      return;
    }
    const screenScale = Number.parseFloat(getComputedStyle(paper).zoom || paper.style.zoom || "1") || 1;
    const contentHeight = Math.max(A4_HEIGHT_PX, paper.scrollHeight ?? 0, (paper.getBoundingClientRect().height ?? 0) / screenScale);
    const fitScale = Math.min(1, (A4_HEIGHT_PX - 8) / contentHeight);
    if (mode === "fit" && 10.5 * fitScale < 7) { setStatus(state.lang === "th" ? "เนื้อหามากเกินไปสำหรับหน้าเดียวที่อ่านได้ กรุณาเลือกหลายหน้า" : "Too much content for a readable single page. Choose the multiple-page layout."); return; }
    root.dataset.pdfMode = mode;
    root.style.setProperty("--pdf-fit-scale", String(fitScale));
    root.style.setProperty("--pdf-fit-width", `${210 / fitScale}mm`);
    root.style.setProperty("--pdf-fit-padding-x", `${8 / fitScale}mm`);
    root.style.setProperty("--pdf-fit-padding-y", `${10 / fitScale}mm`);
    if (printBaseTitle.current === null) printBaseTitle.current = document.title;
    const safeTitle = buildDocumentFilename(activeDocument.current);
    if (safeTitle) document.title = safeTitle;

    setPrintOptionsOpen(false);
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => window.print()));
  }

  function revealEditorField(input: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement) {
    const foldToggles: HTMLButtonElement[] = [];
    let ancestor:HTMLElement|null=input.parentElement;
    while(ancestor&&ancestor!==editorRef.current){
      for(const stage of ["details","items","terms"] as const)if(ancestor.classList.contains("editor-stage-"+stage))setEditorStage(stage);
      if(ancestor.dataset.itemId)setExpandedItem(ancestor.dataset.itemId);
      if(ancestor.classList.contains("fold-body")&&ancestor.hidden){
        const toggle = ancestor.previousElementSibling as HTMLButtonElement | null;
        if (toggle) {
          toggle.click();
          foldToggles.push(toggle);
        }
      }
      ancestor=ancestor.parentElement;
    }
    if(previewMode==='preview')setPreviewMode('split');
    requestAnimationFrame(()=>{
      for (const toggle of foldToggles) {
        const body = toggle.nextElementSibling as HTMLElement | null;
        if (body?.hidden) toggle.click();
      }
      requestAnimationFrame(()=>{
        input.scrollIntoView?.({block:"center"});
        input.focus({preventScroll:true});
        input.reportValidity();
      });
    });
  }
  function invalidFieldMessage(input: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement): string {
    const th = state.lang === "th";
    const fieldLabel = (
      input.closest(".field")?.querySelector("span")?.textContent?.trim() ||
      input.getAttribute("aria-label")?.trim() ||
      ""
    ).replace(/\s*\*\s*$/, "");
    if (input instanceof HTMLInputElement && input.type === "email") {
      return th
        ? `รูปแบบอีเมลไม่ถูกต้อง (${fieldLabel || "อีเมล"}) กรุณาตรวจสอบก่อนบันทึก`
        : `Invalid email format (${fieldLabel || "Email"}). Please check before saving.`;
    }
    if (input.validity?.valueMissing) {
      if (!state.documentNo.trim() || !state.clientCompany.trim() || !state.issueDate) {
        return t.required;
      }
      return th
        ? `กรุณากรอกข้อมูลในช่อง ${fieldLabel || "ที่จำเป็น"}`
        : `Please fill in ${fieldLabel || "the required field"}.`;
    }
    if (input.validationMessage) {
      return fieldLabel ? `${fieldLabel}: ${input.validationMessage}` : input.validationMessage;
    }
    return t.required;
  }
  useEffect(()=>{
    if(!receiptSourceKey)return;
    let active=true;
    const key = receiptSourceKey;
    const invoiceNo = state.relatedInvoiceNo;
    void (async()=>{
      const {response,data}=await readApiJson<{documents:SavedRow[];error?:string}>("/api/documents?type=INVOICE&documentNo="+encodeURIComponent(invoiceNo));
      if(!response.ok)throw Error(data.error||"Cannot load invoice");
      const row=data.documents.find(row=>row.documentType==="INVOICE"&&row.documentNo===invoiceNo);if(!row)throw Error("Invoice unavailable");
      const [documentResult,balanceResult]=await Promise.all([readApiJson<{document:{payload:Partial<State>}}>("/api/documents/"+encodeURIComponent(row.id)),readApiJson<{payment:PaymentSummary}>("/api/documents/"+encodeURIComponent(row.id)+"/reconciliation")]);
      if(!documentResult.response.ok||!balanceResult.response.ok)throw Error("Cannot load invoice balance");
      if(active)setReceiptSourceState({key,data:{id:row.id,no:row.documentNo,source:normalizeState(documentResult.data.document.payload),balance:balanceResult.data.payment},error:"",loading:false});
    })().catch(error=>{if(active)setReceiptSourceState({key,data:null,error:error instanceof Error?error.message:"Cannot load invoice",loading:false});});
    return()=>{active=false;};
  },[receiptSourceKey,state.relatedInvoiceNo]);
  function useReceiptSource(){
    if(!receiptSource||receiptSource.no!==state.relatedInvoiceNo||state.documentType!=="RECEIPT"||state.id&&state.documentStatus!=="DRAFT")return;
    const source=receiptSource.source;
    patch({...quotationContacts(source),currency:source.currency,priceMode:source.priceMode,vatRate:source.vatRate,withholdingTaxRate:source.withholdingTaxRate,relatedQuotationId:source.relatedQuotationId,relatedQuotationNo:source.relatedQuotationNo,programTitle:source.programTitle,showProgramTitle:state.showProgramTitle??Boolean(source.programTitle.trim()),richText:{...state.richText,programTitle:source.richText?.programTitle}});
    setStatus(state.lang==="th"?"นำเข้าข้อมูลลูกค้าและผู้ออกเอกสารแล้ว ยอดรับชำระยังคงเดิม กรุณากรอกยอดของงวดนี้":"Customer and issuer details imported. Payment amounts are unchanged; enter this payment's service amount.");
  }
  async function saveDocument() {
    if (saveInFlight.current || saving || loading || duplicating || readingSignature || state.cancelled || state.historyVersion) return;
    const key = registry.current.activeKey;
    const th = state.lang === "th";
    let attempt = saveAttempts.current.get(key);
    if (!attempt?.submitted) {
      const invalid = Array.from(document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(".editor input, .editor select, .editor textarea")).find(input => !input.checkValidity());
      if (invalid) { revealEditorField(invalid); setStatus(invalidFieldMessage(invalid)); return; }
      if (!state.documentNo.trim() || !state.clientCompany.trim() || !state.issueDate) { setEditorStage("details"); setStatus(t.required); return; }
      if (!validDocumentNumber(state.documentNo.trim(), state.documentType, state.issueDate) && !state.id) { setEditorStage("details"); setStatus(th ? "กรอกตัวเลขท้ายเลขเอกสารให้ครบ" : "Enter the numeric document suffix."); return; }
      const secondaryDate = secondaryDocumentDate(state);
      if (state.documentType !== "RECEIPT" && secondaryDate && secondaryDate < state.issueDate) {
        setEditorStage("details");
        setStatus(th ? "วันที่กำหนดต้องไม่ก่อนวันที่ออกเอกสาร / Secondary date precedes issue date." : "Secondary date precedes issue date.");
        return;
      }
      if (state.documentStatus !== "DRAFT" && (summary.total <= 0 || !state.items.every(item => item.description.trim()))) {
        setEditorStage("items");
        setStatus(th ? "เอกสารที่ออกแล้วต้องมีรายการและยอดเงินมากกว่า 0 / Issued documents require descriptions and a positive total." : "Issued documents require descriptions and a positive total.");
        return;
      }
      if(state.documentType==="RECEIPT"&&state.documentStatus==="PAID"&&(!state.id||state.workflowVersion===1)){const error=receiptPaymentError(state);if(error){setEditorStage("details");setStatus(error);return;}}
      attempt = { requestId: newId(), original: state };
      saveAttempts.current.set(key, attempt);
    }
    saveInFlight.current = true;
    setSaving(true);
    setStatus(t.saving);
    try {
      const original = attempt.original;
      let next = attempt.submitted ?? {
        ...original,
        documentNo: original.documentNo.trim(),
        clientCompany: original.clientCompany.trim(),
        issuerEmail: original.issuerEmail.trim(),
        contactEmail: original.contactEmail.trim(),
      };
      if (!attempt.submitted && next.signatureDataUrl) {
        const { response, data } = await postApiJson<{error?:string;key?:string}>("/api/signatures", {dataUrl:next.signatureDataUrl});
        if (!response.ok) {
          const ambiguous = [408, 429, 502, 504].includes(response.status);
          if (!ambiguous) saveAttempts.current.delete(key);
          if (response.status === 401) {
            throw new Error(th ? "เซสชันหมดอายุ กรุณารีเฟรชหน้าหรือออกจากระบบแล้วเข้าสู่ระบบใหม่เพื่อบันทึกเอกสาร (ข้อมูลร่างยังอยู่)" : "Your session has expired. Please refresh or sign in again to save (your draft is preserved).");
          }
          throw new Error(data.error ?? (th ? "อัปโหลดลายเซ็นไม่สำเร็จ" : "Signature upload failed."));
        }
        if (!data.key) {
          saveAttempts.current.delete(key);
          throw new Error(th ? "อัปโหลดลายเซ็นไม่สำเร็จ" : "Signature upload could not be confirmed.");
        }
        next = { ...next, signatureKey: data.key, signatureDataUrl: "" };
      }
      // Retain the exact payload and request ID only for ambiguous network/timeout
      // outcomes so definite server errors surface directly without trapping retries.
      attempt.submitted = next;
      const {response,data} = await postApiJson<{ error?: string; id: string; documentNo: string; documentStatus: DocumentStatus; relatedQuotationNo: string; revision: number; payload?: Partial<State>; warnings?: string[] }>("/api/documents", { requestId: attempt.requestId, id: next.id, revision: next.revision ?? 1, documentNo: next.documentNo, documentType: next.documentType, documentStatus: next.documentStatus, clientCompany: next.clientCompany, issueDate: next.issueDate, currency: next.currency, payload: next });
      if (!response.ok) {
        const ambiguous = [408, 429, 502, 504].includes(response.status);
        if (!ambiguous) saveAttempts.current.delete(key);
        if (response.status === 401) {
          throw new Error(th ? "เซสชันหมดอายุ กรุณารีเฟรชหน้าหรือออกจากระบบแล้วเข้าสู่ระบบใหม่เพื่อบันทึกเอกสาร (ข้อมูลร่างยังอยู่)" : "Your session has expired. Please refresh or sign in again to save (your draft is preserved).");
        }
        throw new Error(data.error ?? t.saveError);
      }
      if (!data.id || !data.documentNo || !Number.isSafeInteger(data.revision)) {
        saveAttempts.current.delete(key);
        throw new Error(t.saveError);
      }
      const saved = normalizeState({ ...(data.payload ?? next), id: data.id, revision: data.revision, documentNo: data.documentNo, documentStatus: data.documentStatus, relatedQuotationNo: data.relatedQuotationNo, signatureKey: next.signatureKey, signatureDataUrl: "" });
      const fingerprint = stateFingerprint(original);
      const hasNewEdits = stateFingerprint(activeDocument.current) !== fingerprint;
      recordSavedSnapshot(data.id, stateFingerprint(saved));
      setState(current => {
        if (registry.current.activeKey !== key) return current;
        if (stateFingerprint(current) === fingerprint) return saved;
        const sameSignature = current.signatureDataUrl === original.signatureDataUrl && current.signatureKey === original.signatureKey;
        return { ...current, id: saved.id, revision: saved.revision, referenceSnapshots: saved.referenceSnapshots, calculationVersion: saved.calculationVersion, ...(sameSignature ? {signatureKey:saved.signatureKey,signatureDataUrl:""} : {}) };
      });
      saveAttempts.current.delete(key);
      if (!original.id) {
        const builderDraftId = draftDocIdFor(saved.documentType);
        delete firestoreFingerprintRef.current[builderDraftId];
        if (firestoreUid) {
          hydratedRemoteDraftsRef.current.add(`${firestoreUid}:${builderDraftId}`);
          if (firestoreExistsRef.current[builderDraftId]) {
            firestoreExistsRef.current[builderDraftId] = false;
            void deleteDraftFromFirestore(firestoreUid, builderDraftId).catch(() => {});
          }
        }
      }
      setLastSavedAt(currentEpochMs());
      setAutoSaveStatus("saved");
      setPaymentRefresh(value=>value+1);
      setStatus((hasNewEdits
        ? (th ? "ยืนยันการบันทึกครั้งก่อนแล้ว การแก้ไขล่าสุดยังอยู่ในร่าง กดบันทึกอีกครั้งเพื่อส่งการแก้ไขล่าสุด" : "Previous save confirmed. Your latest changes are still in the draft. Save again to submit them.")
        : t.saveSuccess) + (data.warnings?.length ? " · " + data.warnings.join(" ") : ""));
    } catch (error) {
      if (saveAttempts.current.get(key)?.submitted) {
        setStatus(th ? "ยังยืนยันผลบันทึกไม่ได้ ร่างยังอยู่ กดบันทึกอีกครั้งเพื่อตรวจผลรายการเดิมก่อนส่งการแก้ไขใหม่" : "We could not confirm the save. Your draft is intact. Save again to confirm the prior attempt before sending new edits.");
      } else if (saveAttempts.current.has(key)) {
        saveAttempts.current.delete(key);
        setStatus(th ? "ยังยืนยันการอัปโหลดลายเซ็นไม่ได้ ยังไม่ได้ส่งเอกสาร ร่างยังอยู่ กรุณาลองบันทึกอีกครั้ง" : "We could not confirm the signature upload. The document was not submitted. Your draft is intact; please save again.");
      } else {
        setStatus(error instanceof Error ? error.message : t.saveError);
      }
    } finally { saveInFlight.current = false; setSaving(false); }
  }
  async function openDocument(id: string) {
    if (!confirmDiscard()) return;
    rememberDraft(registry.current, state);
    ++revisionRequest.current;
    setRevisionRows([]);
    setCurrentVersion(null);
    const requestId = nextDocumentGeneration();
    setImportingInvoice(false);
    setLoading(true);
    try {
      const {response,data}=await readApiJson<{ error?: string; document?: { id: string; payload: Partial<State>; cancelled?: boolean; revision?: number } } >("/api/documents/" + encodeURIComponent(id));

      if (!response.ok || !data.document?.payload || !data.document.id) throw new Error(data.error || "Document unavailable");
      if (requestId !== documentRequest.current) return;
      const document = normalizeState({ ...data.document.payload, id: data.document.id, cancelled: Boolean(data.document.cancelled), revision: data.document.revision ?? data.document.payload.revision ?? 1, signatureDataUrl: "" });
      const pending = Object.values(registry.current.entries).find(entry => entry.state.id === id && isDirty(entry.state))?.state;
      recordSavedSnapshot(document.id!, stateFingerprint(document));
      const selected = pending ? { ...pending, cancelled: document.cancelled } : document;
      replaceDocument(selected);
      setCurrentVersion(selected);
      if (document.documentType === "QUOTATION" && !pricingDirty) {
        const imported = pricingValuesFromQuotation(selected);
        setPricingValues(imported.values);
        updatePricingBaseline(stableFingerprint(imported.values));
        setUnmappedPricingItems(imported.unmappedItems);
        setLoadedQuotationId(document.id ?? "");
      }
      setView("builder"); setStatus("");
    }
    catch { if (requestId === documentRequest.current) setStatus(t.loadError); }
    finally { if (requestId === documentRequest.current) setLoading(false); }
  }
  async function duplicateDocument(id: string) {
    if (duplicateDisabled || duplicateInFlight.current) return;
    duplicateInFlight.current = true;
    setDuplicating(true);
    const generation = documentRequest.current;
    const stillHere = () => generation === documentRequest.current && activeView.current === view;
    try {
      const { response, data } = await readApiJson<{ document?: { payload: Partial<State>; cancelled?: boolean }; error?: string }>("/api/documents/" + encodeURIComponent(id));
      if (!stillHere()) return;
      if (!response.ok || !data.document?.payload || data.document.cancelled) throw Error(data.error || t.loadError);
      const source = normalizeState(data.document.payload);
      if (source.items.some(item => Math.round(item.unitPrice * 100) / 100 !== item.unitPrice || item.discountPrecision !== 6 && Math.round(item.discount * 100) / 100 !== item.discount)) throw Error(state.lang === "th" ? "ต้นฉบับมีความละเอียดราคาเดิม กรุณาตรวจสอบก่อนสร้างเอกสารใหม่" : "Legacy precision requires manual review before making a new document.");
      const next = duplicateDocumentDraft(source, newDocument(state.lang), newId);
      replaceDocument(next, activeDocument.current);
      setPreviewMode("split");
      setView("builder");
      setStatus(state.lang === "th" ? "สร้างสำเนาเป็นร่างใหม่แล้ว กรุณากรอกเลขที่ ตรวจวันที่และยอดเงิน แล้วเลือกเอกสารอ้างอิงใหม่ถ้ามี ลายเซ็นเดิมไม่ถูกคัดลอก" : "Copied as a new draft. Enter a new number, review dates and amounts, and reselect any references. The original signature was not copied.");
    } catch (error) {
      if (stillHere()) setStatus(error instanceof Error ? error.message : t.loadError);
    } finally {
      duplicateInFlight.current = false;
      setDuplicating(false);
    }
  }
  async function confirmCancelDocument() {
    const row = cancelTarget;
    if (!row || deletingId || cancelling.current) return;
    cancelling.current = true;
    setCancelError("");
    setDeletingId(row.id);
    try {
      const response = await fetchWithAuth("/api/documents/" + encodeURIComponent(row.id), { method: "DELETE" });
      const data = await parseApiBody<{ error?: string }>(response);
      if (!response.ok) throw new Error(data.error);
      setRows((current) => current.filter((item) => item.id !== row.id));
      for (const type of ["QUOTATION", "INVOICE", "RECEIPT"] as const) {
        if (typeDrafts.current[type]?.id === row.id) delete typeDrafts.current[type];
      }
      for (const [key, entry] of Object.entries(registry.current.entries)) if (entry.state.id === row.id) delete registry.current.entries[key];
      ++revisionRequest.current;
      setRevisionRows([]);
      setCurrentVersion(null);
      setDraftRevision((current) => current + 1);
      setState((current) => current.id === row.id ? current.documentType === "QUOTATION" ? newDocument(current.lang) : { ...newDocument(current.lang), documentType: current.documentType, documentStatus: "DRAFT",workflowVersion:1,...paymentDocumentDates(current.documentType,dateInBangkok()),withholdingTaxRate:current.documentType==="RECEIPT"?0:3,showDiscount:false, items: [paymentItem(current.documentType, current.lang)], paymentTerms: "" } : current);
      setCancelTarget(null);
      const cancelledType: DocumentType = row.documentType === "INVOICE" || row.documentType === "RECEIPT" ? row.documentType : "QUOTATION";
      const cancelledDraftId = draftDocIdFor(cancelledType, row.id);
      delete firestoreFingerprintRef.current[cancelledDraftId];
      if (firestoreUid && firestoreExistsRef.current[cancelledDraftId]) {
        firestoreExistsRef.current[cancelledDraftId] = false;
        void deleteDraftFromFirestore(firestoreUid, cancelledDraftId).catch(() => {});
      }
      setStatus(t.deleteSuccess);
      setPaymentRefresh(value=>value+1);
    } catch (error) {
      setCancelError(error instanceof Error && error.message ? error.message : t.deleteError);
    } finally {
      cancelling.current = false;
      setDeletingId("");
    }
  }
  async function restoreDocument(row: SavedRow) {
    if (deletingId) return;
    setDeletingId(row.id);
    try {
      const response = await fetchWithAuth("/api/documents/" + encodeURIComponent(row.id), { method: "PATCH" });
      const data = await parseApiBody<{ error?: string }>(response); if (!response.ok) throw new Error(data.error);
      setRows((current) => current.filter((item) => item.id !== row.id)); setStatus(t.restoreSuccess);
      setPaymentRefresh(value=>value+1);
    } catch (error) { setStatus(error instanceof Error ? error.message : t.loadError); }
    finally { setDeletingId(""); }
  }
  async function changeType(type: DocumentType) {
    if (type === state.documentType || saving || loading) return;
    nextDocumentGeneration();
    ++revisionRequest.current;
    setRevisionRows([]);
    setCurrentVersion(null);
    rememberDraft(registry.current, state);
    typeDrafts.current[state.documentType] = state;
    let savedDraft = findFamilyDraft(registry.current, type, state);
    // Never substitute another referenced document. A single unlinked unsaved
    // payment draft may be resumed only with an explicit user confirmation.
    if (!savedDraft && type !== "QUOTATION" && !(type === "INVOICE" && state.documentType === "RECEIPT" && state.relatedInvoiceNo)) {
      const unlinked = Object.entries(registry.current.entries).filter(([, entry]) => entry.state.documentType === type && !entry.state.id && !entry.state.relatedQuotationId && !entry.state.relatedInvoiceNo && isDirty(entry.state));
      if (unlinked.length === 1 && window.confirm(state.lang === "th" ? "พบฉบับร่างที่ยังไม่บันทึกและไม่อ้างอิงเอกสาร ต้องการกลับไปทำฉบับร่างนั้นต่อหรือไม่?" : "An unsaved, unlinked draft is available. Resume that draft?")) savedDraft = { key: unlinked[0][0], state: unlinked[0][1].state };
    }
    if (savedDraft) {
      registry.current.activeKey = savedDraft.key;
      typeDrafts.current[type] = savedDraft.state;
      setState(savedDraft.state);
      setCurrentVersion(savedDraft.state.id ? savedDraft.state : null);
      setStatus("");
      return;
    }
    if (type === "INVOICE" && state.documentType === "RECEIPT" && state.relatedInvoiceNo) {
      const no = state.relatedInvoiceNo.trim();
      const requestId = nextDocumentGeneration();
      setLoading(true);
      try {
        const {response,data:list}=await readApiJson<{documents:SavedRow[];error?:string} >(`/api/documents?type=INVOICE&q=${encodeURIComponent(no)}`);

        const source = list.documents?.find(record=>record.documentType==="INVOICE" && record.documentNo===no);
        if (!response.ok || !source) throw new Error(list.error || "Referenced invoice is unavailable. No draft has been replaced.");
        const {response:detail,data}=await readApiJson<{document?:{id:string;payload:Partial<State>;revision:number;cancelled?:boolean};error?:string} >(`/api/documents/${encodeURIComponent(source.id)}`);

        if (requestId!==documentRequest.current) return;
        if (!detail.ok || !data.document || data.document.payload.documentType!=="INVOICE" || data.document.payload.documentNo!==no) throw new Error(data.error || t.loadError);
        const invoice = normalizeState({...data.document.payload,id:data.document.id,revision:data.document.revision,cancelled:Boolean(data.document.cancelled),signatureDataUrl:""});
        recordSavedSnapshot(invoice.id!, stateFingerprint(invoice));
        activateDraft(registry.current,invoice);
        typeDrafts.current.INVOICE=invoice;
        setState(invoice);setCurrentVersion(invoice);setStatus("");
      } catch(error) {if(requestId===documentRequest.current)setStatus(error instanceof Error?error.message:t.loadError);}
      finally {if(requestId===documentRequest.current)setLoading(false);}
      return;
    }
    if (type === "QUOTATION") {
      if (state.relatedQuotationId) {
        const requestId = nextDocumentGeneration();
        setLoading(true);
        try {
          const {response,data}=await readApiJson<{ document?: { id: string; payload: Partial<State>; cancelled?: boolean; revision?: number }; error?: string } >("/api/documents/" + encodeURIComponent(state.relatedQuotationId));

          if (!response.ok || !data.document?.id || data.document.payload.documentType !== "QUOTATION") throw new Error(data.error || t.loadError);
          if (requestId !== documentRequest.current) return;
          const quotation = normalizeState({ ...data.document.payload, id: data.document.id, cancelled: Boolean(data.document.cancelled), revision: data.document.revision ?? data.document.payload.revision ?? 1, signatureDataUrl: "" });
          recordSavedSnapshot(quotation.id!, stateFingerprint(quotation));
          activateDraft(registry.current, quotation);
          typeDrafts.current.QUOTATION = quotation;
          setState(quotation);
          setCurrentVersion(quotation);
          if (!pricingDirty) {
            const imported = pricingValuesFromQuotation(quotation);
            setPricingValues(imported.values);
            updatePricingBaseline(stableFingerprint(imported.values));
            setUnmappedPricingItems(imported.unmappedItems);
            setLoadedQuotationId(quotation.id ?? "");
          }
          setStatus("");
        } catch (error) {
          if (requestId === documentRequest.current) setStatus(error instanceof Error ? error.message : t.loadError);
        } finally {
          if (requestId === documentRequest.current) setLoading(false);
        }
        return;
      }
      const next = newDocument(state.lang);
      activateDraft(registry.current, next, registry.current.entries[registry.current.activeKey]?.family);
      typeDrafts.current.QUOTATION = next;
      setState(next);
      setStatus("");
      return;
    }
    if(!settingsReady||!profileReady){setStatus("Wait for settings to load or retry in Settings.");return;}
    let invoiceItems: Item[] | undefined;
    let splitLongScope = false;
    if (type === "INVOICE" && state.documentType === "QUOTATION") {
      try { invoiceItems = invoiceItemsFromQuotation(state, "GROUPED", state.lang, newId); }
      catch { invoiceItems = invoiceItemsFromQuotation(state, "SEPARATE", state.lang, newId); splitLongScope = true; }
    }
    const defaults = paymentCopy[state.lang];
    const relatedQuotationId = state.documentType === "QUOTATION" ? state.id ?? "" : state.relatedQuotationId;
    const relatedQuotationNo = state.documentType === "QUOTATION" ? state.id ? state.documentNo : "" : state.relatedQuotationNo;
    const payment = true;
    // Initialize a new type once. Keep source descriptions while requiring the
    // actual installment/payment amount; returning to any type restores its
    // exact ID, number, amounts, dates, signature and unsaved edits.
    const next: State = { ...state, companySnapshot:{...companySettings},calculationVersion:3,optimaSignatoryName:companySettings.signatoryName,optimaSignatoryPosition:companySettings.signatoryPosition,signatureKey:state.signatureKey||state.signatureDataUrl?state.signatureKey:(companySettings.signatureKey??""),id: undefined, revision: undefined, referenceSnapshots: undefined, cancelled: false, historyVersion: false, withholdingTaxRate: type === "RECEIPT" ? state.documentType === "INVOICE" ? state.withholdingTaxRate : 0 : 3, documentType: type, discountPresentation:undefined, pricingContext: undefined, documentNo: "", relatedQuotationId, relatedQuotationNo,
      relatedInvoiceNo: type === "RECEIPT" ? (state.documentType === "INVOICE" && state.id ? state.documentNo : state.relatedInvoiceNo) : "",
      documentStatus: "DRAFT",workflowVersion:1,showProgramTitle:Boolean(state.programTitle.trim()),
      ...paymentDocumentDates(type as "INVOICE"|"RECEIPT",dateInBangkok()),
      paymentTerms: payment ? "" : (state.paymentTerms || defaults.pending),richText:{...state.richText,paymentTerms:undefined},
      ...(payment ? { items: invoiceItems ?? state.items.map((item): Item => ({ ...item, amountDisplay:undefined,discountPrecision:undefined,netUnitPrice:undefined, id: newId(), mode: item.mode === "TEXT"||isComplimentary(item) ? "TEXT" : "AMOUNT", amount: 0, qty: 0, unitPrice: 0, discount: 0 })), documentDiscount: 0, showDiscount: false, hiddenDiscountAmount: "NET" as const } : {}),
    };
    activateDraft(registry.current, next, registry.current.entries[registry.current.activeKey]?.family);
    typeDrafts.current[type] = next;
    setState(next);
    setStatus(splitLongScope ? (state.lang === "th" ? "รายละเอียดมีความยาวมาก จึงคงแยกรายการไว้ครบถ้วน กรอกยอดเรียกเก็บเอง" : "Long scope preserved as separate items. Enter the billing amounts yourself.") : payment ? (state.lang === "th" ? "ฉบับร่างใหม่: กรอกยอดของงวด ข้อมูลในแท็บเดิมยังเก็บไว้" : "New draft: enter this installment amount. Your other tab is preserved.") : "");
  }
  async function importInvoiceScope() {
    if (state.documentType !== "INVOICE" || !state.relatedQuotationId || saving || loading || state.cancelled || state.historyVersion || state.id && state.documentStatus !== "DRAFT") return;
    if (!window.confirm(state.lang === "th" ? "นำรายละเอียดจาก Quotation มาแทนรายการ Invoice ปัจจุบันหรือไม่? ระบบจะล้างยอด จำนวนที่แสดง ส่วนลดของรายการและส่วนลดท้ายเอกสาร ให้กรอกใหม่ ระบบจะนำข้อมูลลูกค้า สกุลเงิน และผู้ออกเอกสารจาก Quotation มาด้วย โดยไม่แก้ Quotation ต้นฉบับ" : "Replace the current Invoice items with quotation details? Item amounts, quantity display, item discounts and document discount will be cleared for fresh entry. Customer, currency and issuer fields will also be copied from the quotation. The original quotation is preserved.")) return;
    const requestId = nextDocumentGeneration();
    const sourceId = state.relatedQuotationId;
    setImportingInvoice(true); setLoading(true);
    try {
      const {response,data}=await readApiJson<{ document?: { id: string; payload: Partial<State>; cancelled?: boolean }; error?: string } >("/api/documents/" + encodeURIComponent(sourceId));

      if (requestId !== documentRequest.current) return;
      if (!response.ok || !data.document || data.document.id !== sourceId || data.document.payload.documentType !== "QUOTATION" || data.document.cancelled) throw new Error(data.error || (state.lang === "th" ? "Quotation ต้นฉบับไม่พร้อมใช้งาน" : "Source quotation is unavailable."));
      const source = normalizeState(data.document.payload);
      const items = invoiceItemsFromQuotation(source, invoiceScopeLayout, state.lang, newId);
      setState(current => current.documentType === "INVOICE" && current.relatedQuotationId === sourceId ? { ...current, ...quotationContacts(source), currency:source.currency, ...Object.fromEntries(Object.entries(defaultIssuerFields(issuerProfile,user.email)).filter(([k])=>k.startsWith("issuer")&&!source[k as keyof State])), items, programTitle: source.programTitle,showProgramTitle:current.showProgramTitle??Boolean(source.programTitle.trim()),richText:{...current.richText,programTitle:source.richText?.programTitle}, documentDiscount: 0 } : current);
      setStatus(state.lang === "th" ? "นำเข้ารายละเอียด ลูกค้า และผู้ออกเอกสารแล้ว กรอกยอดของงวดได้เอง" : "Scope, customer and issuer imported. Enter this installment's amount.");
    } catch (error) { if (requestId === documentRequest.current) setStatus(error instanceof Error ? error.message : t.loadError); }
    finally { if (requestId === documentRequest.current) { setImportingInvoice(false); setLoading(false); } }
  }
  function signature(event: ChangeEvent<HTMLInputElement>) {
    const file=event.target.files?.[0];event.target.value='';if(!file)return;
    const sequence=++signatureRequest.current,generation=documentRequest.current;
    setSignatureRead({generation,busy:false});
    if(!['image/png','image/jpeg','image/jpg','image/webp'].includes(file.type)||file.size>1_572_864){setStatus(state.lang==='th'?'รองรับ PNG, JPG, WebP ขนาดไม่เกิน 1.5 MB':'Use PNG, JPG or WebP up to 1.5 MB.');return;}
    setSignatureRead({generation,busy:true});
    const current=()=>sequence===signatureRequest.current&&generation===documentRequest.current;
    const failed=()=>{if(current()){setSignatureRead({generation,busy:false});setStatus(state.lang==='th'?'อ่านไฟล์ลายเซ็นไม่สำเร็จ กรุณาเลือกไฟล์ใหม่':'Unable to read the signature. Select the file again.');}};
    const reader=new FileReader();reader.onerror=failed;reader.onabort=failed;
    reader.onload=()=>{if(!current())return;if(typeof reader.result!=='string'){failed();return;}const normalizedUrl=String(reader.result).replace(/^data:image\/jpg;base64,/,'data:image/jpeg;base64,');setSignatureRead({generation,busy:false});setState(value=>({...value,signatureDataUrl:normalizedUrl,signatureKey:''}));};
    try{reader.readAsDataURL(file);}catch{failed();}
  }
  function removeSignature(){++signatureRequest.current;setSignatureRead({generation:documentRequest.current,busy:false});patch({signatureDataUrl:'',signatureKey:''});}
  function createFromPricing(draft: PricingQuotationDraft) {
    if(!settingsReady||!profileReady){setStatus('Wait for settings to load or retry in Settings.');return;}
    if ((pricingValues.calculationVersion??2) < 3) {
      const legacy = calculatePricing({ ...draft, calculationVersion: pricingValues.calculationVersion??2 });
      const current = calculatePricing({ ...draft, calculationVersion: 3 });
      if (draft.items.some(item => Math.round((item.unitPrice + Number.EPSILON) * 100) / 100 !== item.unitPrice || Math.round((item.discount + Number.EPSILON) * 100) / 100 !== item.discount) || legacy.beforeVat !== current.beforeVat || legacy.vat !== current.vat || legacy.total !== current.total) {
        setStatus(state.lang === "th" ? "ข้อมูลนี้ใช้สูตรหรือความละเอียดเดิม การสร้างฉบับใหม่จะเปลี่ยนยอด กรุณาแก้เอกสารเดิมโดยตรง ระบบยังไม่แปลงข้อมูล" : "These legacy inputs would change totals or precision in a new document. Edit the original quotation directly; no conversion has been made."); return;
      }
    }
    const previousQuotation = findFamilyDraft(registry.current, "QUOTATION", state)?.state;
    if (previousQuotation && !confirmDiscard(previousQuotation)) return;
    if (unmappedPricingItems > 0) { setStatus(state.lang === "th" ? "Quotation มีรายการที่ Pricing ไม่รองรับ กรุณาแก้ในเอกสารโดยตรง" : "Quotation contains unmatched items. Edit the document directly to preserve all items."); return; }
    const next = newDocument(state.lang);
    setLoadedQuotationId("");
    nextDocumentGeneration();
    setLoading(false);
    setImportingInvoice(false);
    const quotation: State = {
      ...next,
      pricingContext: { ...pricingValues },
      clientCompany: draft.clientCompany,
      currency: draft.currency,
      vatRate: draft.vatRate,
      priceMode: draft.priceMode,
      documentDiscount: draft.documentDiscount,
      showDiscount: true,
      items: draft.items.map((item) => ({ ...item, id: newId() })),
    };
    replaceDocument(quotation);
    updatePricingBaseline(stableFingerprint(pricingValues));
    setView("builder");
    setStatus(state.lang === "th" ? "นำข้อมูลราคามาสร้าง Quotation แล้ว กรุณากรอกข้อมูลลูกค้าและเลขที่เอกสาร" : "Pricing transferred to a new quotation. Complete the client details and document number.");
  }
  function goToPricing() {
    const quotation = state.documentType === "QUOTATION" ? state : findFamilyDraft(registry.current, "QUOTATION", state)?.state;
    if (quotation && (quotation.id || quotation.pricingContext)) {
      const imported = pricingValuesFromQuotation(quotation);
      if (pricingDirty && stableFingerprint(imported.values) !== stableFingerprint(pricingValues) && !window.confirm(state.lang === "th" ? "Pricing มีข้อมูลที่แก้ไขค้างอยู่ ต้องการแทนด้วยข้อมูลจาก Quotation นี้หรือไม่?" : "Pricing has pending edits. Replace them with this quotation's inputs?")) { setView("pricing"); return; }
      setPricingValues(imported.values);
      updatePricingBaseline(stableFingerprint(imported.values));
      setLoadedQuotationId(quotation.id ?? "");
      setUnmappedPricingItems(imported.unmappedItems);
    }
    setView("pricing");
  }
  function startNewDocument() {
    if(!settingsReady||!profileReady){setStatus(state.lang==='th'?'กรุณารอโหลดการตั้งค่าหรือลองใหม่ในเมนูตั้งค่า':'Wait for settings to load or retry in Settings.');return;}
    if (saving || !confirmDiscard()) return;
    if (state.documentType === "QUOTATION" && pricingDirty && !window.confirm(state.lang === "th" ? "Pricing มีงานค้างที่ยังไม่บันทึก ต้องการล้างเพื่อเริ่ม Quotation ใหม่หรือไม่?" : "Pricing has unsaved work. Clear it to start a new quotation?")) return;
    nextDocumentGeneration();
    ++revisionRequest.current;
    setRevisionRows([]);
    setCurrentVersion(null);
    setLoading(false);
    setImportingInvoice(false);
    const base = newDocument(state.lang);
    const next: State = state.documentType === "QUOTATION" ? base : { ...base, documentType: state.documentType, documentStatus: "DRAFT",workflowVersion:1, withholdingTaxRate: state.documentType === "RECEIPT" ? 0 : 3, ...paymentDocumentDates(state.documentType,base.issueDate), items: [paymentItem(state.documentType, state.lang)], showDiscount: false, paymentTerms: "" };
    const family = registry.current.entries[registry.current.activeKey]?.family;
    saveAttempts.current.delete(registry.current.activeKey);
    delete registry.current.entries[registry.current.activeKey];
    activateDraft(registry.current, next, state.documentType === "QUOTATION" ? undefined : family);
    typeDrafts.current[state.documentType] = next;
    setState(next);setEditorStage("details");setExpandedItem(next.items[0]?.id??"");
    const freshDraftId = draftDocIdFor(state.documentType);
    delete firestoreFingerprintRef.current[freshDraftId];
    if (firestoreUid) {
      hydratedRemoteDraftsRef.current.add(`${firestoreUid}:${freshDraftId}`);
      if (firestoreExistsRef.current[freshDraftId]) {
        firestoreExistsRef.current[freshDraftId] = false;
        void deleteDraftFromFirestore(firestoreUid, freshDraftId).catch(() => {});
      }
    }
    if (state.documentType === "QUOTATION") {
      const blank = blankPricingValues();
      setPricingValues(blank);
      updatePricingBaseline(stableFingerprint(blank));
      setUnmappedPricingItems(0);
      setLoadedQuotationId("");
    }
    setStatus("");
    setView("builder");
  }
  async function loadRevisionHistory() {
    if (!state.id) return;
    const id = state.id;
    const request = ++revisionRequest.current;
    const documentGeneration = documentRequest.current;
    try {
      const {response,data}=await readApiJson<{ revisions: typeof revisionRows; error?: string } >(`/api/documents/${encodeURIComponent(id)}/revisions`);

      if (request !== revisionRequest.current || documentGeneration !== documentRequest.current || activeDocument.current.id !== id) return;
      if (!response.ok || !Array.isArray(data.revisions)) throw new Error(data.error || t.loadError);
      setCurrentVersion(activeDocument.current.historyVersion ? currentVersion : activeDocument.current);
      setRevisionRows(data.revisions);
    } catch (error) {
      if (request === revisionRequest.current && documentGeneration === documentRequest.current && activeDocument.current.id === id) setStatus(error instanceof Error ? error.message : t.loadError);
    }
  }
  function selectRevision(value: string) {
    if (!state.id || currentVersion?.id !== state.id || !confirmDiscard()) return;
    if (value === "current") { setState(currentVersion); return; }
    const row = revisionRows.find(entry => String(entry.revision) === value);
    if (!row || row.payload.id && row.payload.id !== state.id) return;
    rememberDraft(registry.current, state);
    if (!state.historyVersion) setCurrentVersion(state);
    setState(normalizeState({ ...row.payload, id: currentVersion.id, revision: row.revision, documentStatus: row.status as DocumentStatus, historyVersion: true }));
  }
  function signOut(event: React.MouseEvent<HTMLAnchorElement>) {
    const inIframe = typeof window !== "undefined" && window.self !== window.top;
    if (
      !inIframe &&
      (saving ||
        (hasPendingDrafts() &&
          !window.confirm(
            state.lang === "th"
              ? "มีฉบับร่างที่ยังไม่บันทึก ต้องการออกจากระบบหรือไม่? ระบบจะเก็บสำเนากู้คืนของบัญชีนี้ไว้"
              : "There are unsaved drafts. Sign out? Account recovery copies will be preserved.",
          )))
    ) {
      event.preventDefault();
      return;
    }
    event.preventDefault();
    if (signingOutRef.current) return;
    signingOutRef.current = true;
    leaving.current = true;
    try {window.sessionStorage.removeItem(storageKey + ":pricing");} catch { /* Do not delete any document storage. */ }
    void Promise.allSettled([
      fetch("/api/auth/logout", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
      }).catch(() => {}),
      Promise.race([
        firebaseSignOut(getFirebaseAuthClient()).catch(() => {}),
        new Promise((resolve) => window.setTimeout(resolve, 1500)),
      ]),
    ]).finally(() => {
      window.location.replace(signOutPath);
    });
  }
  async function downloadCsvExport(event: React.MouseEvent<HTMLAnchorElement>) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    try {
      const response = await fetchWithAuth("/api/export?format=csv", { cache: "no-store" });
      if (!response.ok) {
        const data = await parseApiBody<{ error?: string }>(response);
        throw new Error(data.error || (state.lang === "th" ? "ส่งออกไฟล์ CSV ไม่สำเร็จ" : "Unable to export CSV"));
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `optima-documents-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : (state.lang === "th" ? "ส่งออกไฟล์ CSV ไม่สำเร็จ" : "Unable to export CSV"));
    }
  }
  const sigSrc = useAuthenticatedSignatureSrc(state.signatureKey, state.signatureDataUrl);
  return <div className={`app-shell lang-${state.lang}`}>
    <header className="workspace-ribbon" ref={menuRef}>
      <div className="app-ribbon-brand"><img src="/assets/quotation-studio/horizontal-white.webp" alt="OPTIMA Quotation Studio" width={1788} height={928}/></div>
      <nav data-count={6} id="workspace-navigation" aria-label={state.lang === "th" ? "เมนูหลัก" : "Main navigation"}>
        <button disabled={saving} aria-current={view === "pricing" ? "page" : undefined} className={view === "pricing" ? "active" : ""} onClick={goToPricing} title="Pricing Calculator"><Calculator/><span>Pricing</span></button>
        <button disabled={saving} aria-label={t.builder} aria-current={view === "builder" ? "page" : undefined} className={view === "builder" ? "active" : ""} onClick={() => setView("builder")} title={t.builder}><FileText/><span className="nav-label-full">{t.builder}</span><span className="nav-label-compact" aria-hidden="true">{state.lang === "th" ? "สร้าง" : "Create"}</span></button>
        <button disabled={saving} aria-label={t.documents} aria-current={view === "documents" ? "page" : undefined} className={view === "documents" ? "active" : ""} onClick={() => { if(view==="documents")loadDocuments(query);else setView("documents"); }} title={t.documents}><Search/><span className="nav-label-full">{t.documents}</span><span className="nav-label-compact" aria-hidden="true">{state.lang === "th" ? "เอกสาร" : "Docs"}</span></button>
        <button disabled={saving} aria-label={t.logs} aria-current={view === "logs" ? "page" : undefined} className={view === "logs" ? "active" : ""} onClick={() => { setView("logs"); loadLogs(); }} title={t.logs}><History/><span className="nav-label-full">{t.logs}</span><span className="nav-label-compact" aria-hidden="true">{state.lang === "th" ? "ประวัติ" : "Activity"}</span></button>
        <button disabled={saving} aria-current={view==='withholding'?'page':undefined} className={view==='withholding'?'active':''} onClick={()=>{setWithholdingVisited(true);setView('withholding');}}><FileText/><span>50 ทวิ</span></button>
        <button disabled={saving} aria-current={view === "settings" ? "page" : undefined} className={view === "settings" ? "active" : ""} onClick={() => {setSettingsVisited(true);setView("settings");}} title={state.lang === "th" ? "ตั้งค่า" : "Settings"}><Settings/><span>{state.lang === "th" ? "ตั้งค่า" : "Settings"}</span></button>
      </nav>
      <WorkspaceDateTime lang={state.lang}/>
      <div className="app-ribbon-account"><span><strong>{user.displayName}</strong><small>{user.email} · {effectiveSuperAdmin ? "Super Admin" : role}</small></span><a href={signOutPath} onClick={signOut} target="_top" title={t.signOut} aria-label={t.signOut}><LogOut/><span>{t.signOut}</span></a></div>
    </header>
    <main className="workspace-main">
      <header className="topbar" ref={toolbarRef}>
        <div className="topbar-heading">
          <h1>{view === "pricing" ? "Pricing Calculator" : view === "builder" ? typeLabel(state.documentType, t) : view === "documents" ? t.documents : view === "withholding" ? (state.lang === "th" ? "ภาษีหัก ณ ที่จ่าย / 50 ทวิ" : "Withholding tax / 50 Tawi") : view === "settings" ? (state.lang === "th" ? "ตั้งค่า" : "Settings") : t.logs}</h1>
          <p>{view === "pricing" ? (state.lang === "th" ? "คำนวณราคา ตรวจสอบ Margin และเตรียมข้อมูลสำหรับ Quotation" : "Calculate pricing, check margin and prepare quotation data") : view === "builder" ? state.documentNo || (state.lang === "th" ? "ยังไม่ได้ระบุเลขที่เอกสาร" : "Document number not entered") : user.email}</p>
          {view === "builder" && (
            <div className="topbar-meta-strip">
              <small className={`draft-state ${dirty ? "pending" : ""}`} role="status">
                {loading
                  ? state.lang === "th" ? "กำลังโหลด…" : "Loading…"
                  : state.historyVersion
                    ? state.lang === "th" ? "ฉบับย้อนหลัง · อ่านอย่างเดียว" : "Historical · read only"
                    : dirty
                      ? state.lang === "th" ? "มีการเปลี่ยนแปลงที่ยังไม่บันทึก" : "Unsaved changes"
                      : state.id
                        ? state.lang === "th" ? "บันทึกแล้ว" : "Saved"
                        : state.lang === "th" ? "ฉบับร่างใหม่" : "New draft"}
              </small>
              {!state.historyVersion && !state.cancelled && (
                <small
                  className={`autosave-indicator ${autoSaveStatus}${autoSaveFeedback === "completed" ? " just-saved" : ""}`}
                  role="status"
                  aria-live="polite"
                  title={
                    autoSaveStatus === "error"
                      ? autoSaveErrorReason ||
                        (state.lang === "th"
                          ? "บันทึกอัตโนมัติคลาวด์ขัดข้องชั่วคราว — ฉบับร่างยังถูกสำรองไว้ในเบราว์เซอร์"
                          : "Cloud auto-save temporarily paused — your draft is still backed up locally in this browser.")
                      : autoSaveMode === "firestore"
                        ? state.lang === "th"
                          ? "บันทึกอัตโนมัติไปยัง Firestore (เวลาประเทศไทย)"
                          : "Auto-saved to Firestore (Asia/Bangkok)"
                        : state.lang === "th"
                          ? "บันทึกฉบับร่างอัตโนมัติ (เวลาประเทศไทย)"
                          : "Auto-saved draft (Asia/Bangkok)"
                  }
                >
                  <span className="autosave-icon-wrap" aria-hidden="true">
                    {autoSaveFeedback === "completed" ? <Check className="autosave-check-icon" /> : <Cloud className="autosave-cloud-icon" />}
                  </span>
                  <span>
                    {autoSaveStatus === "saving"
                      ? state.lang === "th" ? "กำลังบันทึกอัตโนมัติ…" : "Auto-saving…"
                      : autoSaveStatus === "error"
                        ? state.lang === "th" ? "บันทึกอัตโนมัติขัดข้อง" : "Auto-save paused"
                        : autoSaveFeedback === "completed" && lastSavedAt !== null
                          ? state.lang === "th"
                            ? `บันทึกอัตโนมัติแล้ว ${formatAutoSaveTimeBangkok(lastSavedAt, state.lang)}`
                            : `Auto-saved ${formatAutoSaveTimeBangkok(lastSavedAt, state.lang)}`
                          : lastSavedAt !== null
                            ? state.lang === "th"
                              ? `บันทึกล่าสุด ${formatAutoSaveTimeBangkok(lastSavedAt, state.lang)}`
                              : `Last saved ${formatAutoSaveTimeBangkok(lastSavedAt, state.lang)}`
                            : state.lang === "th"
                              ? "พร้อมบันทึกอัตโนมัติ"
                              : "Auto-save ready"}
                  </span>
                  {autoSaveStatus === "error" && (
                    <button
                      type="button"
                      className="autosave-retry-btn"
                      onClick={retryAutoSave}
                      title={
                        autoSaveErrorReason ||
                        (state.lang === "th"
                          ? "ลองบันทึกอัตโนมัติอีกครั้ง"
                          : "Retry cloud auto-save")
                      }
                      aria-label={
                        state.lang === "th"
                          ? "ลองบันทึกอัตโนมัติอีกครั้ง"
                          : "Retry auto-save"
                      }
                    >
                      <RotateCcw aria-hidden="true" />
                      <span>{state.lang === "th" ? "ลองใหม่" : "Retry"}</span>
                    </button>
                  )}
                </small>
              )}
            </div>
          )}
        </div>
        <div className={`actions ${view === "builder" ? "" : view === "pricing" ? "pricing-actions" : "language-only"}`}>
          <div className="desktop-topbar-lang lang"><button className={state.lang === "th" ? "active" : ""} disabled={saving} onClick={() => patch({ lang: "th" })}>TH</button><button className={state.lang === "en" ? "active" : ""} disabled={saving} onClick={() => patch({ lang: "en" })}>EN</button></div>
          {view === "pricing" && <div className="pricing-topbar-buttons"><button type="button" className="button primary" onClick={() => createFromPricing(pricingDraftFromValues(pricingValues, state.lang))} aria-label={state.lang === "th" ? "สร้าง Quotation" : "Create Quotation"}><ArrowRight/><span className="desktop-label">{state.lang === "th" ? "สร้าง Quotation" : "Create Quotation"}</span><span className="mobile-label">{state.lang === "th" ? "สร้างเอกสาร" : "Create"}</span></button></div>}
          {view === "builder" && <><button className="button ghost" aria-label={t.newDoc} disabled={saving} onClick={startNewDocument}><span className="desktop-label">{t.newDoc}</span><span className="mobile-label">{state.lang === "th" ? "ใหม่" : "New"}</span></button>{state.id && !state.cancelled && !state.historyVersion && <button type="button" className="button duplicate-action" aria-label={duplicateLabel} title={state.lang === "th" ? "ทำสำเนาจากฉบับที่บันทึกไว้" : "Duplicate the saved version"} disabled={duplicateDisabled} onClick={() => void duplicateDocument(state.id!)}><Copy aria-hidden="true"/><span>{duplicateShortLabel}</span></button>}<button className="button" aria-label={t.print} disabled={saving || loading || readingSignature} onClick={() => setPrintOptionsOpen(true)}><Printer/><span className="desktop-label">{t.print}</span><span className="mobile-label">PDF</span></button><button className="button primary" aria-label={saving ? t.saving : t.save} disabled={saving || loading || duplicating || readingSignature || state.cancelled || state.historyVersion} onClick={saveDocument}><Save/><span className="desktop-label">{saving ? t.saving : t.save}</span><span className="mobile-label">{saving ? "…" : state.lang === "th" ? "บันทึก" : "Save"}</span></button></>}
        </div>
        {view === "builder" && <div className="builder-view-controls"><EditorNavigation lang={state.lang} stage={editorStage} onChange={next=>{setEditorStage(next);if(previewMode==='preview')setPreviewMode('split');const editor=editorRef.current;if(editor){if(editor.scrollTop>0)editor.scrollTop=0;const topOffset=Number.parseFloat(menuRef.current?.parentElement?.style.getPropertyValue("--workspace-preview-top")||"")||190;const rect=editor.getBoundingClientRect();if(rect.top<topOffset-8&&typeof window!=="undefined"){window.scrollTo({top:Math.max(0,window.scrollY+rect.top-topOffset),behavior:"instant"});}}}}/><div className="view-modes" role="group" aria-label={state.lang==='th'?'มุมมองพื้นที่ทำงาน':'Workspace view'}>{([['edit',state.lang==='th'?'แก้ไข':'Edit'],['split',state.lang==='th'?'แบ่งหน้าจอ':'Split view'],['preview',state.lang==='th'?'ตรวจเอกสาร':'Full preview']] as const).map(([mode,label])=><button type="button" key={mode} className={previewMode===mode?'active':''} aria-pressed={previewMode===mode} onClick={()=>changePreviewMode(mode)}>{label}</button>)}</div></div>}
      </header>
      {status && <div className="status" role="status"><span>{status}</span><button type="button" aria-label={state.lang === "th" ? "ปิดการแจ้งเตือน" : "Dismiss"} onClick={() => setStatus("")}>×</button></div>}
      {view === "builder" && !status && autoSaveFeedback !== "hidden" && (
        <div className={`autosave-toast ${autoSaveFeedback}`} role="status" aria-live="polite">
          <span className="autosave-icon-wrap" aria-hidden="true">
            {autoSaveFeedback === "completed" ? <Check className="autosave-check-icon" /> : <Cloud className="autosave-cloud-icon" />}
          </span>
          <span>
            {autoSaveFeedback === "saving"
              ? state.lang === "th" ? "กำลังบันทึกฉบับร่างอัตโนมัติ…" : "Auto-saving draft…"
              : lastSavedAt !== null
                ? state.lang === "th"
                  ? `บันทึกอัตโนมัติแล้ว · ${formatAutoSaveTimeBangkok(lastSavedAt, state.lang)}`
                  : `Auto-saved · ${formatAutoSaveTimeBangkok(lastSavedAt, state.lang)}`
                : state.lang === "th"
                  ? "บันทึกอัตโนมัติเรียบร้อย"
                  : "Auto-saved"}
          </span>
        </div>
      )}
      {printOptionsOpen && <div className="pdf-options-backdrop" role="presentation" onMouseDown={() => { if (!pdfGenerating) setPrintOptionsOpen(false); }}><section className="pdf-options" role="dialog" aria-modal="true" aria-labelledby="pdf-options-title" onMouseDown={(event) => event.stopPropagation()}><div className="pdf-options-head"><div><h2 id="pdf-options-title">{state.lang === "th" ? "ดาวน์โหลด PDF / พิมพ์เอกสาร" : "Download PDF / Print"}</h2><p>{state.lang === "th" ? "เลือกรูปแบบการจัดหน้าเพื่อดาวน์โหลดไฟล์ PDF ทันที หรือเลือกพิมพ์ผ่านเบราว์เซอร์ด้านล่าง" : "Choose a page layout to download a PDF immediately, or use browser print below."}</p></div><button type="button" disabled={Boolean(pdfGenerating)} aria-label={state.lang === "th" ? "ปิด" : "Close"} onClick={() => setPrintOptionsOpen(false)}>×</button></div><div className="pdf-option-grid"><button type="button" disabled={Boolean(pdfGenerating)} onClick={() => void downloadDocumentPdf("fit")}><span className="pdf-option-icon"><Download/></span><strong>{pdfGenerating === "fit" ? (state.lang === "th" ? "กำลังสร้าง PDF (1 หน้า)…" : "Generating 1-page PDF…") : (state.lang === "th" ? "ดาวน์โหลด PDF (1 หน้า)" : "Download PDF (Fit 1 page)")}</strong><small>{state.lang === "th" ? "ลดขนาดเอกสารอัตโนมัติให้พอดีกระดาษ A4 หน้าเดียว" : "Automatically scales the document to one A4 page."}</small></button><button type="button" disabled={Boolean(pdfGenerating)} onClick={() => void downloadDocumentPdf("paginate")}><span className="pdf-option-icon"><FileText/></span><strong>{pdfGenerating === "paginate" ? (state.lang === "th" ? "กำลังสร้าง PDF (หลายหน้า)…" : "Generating multi-page PDF…") : (state.lang === "th" ? "ดาวน์โหลด PDF (หลายหน้าอัตโนมัติ)" : "Download PDF (Multi-page)")}</strong><small>{state.lang === "th" ? "แสดงเนื้อหาครบทุกหน้า และทำซ้ำหัวกระดาษเมื่อขึ้นหน้าใหม่" : "Keeps all content and repeats the header on every page."}</small></button></div><div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#E6EAF2] pt-3 text-xs text-[#5F6784]"><span>{state.lang === "th" ? "หรือสั่งพิมพ์ผ่านเบราว์เซอร์โดยตรง:" : "Or open browser print dialog:"}</span><div className="flex flex-wrap gap-2"><button type="button" className="button" disabled={Boolean(pdfGenerating)} onClick={() => void printDocument("fit")}><Printer/><span>{state.lang === "th" ? "พิมพ์ 1 หน้า" : "Print 1 page"}</span></button><button type="button" className="button" disabled={Boolean(pdfGenerating)} onClick={() => void printDocument("paginate")}><Printer/><span>{state.lang === "th" ? "พิมพ์หลายหน้า" : "Print multi-page"}</span></button></div></div></section></div>}

      <div className="workspace-persistent-view" hidden={view!=="withholding"}>{withholdingVisited&&<WithholdingPanel lang={state.lang} company={companySettings} onDirty={setWithholdingDirty}/>}</div>
      <div className="workspace-persistent-view" hidden={view!=="settings"}>{settingsVisited&&<SettingsPanel lang={state.lang} email={user.email} role={role} isSuperAdmin={effectiveSuperAdmin} profile={issuerProfile} defaults={documentDefaults} company={companySettings} ready={settingsReady} error={profileError||settingsError} onRetry={()=>{setProfileError('');setSettingsError('');setSettingsReady(false);setSettingsRetry(n=>n+1);}} onProfile={useProfile} onDefaults={useDefaults} onCompany={useCompany} onDirty={setSettingsDirty}/>}</div>
      {view === "pricing" && <PricingCalculator lang={state.lang} input={pricingValues} setInput={(next) => { const updated = typeof next === "function" ? next(pricingValues) : next; setPricingValues(updated); if (state.documentType === "QUOTATION" && state.id === loadedQuotationId && !state.historyVersion && !state.cancelled) patch({ pricingContext: updated }); }} unmappedItems={unmappedPricingItems} />}

      {view === "builder" && <><div className={`workspace workspace-${previewMode}`}>
        <section ref={editorRef} className="editor panel independent-scroll" data-stage={editorStage}>
          <div className="panel-title"><div><h2>{t.docInfo}</h2><p>{state.clientCompany || (state.lang === "th" ? "ฉบับร่างใหม่" : "New draft")}</p></div></div>
          {state.documentType === "INVOICE" && state.id && !state.historyVersion && !state.cancelled && <details className="document-workflow-note payment-reconciliation" aria-label="Payment reconciliation"><summary>{state.lang==='th'?'สถานะรับชำระ':'Payment status'} · {payment?.summary ? (state.lang==='th'?{UNPAID:'ยังไม่ชำระ',PARTIAL:'ชำระบางส่วน',PAID:'ชำระครบ'}[payment.summary.status]:{UNPAID:'Unpaid',PARTIAL:'Partially paid',PAID:'Fully paid'}[payment.summary.status]) : (state.lang==='th'?'กำลังตรวจสอบ…':'Checking…')}</summary><div aria-live="polite">
            <strong>{state.lang === "th" ? "สถานะรับชำระ (จากเอกสารที่บันทึกแล้ว)" : "Payment status (saved documents)"}</strong>
            <button type="button" className="mini" disabled={saving || loading} onClick={()=>setPaymentRefresh(value=>value+1)}>{state.lang === "th" ? "ตรวจยอดอีกครั้ง" : "Refresh payment status"}</button>
            {payment?.documentId===state.id ? <><p>{state.lang === "th" ? ({UNPAID:"ยังไม่ชำระ",PARTIAL:"ชำระบางส่วน",PAID:"ชำระครบ"}[payment.summary.status]) : ({UNPAID:"Unpaid",PARTIAL:"Partially paid",PAID:"Fully paid"}[payment.summary.status])}</p><p>{state.lang === "th" ? "เงินรับตาม Receipt" : "Cash recorded on receipts"}: {money(payment.summary.cashReceivedMinor/100,state.lang)} {payment.summary.currency}<br/>{state.lang === "th" ? "ภาษีหัก ณ ที่จ่ายตาม Receipt" : "Withholding recorded on receipts"}: {money(payment.summary.withholdingMinor/100,state.lang)} {payment.summary.currency}<br/>{state.lang === "th" ? "ยอดคงเหลือรวม VAT (หลังตัดชำระเงินรับและภาษีหัก)" : "Outstanding including VAT (after cash and withholding credits)"}: {money(payment.summary.outstandingMinor/100,state.lang)} {payment.summary.currency}</p>{payment.summary.warnings.map(warning=><p key={warning}>{warning}</p>)}</> : <p>{paymentError || (state.lang === "th" ? "กำลังตรวจสอบยอดรับชำระ…" : "Checking payments…")}</p>}
            <small>{state.lang === "th" ? "สถานะนี้ไม่เปลี่ยนสถานะเอกสาร Invoice และไม่แก้ Quotation อัตโนมัติ" : "This does not change the invoice document status or modify its quotation."}</small>
          </div></details>}
          {state.historyVersion&&<p className="document-workflow-note" role="status">HISTORICAL VERSION / ฉบับย้อนหลัง · Revision {state.revision}</p>}{state.id && <details className="revision-tools"><summary>{state.lang==='th'?'ประวัติและข้อมูลภายใน':'History & internal information'}</summary><small>ID: {state.id}</small><button className="button" onClick={loadRevisionHistory}>{state.lang === "th" ? "ประวัติ Revision" : "Revision history"}</button>{revisionRows.length > 0 && <select aria-label="Document revision" value={state.historyVersion ? state.revision : "current"} onChange={e => selectRevision(e.target.value)}><option value="current">{state.lang === "th" ? "ฉบับล่าสุด" : "Current version"}</option>{revisionRows.map(r => <option key={r.revision} value={r.revision}>Revision {r.revision} · {r.createdAt.slice(0,10)}</option>)}</select>}</details>}
          <RichEditingDisabled.Provider value={Boolean(saving || importingInvoice || state.cancelled || state.historyVersion)}><fieldset disabled={saving || importingInvoice || state.cancelled || state.historyVersion} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
          <div className="form-section editor-stage-details">
            <div className="type-switch"><button type="button" className={state.documentType === "QUOTATION" ? "active" : ""} disabled={saving || loading} onClick={() => changeType("QUOTATION")}>Quotation</button><button type="button" className={state.documentType === "INVOICE" ? "active" : ""} disabled={saving || loading} onClick={() => changeType("INVOICE")}>Invoice</button><button type="button" className={state.documentType === "RECEIPT" ? "active" : ""} disabled={saving || loading} onClick={() => changeType("RECEIPT")}>Receipt</button></div>
            <div className="form-grid document-basics">
              <Field label={state.lang === "th" ? "เลขที่เอกสาร *" : "Document No. *"}>{legacyNumber ? <input value={state.documentNo} readOnly title={state.lang === "th" ? "เลขที่เอกสารเดิมจะคงไว้เมื่อแก้ไขเอกสารนี้" : "Legacy document number remains unchanged"}/> : <span className="document-number-control"><span aria-hidden="true" className="document-number-prefix">{documentPrefix(state.documentType)}-{documentYearMonth(state.issueDate) || "YYMM"}-</span><input aria-label={state.lang === "th" ? "ตัวเลขท้ายเลขเอกสาร" : "Numeric document suffix"} inputMode="numeric" value={documentNumberSuffix(state.documentNo, state.documentType, state.issueDate)} maxLength={80 - documentPrefix(state.documentType).length - 6} required autoComplete="off" onChange={(e) => patch({ documentNo: composeDocumentNumber(state.documentType, state.issueDate, e.target.value.replace(/\D/g, "")) })} placeholder="001"/></span>}</Field>
              <Field label={state.lang === "th" ? "สถานะเอกสาร" : "Document Status"}><select value={state.documentStatus} onChange={(e) => patch({ documentStatus: e.target.value as DocumentStatus })}><option value="DRAFT">Draft</option>{state.documentType !== "RECEIPT" && <option value="ISSUED">Issued</option>}{(state.documentType === "RECEIPT" || state.id && state.documentStatus === "PAID") && <option value="PAID" disabled={state.documentType!=="RECEIPT"}>Paid{state.documentType!=="RECEIPT"?" (legacy)":""}</option>}</select></Field>
              <Field label={state.lang === "th" ? "วันที่ออกเอกสาร *" : "Issue Date *"}><input required type="date" value={state.issueDate} onChange={(e) => setState((current) => ({ ...current, issueDate: e.target.value, documentNo: current.id && !validDocumentNumber(current.documentNo, current.documentType, current.issueDate) ? current.documentNo : composeDocumentNumber(current.documentType, e.target.value, documentNumberSuffix(current.documentNo, current.documentType, current.issueDate)) }))}/></Field>
              <Field label={secondaryDateLabel(state.documentType, t)}><input type="date" value={secondaryDocumentDate(state)} onChange={(e) => patch({ validUntil: e.target.value,...(state.documentType==="INVOICE"?{dueDate:e.target.value}:state.documentType==="RECEIPT"?{paymentDate:e.target.value}:{}) })}/></Field>
            </div>
            <FoldSection readOnly={Boolean(state.cancelled||state.historyVersion)} title={state.lang==='th'?'รายละเอียดโครงการเพิ่มเติม':'Additional project details'} summary={[state.projectCode,state.clientPo,state.clientBranch].filter(Boolean).join(" · ") || (state.lang==='th'?'รหัสโครงการ · PO · สาขา (ไม่บังคับ)':'Project code · PO · branch (optional)')}><div className="form-grid two document-project-fields"><Field label={state.lang==='th'?'รหัสโครงการ':'Project code'}><input maxLength={100} value={state.projectCode} onChange={e=>patch({projectCode:e.target.value})}/></Field><Field label={state.lang==='th'?'เลข PO / อ้างอิงลูกค้า':'Client PO / reference'}><input maxLength={200} value={state.clientPo} onChange={e=>patch({clientPo:e.target.value})}/></Field><Field label={state.lang==='th'?'สาขาลูกค้า':'Customer branch'}><input maxLength={100} value={state.clientBranch} onChange={e=>patch({clientBranch:e.target.value})}/></Field></div></FoldSection>
            {state.documentType !== "QUOTATION" && <div className="quotation-link"><Field rich label={state.lang === "th" ? "อ้างอิง Quotation (ไม่บังคับ)" : "Source Quotation (optional)"}><SourceDocumentPicker type="QUOTATION" lang={state.lang} customer={state.clientCompany} disabled={Boolean(state.id && state.documentStatus!=="DRAFT")} value={state.relatedQuotationId} currentLabel={state.relatedQuotationNo} onSelect={selected=>patch({relatedQuotationId:selected?.id??"",relatedQuotationNo:selected?.documentNo??""})}/></Field><small>{state.lang === "th" ? "เชื่อมเฉพาะเลขอ้างอิง ไม่เปลี่ยนยอดของงวดที่กรอก" : "Links the reference number only; it does not overwrite the entered installment amount."}</small></div>}
            {state.documentType === "INVOICE" && (!state.id || state.documentStatus === "DRAFT") && <div className="invoice-scope-import">
              <Field label={state.lang === "th" ? "รูปแบบรายละเอียดจาก Quotation" : "Quotation details layout"}><select value={invoiceScopeLayout} onChange={e => setInvoiceScopeLayout(e.target.value as InvoiceScopeLayout)}><option value="GROUPED">{state.lang === "th" ? "รวมรายละเอียดเป็นรายการเดียว" : "Combine scope into one item"}</option><option value="SEPARATE">{state.lang === "th" ? "แยกรายการตาม Quotation" : "Keep separate quotation items"}</option></select></Field>
              <button type="button" className="button" disabled={!state.relatedQuotationId || loading || saving} onClick={importInvoiceScope}>{state.lang === "th" ? "นำเข้ารายละเอียด Quotation" : "Import quotation details"}</button>
              <small>{state.lang === "th" ? "คัดลอกเฉพาะชื่อและรายละเอียด ไม่คัดลอกยอด จำนวน ราคา หรือส่วนลด ข้อความแก้ได้อิสระ เช่น 50% / งวดที่ 1 ไม่ใช้คำนวณยอด" : "Copies scope text only, without amounts, quantities, prices or discounts. Text such as 50% / first installment is editable and does not calculate the amount."}</small>
            </div>}
            {state.documentType!=="QUOTATION" && state.id && state.documentStatus!=="DRAFT" && (state.relatedQuotationId || state.relatedInvoiceNo) && <section className="document-workflow-note" aria-label="Reference revisions"><strong>{state.lang==="th"?"Revision ของเอกสารอ้างอิง":"Referenced source revisions"}</strong>{Object.entries(state.referenceSnapshots??{}).map(([kind,reference])=><p key={kind}>{reference.sourceDocumentNo} · Revision {reference.sourceRevision} · {reference.sourceStatus}</p>)}{(state.relatedQuotationId&&!state.referenceSnapshots?.quotation || state.relatedInvoiceNo&&!state.referenceSnapshots?.invoice)&&<p>{state.lang==="th"?"เอกสารเดิมไม่ได้บันทึก Revision ของต้นฉบับ ระบบคงเลขอ้างอิงเดิมโดยไม่อนุมานประวัติย้อนหลัง":"This legacy document did not record a source revision. Its original references are preserved without inferring history."}</p>}<small>{state.lang==="th"?"ข้อมูลอ้างอิงนี้คงเดิมเมื่อแก้ต้นฉบับ การสลับแท็บเปิดฉบับล่าสุดเพื่อทำงาน":"These references remain fixed when sources are amended. Switching tabs opens the current working document."}</small></section>}
            {state.documentType === "RECEIPT" && <div className="form-grid three receipt-fields"><Field label={state.lang === "th" ? "วิธีชำระเงิน" : "Payment Method"}><input value={state.paymentMethod} onChange={(e) => patch({ paymentMethod: e.target.value })} placeholder={state.lang === "th" ? "เช่น โอนเงิน" : "e.g. Bank transfer"}/></Field><Field label={state.lang === "th" ? "เลขที่รายการชำระเงิน" : "Payment Reference"}><input value={state.paymentReference} onChange={(e) => patch({ paymentReference: e.target.value })}/></Field><Field rich label={state.lang === "th" ? "อ้างอิงใบแจ้งหนี้" : "Related Invoice No."}><SourceDocumentPicker type="INVOICE" lang={state.lang} customer={state.clientCompany} disabled={Boolean(state.id&&state.documentStatus!=="DRAFT")} value={state.relatedInvoiceNo} currentLabel={state.relatedInvoiceNo} onSelect={row=>patch({relatedInvoiceNo:row?.documentNo??""})}/></Field></div>}
            {state.documentType==="RECEIPT"&&state.relatedInvoiceNo&&<section className="document-workflow-note receipt-source-balance" aria-label="Source invoice balance" aria-live="polite">{receiptSourceLoading?<p>{state.lang==="th"?"กำลังตรวจยอด Invoice…":"Checking invoice balance…"}</p>:receiptSourceError?<><p>{receiptSourceError}</p><button type="button" className="button small" onClick={()=>setReceiptSourceRetry(n=>n+1)}>{state.lang==="th"?"ลองใหม่":"Retry"}</button></>:receiptSource&&<><strong>{receiptSource.no} · {receiptSource.source.clientCompany}</strong><dl><dt>{state.lang==="th"?"ยอด Invoice รวม VAT":"Invoice incl. VAT"}</dt><dd>{money(receiptSource.balance.invoiceTotalMinor/100,state.lang)} {receiptSource.balance.currency}</dd><dt>{state.lang==="th"?"ชำระแล้ว รวมภาษีหัก ณ ที่จ่าย":"Settled incl. withholding"}</dt><dd>{money(receiptSource.balance.settledTotalMinor/100,state.lang)}</dd><dt>{state.lang==="th"?"ยอดคงเหลือ รวม VAT":"Outstanding incl. VAT"}</dt><dd>{money(receiptSource.balance.outstandingMinor/100,state.lang)}</dd><dt>{state.lang==="th"?"มูลค่าบริการคงเหลือก่อน VAT":"Outstanding before VAT"}</dt><dd>{money(Math.max(0,receiptSource.balance.invoiceBeforeVatMinor-receiptSource.balance.receivedBeforeVatMinor)/100,state.lang)}</dd></dl><small>{state.lang==="th"?"ยอดที่แสดงอ้างอิง Receipt ที่บันทึกและยืนยันแล้ว รวมฉบับปัจจุบันหากยืนยันแล้ว ไม่คัดลอกยอดเต็มอัตโนมัติ":"Balances include saved confirmed Receipts, including this Receipt if already confirmed. Amounts are never copied automatically."}</small>{(!state.id||state.documentStatus==="DRAFT")&&<button type="button" className="button small" onClick={useReceiptSource}>{state.lang==="th"?"ใช้ข้อมูลลูกค้า / ผู้ออกเอกสารจาก Invoice":"Use invoice customer / issuer details"}</button>}</>}</section>}
            {state.documentType==="RECEIPT"&&<p className="document-workflow-note">{state.lang==="th"?"บันทึก Draft ระหว่างเตรียมเอกสาร เลือก Paid เมื่อได้รับเงินจริงแล้ว ระบุวันที่ วิธีรับชำระ และเลขอ้างอิงสำหรับโอนเงิน เช็ค หรือบัตร":"Keep Draft while preparing. Select Paid only after receiving payment. Enter the payment date, method and a reference for bank transfer, cheque or card."}</p>}

          </div>
          <FormSection stage="details" title={t.issuer}><FoldSection readOnly={Boolean(state.cancelled||state.historyVersion)} key={state.id||state.documentType} title={state.lang==='th'?'แก้ไขข้อมูลผู้ออกเอกสาร':'Edit document issuer'} summary={[state.issuerName,state.issuerPosition,state.issuerEmail].filter(Boolean).join(" · ")} defaultOpen={!state.issuerName}><div className="form-grid two"><Field label={state.lang === "th" ? "ชื่อ–นามสกุล" : "Full Name"}><input value={state.issuerName} onChange={(e) => patch({ issuerName: e.target.value })}/></Field><Field label={state.lang === "th" ? "ตำแหน่ง" : "Position"}><input value={state.issuerPosition} onChange={(e) => patch({ issuerPosition: e.target.value })}/></Field><Field label={state.lang === "th" ? "โทรศัพท์" : "Phone"}><input value={state.issuerPhone} onChange={(e) => patch({ issuerPhone: e.target.value })}/></Field><Field label={state.lang === "th" ? "อีเมล" : "Email"}><input type="email" value={state.issuerEmail} onChange={(e) => patch({ issuerEmail: e.target.value })} onBlur={(e) => { const trimmed = e.target.value.trim(); if (trimmed !== state.issuerEmail) patch({ issuerEmail: trimmed }); }}/></Field></div></FoldSection></FormSection>
          <FormSection stage="details" title={t.client}>
            <DirectoryPicker lang={state.lang} disabled={saving||importingInvoice||Boolean(state.cancelled)||Boolean(state.historyVersion)} currency={state.currency} priceMode={state.priceMode} onCustomer={values=>{if(state.clientCompany&&!window.confirm(state.lang==='th'?'แทนข้อมูลลูกค้าและผู้ติดต่อในฉบับนี้ด้วยข้อมูลที่เลือกหรือไม่?':'Replace this document’s customer and contact fields with the selection?'))return;patch(values);}}/>
<FoldSection readOnly={Boolean(state.cancelled||state.historyVersion)} key={state.id||state.documentType} title={state.lang==='th'?'ข้อมูลลูกค้าในเอกสาร':'Document customer details'} summary={[state.clientCompany,state.contactName,state.contactEmail].filter(Boolean).join(' · ')} defaultOpen={!state.clientCompany}><div className="form-grid two"><Field span label={state.lang === "th" ? "ชื่อบริษัท *" : "Company Name *"}><input required value={state.clientCompany} onChange={(e) => patch({ clientCompany: e.target.value })}/></Field><Field span label={state.lang === "th" ? "ที่อยู่บริษัท" : "Registered Address"}><textarea value={state.clientAddress} onChange={(e) => patch({ clientAddress: e.target.value })}/></Field><Field label={state.lang === "th" ? "เลขประจำตัวผู้เสียภาษี" : "Tax ID"}><input value={state.clientTaxId} onChange={(e) => patch({ clientTaxId: e.target.value })}/></Field><Field label={state.lang === "th" ? "ผู้ประสานงาน" : "Contact Person"}><input value={state.contactName} onChange={(e) => patch({ contactName: e.target.value })}/></Field><Field label={state.lang === "th" ? "โทรศัพท์" : "Phone"}><input value={state.contactPhone} onChange={(e) => patch({ contactPhone: e.target.value })}/></Field><Field label={state.lang === "th" ? "อีเมล" : "Email"}><input type="email" value={state.contactEmail} onChange={(e) => patch({ contactEmail: e.target.value })} onBlur={(e) => { const trimmed = e.target.value.trim(); if (trimmed !== state.contactEmail) patch({ contactEmail: trimmed }); }}/></Field></div></FoldSection></FormSection>
          {state.documentType === "QUOTATION" ? <>
          <FormSection stage="items" title={t.items} action={<button type="button" className="mini" disabled={state.items.length >= 500} onClick={() => addItem()}><Plus/>{t.addItem}</button>}>
            <DirectoryPicker lang={state.lang} disabled={saving||importingInvoice||Boolean(state.cancelled)||Boolean(state.historyVersion)} currency={state.currency} priceMode={state.priceMode} kind="service" onService={state.documentType==='QUOTATION'?item=>{if(state.items.length>=500){setStatus(state.lang==='th'?'เอกสารรองรับสูงสุด 500 รายการ':'A document supports up to 500 items.');return;}addItem(undefined,item);}:undefined}/>
            {<Field rich label={state.lang === "th" ? "ชื่อหลักสูตร / โปรแกรม" : "Course / Program Title"}><RichTextEditor key={state.id??state.documentType} lang={state.lang} label={state.lang==="th"?"ชื่อหลักสูตร / โปรแกรม":"Course / Program Title"} value={state.programTitle} doc={state.richText?.programTitle} maxLength={5000} onChange={(programTitle,doc)=>patch({programTitle,richText:{...state.richText,programTitle:doc}})}/></Field>}
            <div className="price-settings"><Field label={t.priceMode}><select value={state.priceMode} onChange={(e) => patch({ priceMode: e.target.value as State["priceMode"] })}><option value="EXCLUDE">{t.exclude}</option><option value="INCLUDE">{t.include}</option></select></Field><Field label="VAT (%)"><NumberInput min={0} max={100} value={state.vatRate} onValueChange={(value) => patch({ vatRate: value })}/></Field><Field label={t.docDiscount + " (" + state.currency + ")"}><NumberInput min={0} value={state.documentDiscount} onValueChange={(value) => patch({ documentDiscount: value })}/></Field><Field label={state.lang === "th" ? "สกุลเงิน" : "Currency"}><select value={state.currency} onChange={(e) => patch({ currency: e.target.value })}><option>THB</option><option>USD</option><option>SGD</option></select></Field></div>

            <FoldSection readOnly={Boolean(state.cancelled||state.historyVersion)} title={state.lang==='th'?'รูปแบบตารางในเอกสาร':'Document table display'} summary={state.discountPresentation==='PRICES'?(state.lang==='th'?'ราคาเต็มและราคาหลังส่วนลด':'Full and discounted prices'):state.showDiscount?(state.lang==='th'?'แสดงคอลัมน์ส่วนลด':'Discount column shown'):(state.lang==='th'?'ซ่อนคอลัมน์ส่วนลด':'Discount column hidden')}>
            <Field label={state.lang==="th"?"รูปแบบส่วนลด":"Discount presentation"}><select value={state.discountPresentation??"PERCENT"} onChange={e=>patch({discountPresentation:e.target.value as State["discountPresentation"],...(e.target.value==="PERCENT"?{showDiscount:true}:{})})}><option value="PERCENT">{state.lang==="th"?"แสดงอัตราส่วนลด (%)":"Discount percentage (%)"}</option><option value="PRICES">{state.lang==="th"?"ราคาเต็มและราคาหลังส่วนลด (แยกบรรทัด)":"Full and discounted prices (separate lines)"}</option></select></Field>
            {state.discountPresentation==='PRICES'?<p className="discount-price-help">{state.lang==='th'?'ขีดฆ่าราคาเต็มไว้บรรทัดบน และแสดงราคาหลังส่วนลดบรรทัดล่าง ทั้งราคาต่อหน่วยและจำนวนเงิน โดยยอดสรุปไม่เปลี่ยนแปลง':'Original prices are struck through above discounted prices in Unit Price and Amount. Summary totals remain unchanged.'}</p>:<>
            <label className="discount-visibility"><span><strong>{state.lang === "th" ? "แสดงคอลัมน์ส่วนลดในตาราง" : "Show discount column in item table"}</strong><small>{state.lang === "th" ? "ปิดเพื่อซ่อนเฉพาะคอลัมน์ส่วนลดในตาราง โดยสรุปยอดยังแสดงส่วนลดตามจริง" : "Hide only the table column; the summary still shows all applied discounts."}</small></span><span className="toggle-control"><input type="checkbox" role="switch" checked={state.showDiscount} onChange={(e) => patch({ showDiscount: e.target.checked })} aria-label={state.lang === "th" ? "แสดงคอลัมน์ส่วนลดในตาราง" : "Show discount column in item table"}/><span className="toggle-track" aria-hidden="true"><span/></span></span></label>
            {!state.showDiscount && <div className="discount-amount-choice"><Field label={state.lang === "th" ? "จำนวนเงินที่แสดงในตาราง" : "Amount shown in item table"}><select value={state.hiddenDiscountAmount} onChange={(e) => patch({ hiddenDiscountAmount: e.target.value as State["hiddenDiscountAmount"] })}><option value="GROSS">{state.lang === "th" ? "ราคาเต็มก่อนส่วนลด" : "Full price before discount"}</option><option value="NET">{state.lang === "th" ? "ราคาหลังส่วนลด" : "Price after discount"}</option></select></Field><small>{state.lang === "th" ? "เปลี่ยนเฉพาะจำนวนเงินในตาราง ไม่กระทบยอดสรุปหรือการคำนวณ" : "Changes only the table amount, not the summary or calculations."}</small></div>}
            </>}
            </FoldSection>
            <div className="items">{state.items.map((item, index) => <CompactItem key={item.id} id={item.id} index={index} lang={state.lang} description={item.description} meta={isComplimentary(item)?(state.lang==='th'?'ไม่คิดเงิน · ไม่นำไปคำนวณ':'No charge · excluded from totals'):item.mode==='TEXT'?(state.lang==='th'?'ข้อความ · ไม่นำไปคำนวณ':'Text · excluded from totals'):item.mode==='AMOUNT'?(item.quantityText||(state.lang==='th'?'จำนวนเงินโดยตรง':'Direct amount')):`${item.qty.toLocaleString()} ${item.unit} · ${money(item.unitPrice,state.lang)} · ${item.discount.toFixed(6)}%`} amount={isComplimentary(item)?complimentaryLabel(item):item.mode==='TEXT'?'—':`${money(calculateLineAmount(item,state.calculationVersion),state.lang)} ${state.currency}`} open={Boolean(state.cancelled||state.historyVersion)||expandedItem===item.id} onToggle={()=>setExpandedItem(expandedItem===item.id?'':item.id)} actions={<div className="item-actions"><button type="button" aria-label={state.lang === "th" ? "เลื่อนรายการขึ้น" : "Move item up"} title={state.lang === "th" ? "เลื่อนขึ้น" : "Move up"} disabled={index === 0} onClick={() => moveItem(item.id, -1)}><ArrowUp/></button><button type="button" aria-label={state.lang === "th" ? "เลื่อนรายการลง" : "Move item down"} title={state.lang === "th" ? "เลื่อนลง" : "Move down"} disabled={index === state.items.length - 1} onClick={() => moveItem(item.id, 1)}><ArrowDown/></button><button type="button" className="remove" aria-label={state.lang === "th" ? "ลบรายการ" : "Remove item"} title={state.lang === "th" ? "ลบรายการ" : "Remove item"} disabled={state.items.length === 1} onClick={() => patch({ items: state.items.filter((row) => row.id !== item.id) })}><Trash2/></button></div>}><QuotationItemFields item={item} lang={state.lang} calculationVersion={state.calculationVersion} update={values=>updateItem(item.id,values)}/><ItemInsertAction lang={state.lang} last={index===state.items.length-1} disabled={state.items.length>=500} onAdd={()=>addItem(item.id)}/></CompactItem>)}</div>
          </FormSection>
          </> : <>
          <FormSection stage="items" title={t.items} action={<button type="button" className="button small" disabled={state.items.length >= 500} onClick={() => addItem()}><Plus/>{t.addItem}</button>}>

            <p className="document-workflow-note">{state.lang === "th" ? (state.documentType === "INVOICE" ? "กรอกงวดและยอดที่เรียกเก็บจริง รายละเอียดเป็น Free Text ส่วนลดไม่บังคับ" : "กรอกมูลค่าบริการของงวดก่อน VAT หรือยอดรวม VAT หากเลือกโหมดรวม VAT แล้ว ระบบคำนวณเงินรับหลังหักภาษีแยกต่างหาก ไม่ใช้เงินรับสุทธิเป็นฐานของรายการ") : (state.documentType === "INVOICE" ? "Enter this installment and the amount being billed. Billing details are free text; discount is optional." : "Enter this payment’s service amount before VAT, or including VAT when Include VAT is selected. Cash after withholding is calculated separately; do not enter net cash as the service amount.")}</p>
            <label className="discount-visibility"><span><strong>{state.lang==="th"?"แสดงชื่อหลักสูตร / โปรแกรมในเอกสาร":"Show Course / Program in document"}</strong></span><span className="toggle-control"><input type="checkbox" role="switch" checked={Boolean(state.showProgramTitle)} onChange={e=>patch({showProgramTitle:e.target.checked})} aria-label={state.lang==="th"?"แสดงชื่อหลักสูตร / โปรแกรมในเอกสาร":"Show Course / Program in document"}/><span className="toggle-track" aria-hidden="true"><span/></span></span></label>
            {(state.showProgramTitle || Boolean(state.programTitle.trim())) && <Field rich label={state.lang === "th" ? "ชื่อหลักสูตร / โปรแกรม" : "Course / Program Title"}><RichTextEditor key={state.id??state.documentType} lang={state.lang} label={state.lang==="th"?"ชื่อหลักสูตร / โปรแกรม":"Course / Program Title"} value={state.programTitle} doc={state.richText?.programTitle} maxLength={5000} onChange={(programTitle,doc)=>patch({programTitle,richText:{...state.richText,programTitle:doc}})}/></Field>}
            <div className="price-settings"><Field label={t.priceMode}><select value={state.priceMode} onChange={(e) => patch({ priceMode: e.target.value as State["priceMode"] })}><option value="EXCLUDE">{t.exclude}</option><option value="INCLUDE">{t.include}</option></select></Field><Field label="VAT (%)"><NumberInput min={0} max={100} value={state.vatRate} onValueChange={(value) => patch({ vatRate: value })}/></Field><Field label={t.docDiscount + " (" + state.currency + ") " + (state.lang === "th" ? "(ไม่บังคับ)" : "(optional)")}><NumberInput min={0} value={state.documentDiscount} onValueChange={(value) => patch({ documentDiscount: value })}/></Field><Field label={state.lang === "th" ? "สกุลเงิน" : "Currency"}><select value={state.currency} onChange={(e) => patch({ currency: e.target.value })}><option>THB</option><option>USD</option><option>SGD</option></select></Field></div>
            {<label className="discount-visibility"><span><strong>{state.lang === "th" ? "ภาษีหัก ณ ที่จ่าย 3%" : "Withholding tax 3%"}</strong><small>{state.lang === "th" ? "คำนวณจากค่าบริการหลังส่วนลดก่อน VAT และหักจากยอดชำระ ตรวจสอบประเภทบริการ ผู้จ่าย และเงื่อนไขการจ่ายก่อนออกเอกสาร" : "Calculated on the discounted service amount before VAT and deducted from the payment due. Check the payer, service type and payment terms before issuing."}</small></span><span className="toggle-control"><input type="checkbox" role="switch" checked={state.withholdingTaxRate === 3} onChange={(e) => patch({ withholdingTaxRate: e.target.checked ? 3 : 0 })} aria-label={state.lang === "th" ? "ใช้ภาษีหัก ณ ที่จ่าย 3%" : "Apply 3% withholding tax"}/><span className="toggle-track" aria-hidden="true"><span/></span></span></label>}
            <FoldSection readOnly={Boolean(state.cancelled||state.historyVersion)} title={state.lang==='th'?'รูปแบบตารางในเอกสาร':'Document table display'} summary={state.discountPresentation==='PRICES'?(state.lang==='th'?'ราคาเต็มและราคาหลังส่วนลด':'Full and discounted prices'):state.showDiscount?(state.lang==='th'?'แสดงคอลัมน์ส่วนลด':'Discount column shown'):(state.lang==='th'?'ซ่อนคอลัมน์ส่วนลด':'Discount column hidden')}>
            <Field label={state.lang==="th"?"รูปแบบส่วนลด":"Discount presentation"}><select value={state.discountPresentation??"PERCENT"} onChange={e=>patch({discountPresentation:e.target.value as State["discountPresentation"]})}><option value="PERCENT">{state.lang==="th"?"อัตราส่วนลด (%)":"Discount percentage (%)"}</option><option value="PRICES">{state.lang==="th"?"ราคาเต็มและราคาสุทธิ แยกบรรทัด":"Full and discounted prices (separate lines)"}</option></select></Field>
            <label className="discount-visibility"><span><strong>{state.lang === "th" ? "แสดงคอลัมน์ส่วนลดในตาราง" : "Show discount column in item table"}</strong><small>{state.lang === "th" ? "ปิดเพื่อซ่อนเฉพาะคอลัมน์ส่วนลดในตาราง โดยสรุปยอดยังแสดงส่วนลดตามจริง" : "Hide only the table column; the summary still shows all applied discounts."}</small></span><span className="toggle-control"><input type="checkbox" role="switch" checked={state.showDiscount} onChange={(e) => patch({ showDiscount: e.target.checked })} aria-label={state.lang === "th" ? "แสดงคอลัมน์ส่วนลดในตาราง" : "Show discount column in item table"}/><span className="toggle-track" aria-hidden="true"><span/></span></span></label>
            {!state.showDiscount && state.discountPresentation!=="PRICES" && <div className="discount-amount-choice"><Field label={state.lang === "th" ? "จำนวนเงินที่แสดงในตาราง" : "Amount shown in item table"}><select value={state.hiddenDiscountAmount} onChange={(e) => patch({ hiddenDiscountAmount: e.target.value as State["hiddenDiscountAmount"] })}><option value="GROSS">{state.lang === "th" ? "ราคาเต็มก่อนส่วนลด" : "Full price before discount"}</option><option value="NET">{state.lang === "th" ? "ราคาหลังส่วนลด" : "Price after discount"}</option></select></Field><small>{state.lang === "th" ? "เปลี่ยนเฉพาะจำนวนเงินในตาราง ไม่กระทบยอดสรุปหรือการคำนวณ" : "Changes only the table amount, not the summary or calculations."}</small></div>}
            </FoldSection>
            <div className="items">{state.items.map((item, index) => <CompactItem key={item.id} id={item.id} index={index} lang={state.lang} description={item.description} meta={item.mode==='TEXT'?(state.lang==='th'?'ข้อความ · ไม่นำไปคำนวณ':'Text · excluded from totals'):item.mode==='AMOUNT'?(item.quantityText||(state.lang==='th'?'จำนวนเงินโดยตรง':'Direct amount')):`${item.qty.toLocaleString()} ${item.unit} · ${money(item.unitPrice,state.lang)} · ${item.discount.toFixed(6)}%`} amount={item.mode==='TEXT'?'—':`${money(calculateLineAmount(item,state.calculationVersion),state.lang)} ${state.currency}`} open={Boolean(state.cancelled||state.historyVersion)||expandedItem===item.id} onToggle={()=>setExpandedItem(expandedItem===item.id?'':item.id)} actions={<div className="item-actions">
                <button type="button" aria-label={state.lang === "th" ? "เลื่อนรายการขึ้น" : "Move item up"} disabled={index === 0} onClick={() => moveItem(item.id, -1)}><ArrowUp/></button>
                <button type="button" aria-label={state.lang === "th" ? "เลื่อนรายการลง" : "Move item down"} disabled={index === state.items.length - 1} onClick={() => moveItem(item.id, 1)}><ArrowDown/></button>
                <button type="button" className="remove" aria-label={state.lang === "th" ? "ลบรายการ" : "Remove item"} disabled={state.items.length === 1} onClick={() => patch({ items: state.items.filter((row) => row.id !== item.id) })}><Trash2/></button>
              </div>}>
              <div className="form-grid item-grid">
                <Field span label={state.lang === "th" ? "รูปแบบรายการ" : "Item type"}><select value={item.mode ?? "QUANTITY"} onChange={(e) => {
                  const mode = e.target.value as NonNullable<Item["mode"]>;
                  updateItem(item.id, { mode, netUnitPrice: undefined, ...(mode === "TEXT" ? { discountPrecision: undefined } : {}), ...(mode === "AMOUNT" && item.mode !== "AMOUNT" ? { amount: calculateLineGross(item, state.calculationVersion) } : {}) });
                }}><option value="QUANTITY">{state.lang === "th" ? "จำนวน × ราคาต่อหน่วย (โครงการ / วัน / หน่วย)" : "Quantity × unit price (projects / days / units)"}</option><option value="AMOUNT">{state.lang === "th" ? "จำนวนเงินโดยตรง / ยอดของงวด" : "Direct amount / installment amount"}</option><option value="TEXT">{state.lang === "th" ? "ข้อความอย่างเดียว (ไม่นำไปคำนวณ)" : "Free text only (excluded from totals)"}</option></select></Field>
                <Field label={state.lang === "th" ? "หมวด" : "Category"}><input value={item.category} onChange={(e) => updateItem(item.id, { category: e.target.value })}/></Field>
                <Field rich span label={state.lang === "th" ? "รายการ (Free Text)" : "Description (Free Text)"}><RichTextEditor itemDescription lang={state.lang} label={state.lang === "th" ? "รายการ (Free Text)" : "Description (Free Text)"} value={item.description} doc={item.richText?.description} maxLength={5000} onChange={(description,doc)=>updateItem(item.id,{description,richText:{...item.richText,description:doc}})}/></Field>
                {(item.mode ?? "QUANTITY") === "QUANTITY" && <>
                  <Field label={state.lang === "th" ? "จำนวน" : "Quantity"}><NumberInput fractionDigits={12} min={0} value={item.qty} onValueChange={(value) => updateItem(item.id, { qty: value })}/></Field>
                  <Field label={state.lang === "th" ? "หน่วย" : "Unit"}><input value={item.unit} placeholder={state.lang === "th" ? "โครงการ / วัน / คน" : "Project / Day / Participant"} onChange={(e) => updateItem(item.id, { unit: e.target.value })}/></Field>
                  <Field label={state.lang === "th" ? "ราคาต่อหน่วย" : "Unit Price"}><NumberInput min={0} value={item.unitPrice} onValueChange={(value) => updateItem(item.id, { unitPrice: value,netUnitPrice:undefined })}/></Field>
                </>}
                {state.documentType==="INVOICE"&&(item.mode??"QUANTITY")==="QUANTITY"&&<Field label={state.lang==="th"?"ราคาต่อหน่วยหลังส่วนลด":"Unit Price after Discount"}><NumberInput min={0} max={item.unitPrice} disabled={item.unitPrice<=0||Math.round(item.unitPrice*100)/100!==item.unitPrice} value={item.netUnitPrice??calculateLineAmount({...item,qty:1,mode:"QUANTITY"},state.calculationVersion)} onValueChange={net=>updateItem(item.id,{netUnitPrice:net,discountPrecision:6,discount:reverseDiscountPercent(item.unitPrice,net)})}/></Field>}
                {item.mode === "AMOUNT" && <Field label={state.lang === "th" ? "จำนวนเงิน / ยอดของงวด" : "Amount / installment"}><NumberInput min={0} value={item.amount ?? 0} onValueChange={(value) => updateItem(item.id, { amount: value })}/></Field>}
                {item.mode !== "TEXT" && <Field label={state.lang === "th" ? "จำนวนที่แสดง (Free Text, ไม่บังคับ)" : "Quantity display (Free Text, optional)"}><input value={item.quantityText ?? ""} onChange={(e) => updateItem(item.id, { quantityText: e.target.value })} placeholder={state.lang === "th" ? "เช่น 1 โครงการ / งวดที่ 1" : "e.g. 1 project / first installment"}/></Field>}
                {item.mode !== "TEXT" && (state.documentType === "INVOICE" || state.showDiscount || item.discount > 0) && <Field label={t.perItemDiscount + " (%) " + (state.lang === "th" ? "(ไม่บังคับ)" : "(optional)")}><NumberInput min={0} max={100} fractionDigits={state.documentType==="INVOICE"?6:2} minimumFractionDigits={state.documentType==="INVOICE"?6:0} value={item.discount} onValueChange={(value) => updateItem(item.id, { discount: value,...(state.documentType==="INVOICE"?{discountPrecision:6,netUnitPrice:undefined}:{}) })}/></Field>}
                <Field rich span label={state.lang === "th" ? "รายละเอียด (Free Text)" : "Details (Free Text)"}><RichTextEditor lang={state.lang} label={state.lang === "th" ? "รายละเอียด (Free Text)" : "Details (Free Text)"} value={item.details} doc={item.richText?.details} maxLength={50000} onChange={(details,doc)=>updateItem(item.id,{details,richText:{...item.richText,details:doc}})}/></Field>
              </div>
              <ItemInsertAction lang={state.lang} last={index===state.items.length-1} disabled={state.items.length>=500} onAdd={()=>addItem(item.id)}/>
            </CompactItem>)}</div>
          </FormSection>
          </>}
          <FormSection stage="terms" title={t.terms}><div className="form-grid two"><Field rich label={termsLabel(state.documentType, state.lang, t)}><RichTextEditor key={state.id??state.documentType} lang={state.lang} label={termsLabel(state.documentType, state.lang, t)} value={state.paymentTerms} doc={state.richText?.paymentTerms} onChange={(paymentTerms,doc)=>patch({paymentTerms,richText:{...state.richText,paymentTerms:doc}})}/></Field><Field rich label={state.lang === "th" ? "หมายเหตุ" : "Notes"}><RichTextEditor key={state.id??state.documentType} lang={state.lang} label={state.lang === "th" ? "หมายเหตุ" : "Notes"} value={state.notes} doc={state.richText?.notes} onChange={(notes,doc)=>patch({notes,richText:{...state.richText,notes:doc}})}/></Field><Field label={t.authorizedBy}><input value={state.optimaSignatoryName} onChange={(e) => patch({ optimaSignatoryName: e.target.value })}/></Field><Field label={state.lang === "th" ? "ตำแหน่ง" : "Position"}><input value={state.optimaSignatoryPosition} onChange={(e) => patch({ optimaSignatoryPosition: e.target.value })}/></Field><Field label={t.acceptedBy}><input value={state.clientSignatoryName} onChange={(e) => patch({ clientSignatoryName: e.target.value })}/></Field><Field label={state.lang === "th" ? "ตำแหน่ง" : "Position"}><input value={state.clientSignatoryPosition} onChange={(e) => patch({ clientSignatoryPosition: e.target.value })}/></Field><Field span label={t.upload}><div className="signature-upload" aria-busy={readingSignature}>{sigSrc ? <img src={sigSrc} alt="OPTIMA signature"/> : <span>{state.lang === "th" ? "ยังไม่มีลายเซ็น" : "No signature uploaded"}</span>}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={signature}/>{readingSignature&&<span role="status">{state.lang==="th"?"กำลังอ่านไฟล์ลายเซ็น…":"Reading signature…"}</span>}{sigSrc && <button type="button" onClick={removeSignature}>{state.lang === "th" ? "นำออก" : "Remove"}</button>}</div></Field>{sigSrc&&<SignatureSizeControl value={state.signatureScale} lang={state.lang} onChange={value=>patch({signatureScale:value})}/>}</div></FormSection>
          </fieldset></RichEditingDisabled.Provider>
        </section>
        <section className={`preview panel independent-scroll preview-${previewZoom}`} tabIndex={0} aria-label={t.preview}><div className="panel-title sticky-title"><div><h2>{t.preview}</h2><p>{state.priceMode === "INCLUDE" ? t.include : t.exclude}</p></div><div className="preview-zoom" role="group" aria-label={state.lang==='th'?'ขนาดตัวอย่างเอกสาร':'Preview zoom'}><button type="button" aria-pressed={previewZoom==='fit'} onClick={()=>setPreviewZoom('fit')}>{state.lang==='th'?'พอดีความกว้าง':'Fit width'}</button><button type="button" aria-pressed={previewZoom==='actual'} onClick={()=>setPreviewZoom('actual')}>100%</button></div></div><DocumentPreview state={state} summary={summary} sigSrc={sigSrc} previewZoom={previewZoom}/></section>
      </div></>}

      {view === "documents" && <section className="library-view documents-view">
        <div className="library-toolbar documents-toolbar"><div className="searchbox"><Search aria-hidden="true"/><input aria-label={t.search} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.search}/></div><div className="library-tools"><button className={`button ${!archived ? "primary" : ""}`} onClick={() => { if(!archived)loadDocuments(query,false);else setArchived(false); }}>{t.activeDocs}</button><button className={`button ${archived ? "primary" : ""}`} onClick={() => { if(archived)loadDocuments(query,true);else setArchived(true); }}><Archive/>{t.archive}</button><details className="library-more"><summary className="button">{state.lang==='th'?'เครื่องมือ':'Tools'}</summary><div><a className="button" href="/api/export?format=csv" onClick={downloadCsvExport}><Download/>{t.exportCsv}</a><BackupDownload lang={state.lang}/><a className="button" href="/docs/ACCOUNTING_APPROVAL_CHECKLIST.md" target="_blank" rel="noreferrer">Accounting</a></div></details><button className="button primary" onClick={startNewDocument}>{t.newDoc}</button></div></div>
        <div className="library-toolbar documents-pagination" role="group" aria-label={state.lang==='th'?'หน้ารายการเอกสาร':'Document pagination'}><button className="button" disabled={loading || listOffset === 0} onClick={() => loadDocuments(query, archived, Math.max(0, listOffset - 100))}>{state.lang==='th'?'ก่อนหน้า':'Previous'}</button><span aria-label={state.lang==='th'?'ช่วงรายการเอกสาร':'Document result range'}>{rows.length?`${listOffset+1}–${listOffset+rows.length}`:'0'}</span><button className="button" disabled={loading || rows.length < 100} onClick={() => loadDocuments(query, archived, listOffset + 100)}>{state.lang==='th'?'ถัดไป':'Next'}</button></div>
        <div className="filter-toggle"><button type="button" className="button" aria-expanded={filtersOpen} onClick={()=>setFiltersOpen(!filtersOpen)}>{state.lang==='th'?'ตัวกรอง':'Filters'}{documentFilterQuery?` (${Object.values(documentFilters).filter(Boolean).length})`:""}</button>{documentFilterQuery&&<span>{Object.entries(documentFilters).filter(([,v])=>v).map(([,v])=>v).join(" · ")}</span>}</div><div className="document-filters form-grid" hidden={!filtersOpen}><Field label={state.lang==='th'?'ประเภทเอกสาร':'Document type filter'}><select value={documentFilters.type} onChange={e=>setDocumentFilters(f=>({...f,type:e.target.value}))}><option value="">{state.lang==='th'?'ทุกประเภท':'All types'}</option>{['QUOTATION','INVOICE','RECEIPT'].map(v=><option key={v}>{v}</option>)}</select></Field><Field label={state.lang==='th'?'สถานะ':'Status filter'}><select value={documentFilters.status} onChange={e=>setDocumentFilters(f=>({...f,status:e.target.value}))}><option value="">{state.lang==='th'?'ทุกสถานะ':'All statuses'}</option>{['DRAFT','ISSUED','PAID'].map(v=><option key={v}>{v}</option>)}</select></Field><Field label={state.lang==='th'?'สกุลเงิน':'Currency filter'}><select value={documentFilters.currency} onChange={e=>setDocumentFilters(f=>({...f,currency:e.target.value}))}><option value="">{state.lang==='th'?'ทุกสกุลเงิน':'All currencies'}</option>{['THB','USD','SGD'].map(v=><option key={v}>{v}</option>)}</select></Field><Field label={state.lang==='th'?'ผู้สร้าง / ผู้ออกเอกสาร':'Creator / issuer filter'}><input value={documentFilters.owner} onChange={e=>setDocumentFilters(f=>({...f,owner:e.target.value}))}/></Field><Field label={state.lang==='th'?'ออกตั้งแต่วันที่':'Issued from'}><input type="date" value={documentFilters.from} onChange={e=>setDocumentFilters(f=>({...f,from:e.target.value}))}/></Field><Field label={state.lang==='th'?'ออกถึงวันที่':'Issued through'}><input type="date" value={documentFilters.to} onChange={e=>setDocumentFilters(f=>({...f,to:e.target.value}))}/></Field><button type="button" className="button" onClick={()=>{setQuery('');setDocumentFilters({type:'',status:'',currency:'',owner:'',from:'',to:''});}}>{state.lang==='th'?'ล้างตัวกรอง':'Clear filters'}</button></div>
        {loading ? <div className="empty">Loading…</div> : rows.length ? <div className="document-grid document-list">{rows.map((row) => <article key={row.id} className="document-card"><div><span className={row.documentType === "INVOICE" ? "tag invoice" : row.documentType === "RECEIPT" ? "tag receipt" : "tag"}>{row.documentType}</span><span className={`tag status-${row.status.toLowerCase()}`}>{row.status === "SAVED" ? "DRAFT" : row.status}</span><h3>{row.documentNo}</h3><p>{row.clientCompany}</p></div><dl><div><dt>{state.lang === "th" ? "วันที่" : "Date"}</dt><dd>{dateText(row.issueDate, state.lang)}</dd></div><div><dt>{t.total}</dt><dd>{money(row.totalMinor / 100, state.lang)} {row.currency}</dd></div><div><dt>{state.lang === "th" ? "แก้ไขล่าสุดโดย" : "Last updated by"}</dt><dd>{row.updatedByEmail}</dd></div></dl><div className="document-actions"><button className="button" onClick={() => openDocument(row.id)}>{t.open}</button>{!archived && <button type="button" className="button duplicate-action" aria-label={duplicateLabel} title={duplicateLabel} disabled={duplicateDisabled} onClick={() => void duplicateDocument(row.id)}><Copy aria-hidden="true"/><span>{duplicateShortLabel}</span></button>}{archived ? <button className="button" disabled={Boolean(deletingId)} onClick={() => restoreDocument(row)}><RotateCcw/>{deletingId === row.id ? t.deleting : t.restore}</button> : <button type="button" className="button danger" aria-haspopup="dialog" disabled={Boolean(deletingId)} onClick={() => { setCancelError(""); setCancelTarget(row); }}><Archive aria-hidden="true"/>{deletingId === row.id ? t.deleting : t.delete}</button>}</div></article>)}</div> : <div className="empty">{query.trim()||documentFilterQuery?(state.lang==='th'?'ไม่พบเอกสารตามตัวกรองที่เลือก':'No documents match these filters.'):t.noDocs}</div>}
      </section>}
      {cancelTarget && (
        <dialog className="document-cancel-dialog" ref={cancelDialog} aria-labelledby="cancel-document-title" aria-describedby="cancel-document-description" onCancel={event => { event.preventDefault(); if (!cancelling.current) setCancelTarget(null); }}>
          <h2 id="cancel-document-title">{t.delete}</h2>
          <p id="cancel-document-description">{t.deleteConfirm}</p>
          <div className="document-cancel-target"><strong>{cancelTarget.documentNo}</strong>{cancelTarget.clientCompany && <span>{cancelTarget.clientCompany}</span>}</div>
          {cancelError && <p className="document-cancel-error" role="alert">{cancelError}</p>}
          <div className="document-cancel-actions">
            <button type="button" className="button" disabled={Boolean(deletingId)} onClick={() => setCancelTarget(null)}>{state.lang === "th" ? "เก็บเอกสารไว้" : "Keep Document"}</button>
            <button type="button" className="button danger" disabled={Boolean(deletingId)} onClick={() => void confirmCancelDocument()}>{deletingId ? t.deleting : state.lang === "th" ? "ยืนยันการยกเลิก" : "Confirm Cancellation"}</button>
          </div>
        </dialog>
      )}
      {view === "logs" && <ActivityView lang={state.lang} logs={logs} loading={loading} offset={logOffset} onPage={loadLogs} filters={logFilters} onFilters={setLogFilters}/>}
    </main>
  </div>;
}

function ItemInsertAction({lang,last,disabled,onAdd}: {lang:"th"|"en";last:boolean;disabled:boolean;onAdd:()=>void}) {
  return <div className="item-insert-action"><button type="button" className="button small" disabled={disabled} onClick={onAdd}><Plus/>{last ? (lang === "th" ? "เพิ่มรายการ" : "Add Item") : (lang === "th" ? "แทรกรายการด้านล่าง" : "Insert Item Below")}</button></div>;
}
function FormSection({ title, action, children, stage }: { title: string; action?: React.ReactNode; children: React.ReactNode; stage?:EditorStage }) { return <section className={`form-section ${stage?"editor-stage-"+stage:""}`}><div className="section-heading"><h3>{title}</h3>{action}</div>{children}</section>; }

const A4_WIDTH_PX = 793.7008;
const A4_HEIGHT_PX = 1122.5197;

function DocumentHeader({ state, labels, className }: { state: State; labels: typeof copy.th; className: string }) {
  const company=state.companySnapshot??defaultCompanySettings;
  return <header className={`doc-header ${className}`}><div className="doc-brand"><img src="/assets/optima-logo.png" alt="OPTIMA"/><div>
    <strong>{state.lang === 'th'?company.nameTh:company.nameEn}</strong>
    <p>{state.lang==='th'?'สำนักงานใหญ่ · เลขประจำตัวผู้เสียภาษี':'Head Office · Tax ID'}: {company.taxId}<br/>{(state.lang==='th'?company.addressTh:company.addressEn).split('\n').map((line,i)=><span key={i}>{i>0&&<br/>}{line}</span>)}<br/>{state.lang==='th'?'โทร.':'Tel:'} {company.phone}</p>
  </div></div><div className="doc-type"><h2>{typeLabel(state.documentType, labels)}</h2><b>{state.documentNo || "—"}</b>{state.cancelled && <strong>CANCELLED / ยกเลิก</strong>}</div></header>;
}

function DocumentMeta({ state, labels }: { state: State; labels: typeof copy.th }) {
  return <section className="doc-meta"><div><small>{labels.customer}</small><strong>{state.clientCompany || "—"}</strong><p>{state.clientBranch&&<>{state.clientBranch}<br/></>}{state.clientAddress || "—"}{state.clientTaxId && <><br/>{state.lang === "th" ? "เลขประจำตัวผู้เสียภาษี" : "Tax ID"}: {state.clientTaxId}</>}{(state.contactName || state.contactPhone) && <><br/>{state.contactName && <>{state.lang === "th" ? "เรียน " : "Attn: "}{state.contactName}</>}{state.contactName && state.contactPhone ? " · " : ""}{state.contactPhone}</>}{state.contactEmail && <><br/>{state.contactEmail}</>}</p></div><dl><dt>{state.lang === "th" ? "วันที่ออกเอกสาร" : "Issued Date"}</dt><dd>{dateText(state.issueDate, state.lang)}</dd><dt>{secondaryDateLabel(state.documentType, labels)}</dt><dd>{dateText(secondaryDocumentDate(state), state.lang)}</dd>{state.documentType !== "QUOTATION" && state.relatedQuotationNo && <><dt>{state.lang === "th" ? "อ้างอิงใบเสนอราคา" : "Quotation Ref."}</dt><dd>{state.relatedQuotationNo}</dd></>}{state.documentType === "RECEIPT" && <><dt>{state.lang === "th" ? "วิธีชำระ" : "Payment"}</dt><dd>{state.paymentMethod || "—"}<small>{state.paymentReference}{state.relatedInvoiceNo ? `${state.paymentReference ? " · " : ""}Invoice: ${state.relatedInvoiceNo}` : ""}</small></dd></>}{state.projectCode&&<><dt>{state.lang==='th'?'รหัสโครงการ':'Project'}</dt><dd>{state.projectCode}</dd></>}{state.clientPo&&<><dt>{state.lang==='th'?'PO / อ้างอิง':'Client PO / Ref.'}</dt><dd>{state.clientPo}</dd></>}<dt>{labels.issuedBy}</dt><dd>{state.issuerName || "—"}<small>{state.issuerPosition && <span>{state.issuerPosition}</span>}{state.issuerPhone && <span>{state.issuerPhone}</span>}{state.issuerEmail && <span className="doc-email">{state.issuerEmail}</span>}</small></dd></dl></section>;
}

function ProgramTitle({ state }: { state: State }) {
  if ((state.documentType !== "QUOTATION" && !state.showProgramTitle) || !state.programTitle.trim()) return null;
  return <section className="doc-program-title"><small>{state.lang === "th" ? "หลักสูตร / โปรแกรม" : "Course / Program"}</small><RichTextView className="doc-program-heading" text={state.programTitle} doc={state.richText?.programTitle}/></section>;
}

function DocumentPricePair({pair,lang}:{pair:PricePair;lang:"th"|"en"}) {
  return <span className="doc-price-stack">{pair.discounted&&<del className="doc-price-before" aria-label={lang==='th'?'ราคาเต็ม':'Full price'}>{money(pair.full,lang)}</del>}<span className="doc-price-net" aria-label={lang==='th'?'ราคาหลังส่วนลด':'Net price'}>{money(pair.net,lang)}</span></span>;
}

function QuotationItemsTable({ state, labels, items }: { state: State; labels: typeof copy.th; items: Item[] }) {
  const stacked=state.discountPresentation==="PRICES";
  const showDiscountColumn=state.showDiscount&&!stacked;
  const showGrossAmount = !state.showDiscount && state.hiddenDiscountAmount === "GROSS";
  return <table className={`doc-items quotation-items${showDiscountColumn ? "" : " no-discount"}${stacked?" stacked-discount-prices":""}`}>
    <colgroup><col style={{width:showDiscountColumn?"42%":"52%"}}/><col style={{width:"11%"}}/><col style={{width:showDiscountColumn?"15%":"17%"}}/>{showDiscountColumn && <col style={{width:"13%"}}/>}<col style={{width:showDiscountColumn?"19%":"20%"}}/></colgroup>
    <thead><tr><th>{state.lang === "th" ? "รายการ" : "Item"}</th><th>{state.lang === "th" ? "จำนวน" : "Qty"}</th><th>{state.lang === "th" ? "ราคาต่อหน่วย" : "Unit Price"}</th>{showDiscountColumn && <th>{labels.perItemDiscount}</th>}<th>{state.lang === "th" ? "จำนวนเงิน" : "Amount"}</th></tr></thead>
    <tbody>{items.map(item => {
      const description = <><RichTextView className="doc-item-heading" text={item.description} doc={item.richText?.description}/>{item.details && <RichTextView className="doc-item-details" text={item.details} doc={item.richText?.details}/>}</>;
      if (isComplimentary(item)) return <tr key={item.id} className="quotation-complimentary-row"><td>{description}</td><td/><td/>{showDiscountColumn&&<td/>}<td className="complimentary-amount">{complimentaryLabel(item)}</td></tr>;
      if (item.mode === "TEXT") return <tr key={item.id} className="quotation-text-row"><td className="quotation-text-cell" colSpan={showDiscountColumn ? 5 : 4}>{description}</td></tr>;
      const quantityMode = (item.mode ?? "QUANTITY") === "QUANTITY";
      const gross = quantityMode && state.calculationVersion !== 3 ? item.qty * item.unitPrice : calculateLineGross(item,state.calculationVersion===3?3:2);
      if(stacked){const prices=quotationPricePairs(item,state.calculationVersion);return <tr key={item.id}><td>{description}</td><td>{quantityMode?`${quantity(item.qty,state.lang)} ${item.unit}`:'—'}</td><td>{prices.unit?<DocumentPricePair pair={prices.unit} lang={state.lang}/>:'—'}</td><td><DocumentPricePair pair={prices.amount} lang={state.lang}/></td></tr>;}
      return <tr key={item.id}><td>{description}</td><td>{quantityMode ? `${quantity(item.qty, state.lang)} ${item.unit}` : "—"}</td><td>{quantityMode ? money(item.unitPrice, state.lang) : "—"}</td>{showDiscountColumn && <td>{item.discount || item.discountPrecision===6 ? money(item.discount, state.lang) + "%" : "—"}</td>}<td>{money(showGrossAmount ? gross : calculateLineAmount(item, state.calculationVersion), state.lang)}</td></tr>;
    })}</tbody>
  </table>;
}

function ItemsTable({ state, labels, items }: { state: State; labels: typeof copy.th; items: Item[] }) {
  if (state.documentType === "QUOTATION") return <QuotationItemsTable state={state} labels={labels} items={items}/>;
  const stacked=state.discountPresentation==="PRICES";
  const discount=state.showDiscount&&!stacked;
  const showGrossAmount=!state.showDiscount&&state.hiddenDiscountAmount==="GROSS";
  const showQuantity=items.some(item=>item.mode!=="TEXT"&&((item.mode??"QUANTITY")==="QUANTITY"||Boolean(item.quantityText)));
  const showUnitPrice=items.some(item=>item.mode!=="TEXT"&&(item.mode??"QUANTITY")==="QUANTITY");
  const amountWidth=showUnitPrice?22:26;
  const qtyWidth=showQuantity?(showUnitPrice?11:18):0;
  const descWidth=100-amountWidth-qtyWidth-(showUnitPrice?18:0)-(discount?13:0);
  const columns=2+Number(showQuantity)+Number(showUnitPrice)+Number(discount);
  return <table className={`doc-items payment-items${discount?"":" no-discount"}${!showUnitPrice?" direct-amount-table":""}${stacked?" stacked-discount-prices":""}`}>
    <colgroup><col style={{width:descWidth+"%"}}/>{showQuantity&&<col style={{width:qtyWidth+"%"}}/>}{showUnitPrice&&<col style={{width:"18%"}}/>}{discount&&<col style={{width:"13%"}}/>}<col style={{width:amountWidth+"%"}}/></colgroup>
    <thead><tr><th>{state.lang==="th"?"รายการ":"Item"}</th>{showQuantity&&<th>{state.lang==="th"?"จำนวน / รายละเอียด":"Qty / Details"}</th>}{showUnitPrice&&<th>{state.lang==="th"?"ราคาต่อหน่วย":"Unit Price"}</th>}{discount&&<th>{labels.perItemDiscount}</th>}<th>{state.lang==="th"?"จำนวนเงิน":"Amount"}</th></tr></thead>
    <tbody>{items.map(item=>{
      const description=<><RichTextView className="doc-item-heading" text={item.description} doc={item.richText?.description}/>{item.details&&<RichTextView className="doc-item-details" text={item.details} doc={item.richText?.details}/>}</>;
      if(item.mode==="TEXT")return <tr key={item.id} className="quotation-text-row"><td colSpan={columns} className="quotation-text-cell">{description}</td></tr>;
      const prices=quotationPricePairs(item,state.calculationVersion);
      return <tr key={item.id}><td>{description}</td>{showQuantity&&<td className={item.quantityText?"quantity-free-text":""}>{item.quantityText||((item.mode??"QUANTITY")==="QUANTITY"?`${quantity(item.qty,state.lang)} ${item.unit}`:"")}</td>}{showUnitPrice&&<td>{prices.unit?(stacked?<DocumentPricePair pair={prices.unit} lang={state.lang}/>:money(item.unitPrice,state.lang)):""}</td>}{discount&&<td>{money(item.discount,state.lang)}%</td>}<td>{stacked?<DocumentPricePair pair={prices.amount} lang={state.lang}/>:money(showGrossAmount?calculateLineGross(item,state.calculationVersion===3?3:2):calculateLineAmount(item,state.calculationVersion),state.lang)}</td></tr>;
    })}</tbody>
  </table>;
}

function DocumentClosing({ state, summary, sigSrc, labels }: { state: State; summary: Summary; sigSrc: string; labels: typeof copy.th }) {
  const appliesWithholding = state.documentType !== "QUOTATION" && state.withholdingTaxRate === 3;
  return <>
    <section className="doc-summary">
      <div><span>{labels.gross}</span><b>{money(summary.gross, state.lang)}</b></div>
      {summary.lineDiscount > 0 && <div><span>{labels.perItemDiscount}</span><b>− {money(summary.lineDiscount, state.lang)}</b></div>}
      {summary.documentDiscount > 0 && <div><span>{labels.docDiscount}</span><b>− {money(summary.documentDiscount, state.lang)}</b></div>}
      <div><span>{labels.beforeVat}</span><b>{money(summary.beforeVat, state.lang)}</b></div>
      <div className="vat"><span>{labels.vat} {state.vatRate}%</span><b>{money(summary.vat, state.lang)}</b></div>
      <div className="total"><span>{labels.total}</span><b>{money(summary.total, state.lang)} {state.currency}</b></div>
      {appliesWithholding && <>
        <div><span>{state.lang === "th" ? "หักภาษี ณ ที่จ่าย 3% (ก่อน VAT)" : "Less: withholding tax 3% (before VAT)"}</span><b>− {money(summary.withholdingTax, state.lang)}</b></div>
        <div className="amount-due"><span>{state.documentType === "RECEIPT" ? (state.lang === "th" ? "เงินรับจริงหลังหักภาษี" : "Cash Received After Withholding") : (state.lang === "th" ? "ยอดชำระหลังหักภาษี" : "Amount Due After Withholding")}</span><b>{money(summary.amountDue, state.lang)} {state.currency}</b></div>
      </>}
    </section>
    <section className="doc-notes"><div><h4>{termsLabel(state.documentType, state.lang, labels, true)}</h4><RichTextView text={state.paymentTerms} doc={state.richText?.paymentTerms}/></div><div><h4>{state.lang === "th" ? "หมายเหตุ" : "Notes"}</h4><RichTextView text={state.notes} doc={state.richText?.notes}/></div></section>
    <section className="signatures"><div>{sigSrc && <img src={sigSrc} alt="" style={signatureImageSize(state.signatureScale)}/>}<span/><strong>{state.optimaSignatoryName || labels.authorizedBy}</strong><small>{state.optimaSignatoryPosition}</small></div><div><span/><strong>{state.clientSignatoryName || labels.acceptedBy}</strong><small>{state.clientSignatoryPosition}</small></div></section>
  </>;
}

function DocumentPreview({ state, summary, sigSrc, previewZoom = "fit" }: { state: State; summary: Summary; sigSrc: string; previewZoom?: "fit" | "actual" }) {
  const t = copy[state.lang];
  const shellRef = useRef<HTMLDivElement>(null);
  const paperRef = useRef<HTMLElement>(null);
  const [scale, setScale] = useState(1);
  const [stageHeight, setStageHeight] = useState(A4_HEIGHT_PX);
  useIsomorphicLayoutEffect(() => {
    const shell = shellRef.current;
    const paper = paperRef.current;
    if (!shell || !paper) return;
    let frame = 0;
    let disposed = false;
    const update = () => {
      if (disposed) return;
      const style = window.getComputedStyle(shell);
      const availableWidth = shell.clientWidth - (Number.parseFloat(style.paddingLeft) || 0) - (Number.parseFloat(style.paddingRight) || 0);
      const nextScale = Math.min(1, Math.max(0, availableWidth) / A4_WIDTH_PX);
      const effectiveScale = previewZoom === "actual" ? 1 : nextScale;
      const nextHeight = Math.max(A4_HEIGHT_PX * effectiveScale, paper.getBoundingClientRect().height);
      setScale((prev) => (Math.abs(prev - nextScale) < 0.002 ? prev : nextScale));
      setStageHeight((prev) => (Math.abs(prev - nextHeight) < 1 ? prev : nextHeight));
    };
    const schedule = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(update);
    };
    update();
    schedule();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(shell);
    observer?.observe(paper);
    return () => { disposed = true; window.cancelAnimationFrame(frame); observer?.disconnect(); };
  }, [previewZoom]);
  return <div className="paper-shell" ref={shellRef}><div className="paper-stage" style={{ width: A4_WIDTH_PX * (previewZoom === "actual" ? 1 : scale), height: stageHeight }}><article className="paper" ref={paperRef} style={{ zoom: scale }}>
    <DocumentHeader state={state} labels={t} className="doc-header-main"/>
    <DocumentMeta state={state} labels={t}/>
    <ProgramTitle state={state}/>
    <ItemsTable state={state} labels={t} items={state.items}/>
    <DocumentClosing state={state} summary={summary} sigSrc={sigSrc} labels={t}/>
    <footer>{state.companySnapshot?.nameEn??defaultCompanySettings.nameEn} <span>{state.documentNo || "—"}</span></footer>
  </article><table className="paginated-paper" data-document-type={state.documentType}><thead className="print-running-header"><tr><td><DocumentHeader state={state} labels={t} className="doc-header-page"/></td></tr></thead><tbody><tr><td className="print-flow-content"><DocumentMeta state={state} labels={t}/><ProgramTitle state={state}/><ItemsTable state={state} labels={t} items={state.items}/><DocumentClosing state={state} summary={summary} sigSrc={sigSrc} labels={t}/><footer>{state.companySnapshot?.nameEn??defaultCompanySettings.nameEn} <span>{state.documentNo || "—"}</span></footer></td></tr></tbody></table></div></div>;
}
