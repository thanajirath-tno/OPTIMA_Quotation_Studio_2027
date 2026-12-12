import { PDFDocument, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import {
  calculateLineAmount,
  calculateLineGross,
  calculatePricing,
  complimentaryLabel,
  isComplimentary,
  type PricingItem,
} from "./pricing";
import { quotationPricePairs } from "./quotation-price-display";
import { defaultCompanySettings, type CompanySettings } from "./settings";
import { secondaryDocumentDate } from "./payment-workflow";
import { signatureScale } from "./signature-size";

export type DocumentPdfItem = PricingItem & {
  id?: string;
  description?: string;
  details?: string;
  unit?: string;
  quantityText?: string;
};

export type DocumentPdfPayload = {
  lang?: "th" | "en";
  documentType?: "QUOTATION" | "INVOICE" | "RECEIPT";
  documentNo?: string;
  issueDate?: string;
  validUntil?: string;
  dueDate?: string;
  paymentDate?: string;
  currency?: string;
  cancelled?: boolean;
  calculationVersion?: number;
  priceMode?: "EXCLUDE" | "INCLUDE";
  vatRate?: number;
  documentDiscount?: number;
  withholdingTaxRate?: 0 | 3;
  showDiscount?: boolean;
  hiddenDiscountAmount?: "GROSS" | "NET";
  discountPresentation?: "PERCENT" | "PRICES";
  showProgramTitle?: boolean;
  programTitle?: string;
  companySnapshot?: Partial<CompanySettings>;
  clientCompany?: string;
  clientBranch?: string;
  clientAddress?: string;
  clientTaxId?: string;
  contactName?: string;
  contactPhone?: string;
  contactEmail?: string;
  projectCode?: string;
  clientPo?: string;
  issuerName?: string;
  issuerPosition?: string;
  issuerPhone?: string;
  issuerEmail?: string;
  paymentMethod?: string;
  paymentReference?: string;
  relatedInvoiceNo?: string;
  relatedQuotationNo?: string;
  paymentTerms?: string;
  notes?: string;
  optimaSignatoryName?: string;
  optimaSignatoryPosition?: string;
  clientSignatoryName?: string;
  clientSignatoryPosition?: string;
  signatureScale?: number;
  items?: DocumentPdfItem[];
};

export type DocumentPdfAssets = {
  thaiFont: Uint8Array;
  latinFont: Uint8Array;
  logoPng?: Uint8Array;
  signatureImage?: { bytes: Uint8Array; mime: "image/png" | "image/jpeg" };
};

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const MARGIN_X = 32;
const MARGIN_TOP = 30;
const MARGIN_BOTTOM = 36;
const CONTENT_WIDTH = A4_WIDTH - MARGIN_X * 2;

const COLOR_BLUE = rgb(0.122, 0.263, 0.592);
const COLOR_NAVY = rgb(0.118, 0.227, 0.431);
const COLOR_CRIMSON = rgb(0.835, 0.11, 0.345);
const COLOR_TEXT = rgb(0.18, 0.227, 0.388);
const COLOR_MUTED = rgb(0.373, 0.404, 0.518);
const COLOR_LINE = rgb(0.867, 0.886, 0.933);
const COLOR_TINT = rgb(0.957, 0.965, 0.984);
const COLOR_WHITE = rgb(1, 1, 1);

const MONEY_FORMAT = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function formatMoney(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return MONEY_FORMAT.format(safe);
}

function formatQty(value: number | undefined): string {
  const n = Number(value) || 0;
  return Number.isInteger(n)
    ? String(n)
    : n.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

function formatDate(value: string | undefined, lang: "th" | "en"): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "—";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return raw;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime())) return raw;
  try {
    return new Intl.DateTimeFormat(lang === "th" ? "th-TH" : "en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    }).format(date);
  } catch {
    return raw;
  }
}

function cleanText(value: unknown, maxLen = 4000): string {
  return String(value ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .slice(0, maxLen);
}

function typeLabel(type: "QUOTATION" | "INVOICE" | "RECEIPT", lang: "th" | "en"): string {
  if (lang === "th") {
    return type === "INVOICE"
      ? "ใบแจ้งหนี้"
      : type === "RECEIPT"
        ? "ใบเสร็จรับเงิน"
        : "ใบเสนอราคา";
  }
  return type === "INVOICE" ? "INVOICE" : type === "RECEIPT" ? "RECEIPT" : "QUOTATION";
}

function secondaryDateLabel(type: "QUOTATION" | "INVOICE" | "RECEIPT", lang: "th" | "en"): string {
  if (lang === "th") {
    return type === "INVOICE"
      ? "ครบกำหนดชำระ"
      : type === "RECEIPT"
        ? "วันที่รับชำระ"
        : "ใช้ได้ถึงวันที่";
  }
  return type === "INVOICE" ? "Due Date" : type === "RECEIPT" ? "Payment Date" : "Valid Until";
}

function termsHeading(type: "QUOTATION" | "INVOICE" | "RECEIPT", lang: "th" | "en"): string {
  if (type === "INVOICE") {
    return lang === "th" ? "รายละเอียดงวด / เงื่อนไขเรียกเก็บ" : "Billing Details / Payment Terms";
  }
  if (type === "RECEIPT") {
    return lang === "th" ? "รายละเอียดการรับชำระ" : "Payment Details";
  }
  return lang === "th" ? "เงื่อนไขการชำระเงิน" : "Payment Terms";
}

type FontHelpers = {
  thai: PDFFont;
  latin: PDFFont;
  width: (text: string, size: number) => number;
  wrap: (text: string, maxWidth: number, size: number) => string[];
  draw: (
    page: PDFPage,
    text: string,
    x: number,
    y: number,
    size: number,
    color?: ReturnType<typeof rgb>,
    bold?: boolean,
  ) => void;
  drawRight: (
    page: PDFPage,
    text: string,
    rightX: number,
    y: number,
    size: number,
    color?: ReturnType<typeof rgb>,
    bold?: boolean,
  ) => void;
  drawCenter: (
    page: PDFPage,
    text: string,
    centerX: number,
    y: number,
    size: number,
    color?: ReturnType<typeof rgb>,
    bold?: boolean,
  ) => void;
};

async function createFontHelpers(doc: PDFDocument, assets: DocumentPdfAssets): Promise<FontHelpers> {
  doc.registerFontkit(fontkit);
  const thai = await doc.embedFont(assets.thaiFont, { subset: true });
  const latin = await doc.embedFont(assets.latinFont, { subset: true });
  const thaiCharset = new Set(thai.getCharacterSet());
  const latinCharset = new Set(latin.getCharacterSet());
  const segmenter = new Intl.Segmenter("th", { granularity: "grapheme" });

  const sanitizeGlyphs = (input: string): string => {
    let out = "";
    for (const ch of input) {
      const cp = ch.codePointAt(0);
      if (cp === undefined) continue;
      if (thaiCharset.has(cp) || latinCharset.has(cp)) {
        out += ch;
      } else if (ch === "−" || ch === "–" || ch === "—") {
        out += "-";
      } else if (ch === "•" || ch === "·") {
        out += latinCharset.has(0x00b7) ? "·" : "-";
      } else if (ch === "\t") {
        out += "  ";
      } else if (cp >= 0x20) {
        out += " ";
      }
    }
    return out;
  };

  const runs = (raw: string): Array<{ font: PDFFont; text: string }> => {
    const safe = sanitizeGlyphs(raw);
    const out: Array<{ font: PDFFont; text: string }> = [];
    for (const ch of safe) {
      const cp = ch.codePointAt(0)!;
      const font = thaiCharset.has(cp) ? thai : latin;
      const last = out.at(-1);
      if (last && last.font === font) {
        last.text += ch;
      } else {
        out.push({ font, text: ch });
      }
    }
    return out;
  };

  const width = (text: string, size: number): number =>
    runs(text).reduce((sum, run) => sum + run.font.widthOfTextAtSize(run.text, size), 0);

  const wrap = (text: string, maxWidth: number, size: number): string[] => {
    const lines: string[] = [];
    const safeWidth = Math.max(24, maxWidth);
    const paragraphs = cleanText(text).split("\n");
    for (const para of paragraphs) {
      if (!para.trim()) {
        lines.push("");
        continue;
      }
      let current = "";
      for (const seg of segmenter.segment(para)) {
        const piece = seg.segment;
        if (current && width(current + piece, size) > safeWidth) {
          const lastSpace = current.lastIndexOf(" ");
          if (lastSpace > 0 && lastSpace >= current.length - 18) {
            lines.push(current.slice(0, lastSpace).trimEnd());
            current = current.slice(lastSpace + 1) + piece;
          } else {
            lines.push(current);
            current = piece.trimStart();
          }
        } else {
          current += piece;
        }
      }
      lines.push(current);
    }
    return lines.length ? lines : [""];
  };

  const draw = (
    page: PDFPage,
    text: string,
    x: number,
    y: number,
    size: number,
    color = COLOR_TEXT,
    bold = false,
  ) => {
    let cursor = x;
    for (const run of runs(text)) {
      page.drawText(run.text, { x: cursor, y, size, font: run.font, color });
      if (bold) {
        page.drawText(run.text, { x: cursor + 0.28, y, size, font: run.font, color });
      }
      cursor += run.font.widthOfTextAtSize(run.text, size);
    }
  };

  const drawRight = (
    page: PDFPage,
    text: string,
    rightX: number,
    y: number,
    size: number,
    color = COLOR_TEXT,
    bold = false,
  ) => {
    const w = width(text, size);
    draw(page, text, rightX - w, y, size, color, bold);
  };

  const drawCenter = (
    page: PDFPage,
    text: string,
    centerX: number,
    y: number,
    size: number,
    color = COLOR_TEXT,
    bold = false,
  ) => {
    const w = width(text, size);
    draw(page, text, centerX - w / 2, y, size, color, bold);
  };

  return { thai, latin, width, wrap, draw, drawRight, drawCenter };
}

type RenderResult = {
  doc: PDFDocument;
  usedHeight: number;
};

async function renderDocument(
  payload: DocumentPdfPayload,
  assets: DocumentPdfAssets,
  options: { pageHeight: number; paginate: boolean },
): Promise<RenderResult> {
  const doc = await PDFDocument.create();
  const fonts = await createFontHelpers(doc, assets);

  let logoImage: PDFImage | null = null;
  if (assets.logoPng && assets.logoPng.byteLength > 0) {
    try {
      logoImage = await doc.embedPng(assets.logoPng);
    } catch {
      logoImage = null;
    }
  }

  let sigImage: PDFImage | null = null;
  if (assets.signatureImage && assets.signatureImage.bytes.byteLength > 0) {
    try {
      sigImage =
        assets.signatureImage.mime === "image/png"
          ? await doc.embedPng(assets.signatureImage.bytes)
          : await doc.embedJpg(assets.signatureImage.bytes);
    } catch {
      sigImage = null;
    }
  }

  const lang: "th" | "en" = payload.lang === "en" ? "en" : "th";
  const documentType: "QUOTATION" | "INVOICE" | "RECEIPT" =
    payload.documentType === "INVOICE" || payload.documentType === "RECEIPT"
      ? payload.documentType
      : "QUOTATION";
  const company: CompanySettings = {
    ...defaultCompanySettings,
    ...(payload.companySnapshot ?? {}),
  };
  const currency = cleanText(payload.currency || "THB", 12) || "THB";
  const documentNo = cleanText(payload.documentNo || "—", 80) || "—";
  const items: DocumentPdfItem[] = Array.isArray(payload.items) ? payload.items : [];
  const calcVersion = payload.calculationVersion ?? 3;
  const priceMode = payload.priceMode === "INCLUDE" ? "INCLUDE" : "EXCLUDE";
  const vatRate = Number.isFinite(Number(payload.vatRate)) ? Number(payload.vatRate) : 7;
  const withholdingTaxRate = payload.withholdingTaxRate === 3 ? 3 : 0;
  const showDiscount = payload.showDiscount ?? documentType === "QUOTATION";
  const stacked = payload.discountPresentation === "PRICES";
  const showDiscountColumn = showDiscount && !stacked;
  const showGrossAmount = !showDiscount && payload.hiddenDiscountAmount === "GROSS";
  const summary = calculatePricing({
    items,
    priceMode,
    vatRate,
    documentDiscount: Number(payload.documentDiscount) || 0,
    documentType,
    withholdingTaxRate,
    calculationVersion: calcVersion,
  });

  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = 0;

  const drawHeader = (target: PDFPage): number => {
    const topY = options.pageHeight - MARGIN_TOP;
    target.drawRectangle({ x: MARGIN_X, y: topY + 6, width: CONTENT_WIDTH * 0.48, height: 3, color: COLOR_BLUE });
    target.drawRectangle({ x: MARGIN_X + CONTENT_WIDTH * 0.48, y: topY + 6, width: CONTENT_WIDTH * 0.24, height: 3, color: rgb(0.42, 0.165, 0.447) });
    target.drawRectangle({ x: MARGIN_X + CONTENT_WIDTH * 0.72, y: topY + 6, width: CONTENT_WIDTH * 0.28, height: 3, color: COLOR_CRIMSON });

    let leftTextX = MARGIN_X;
    if (logoImage) {
      const logoH = 38;
      const logoW = Math.min(72, (logoImage.width / Math.max(1, logoImage.height)) * logoH);
      target.drawImage(logoImage, {
        x: MARGIN_X,
        y: topY - logoH - 4,
        width: logoW,
        height: logoH,
      });
      leftTextX = MARGIN_X + logoW + 10;
    }

    const companyName = lang === "th" ? company.nameTh : company.nameEn;
    const companyAddr = lang === "th" ? company.addressTh : company.addressEn;
    const taxPrefix = lang === "th" ? "สำนักงานใหญ่ · เลขประจำตัวผู้เสียภาษี: " : "Head Office · Tax ID: ";
    const telPrefix = lang === "th" ? "โทร. " : "Tel: ";

    const leftMaxW = 310 - (leftTextX - MARGIN_X);
    let leftY = topY - 11;
    fonts.draw(target, companyName, leftTextX, leftY, 10.5, COLOR_NAVY, true);
    leftY -= 12;
    const infoLines = [
      `${taxPrefix}${company.taxId}`,
      ...cleanText(companyAddr, 500).split("\n").filter(Boolean),
      `${telPrefix}${company.phone}`,
    ];
    for (const rawLine of infoLines) {
      for (const wrapped of fonts.wrap(rawLine, leftMaxW, 7.6)) {
        fonts.draw(target, wrapped, leftTextX, leftY, 7.6, COLOR_MUTED);
        leftY -= 10;
      }
    }

    const rightX = MARGIN_X + CONTENT_WIDTH;
    const titleStr = typeLabel(documentType, lang);
    fonts.drawRight(target, titleStr, rightX, topY - 15, 16, COLOR_CRIMSON, true);
    fonts.drawRight(target, documentNo, rightX, topY - 31, 10, COLOR_NAVY, true);
    if (payload.cancelled) {
      fonts.drawRight(target, "CANCELLED / ยกเลิก", rightX, topY - 45, 9, COLOR_CRIMSON, true);
    }

    const bottomHeaderY = Math.min(leftY, topY - 54) - 4;
    target.drawLine({
      start: { x: MARGIN_X, y: bottomHeaderY },
      end: { x: MARGIN_X + CONTENT_WIDTH, y: bottomHeaderY },
      thickness: 0.9,
      color: COLOR_LINE,
    });
    return bottomHeaderY - 10;
  };

  const startNewPage = () => {
    page = doc.addPage([A4_WIDTH, options.pageHeight]);
    pages.push(page);
    y = drawHeader(page);
  };

  const ensureSpace = (needed: number) => {
    if (!options.paginate) return;
    if (y - needed < MARGIN_BOTTOM) {
      startNewPage();
    }
  };

  startNewPage();

  const metaPadding = 10;
  const colGap = 16;
  const leftColW = CONTENT_WIDTH * 0.52 - metaPadding - colGap / 2;
  const rightColX = MARGIN_X + CONTENT_WIDTH * 0.52 + colGap / 2;
  const rightLabelW = 86;
  const rightValW = CONTENT_WIDTH * 0.48 - metaPadding - colGap / 2 - rightLabelW;

  const customerLabel = lang === "th" ? "ลูกค้า" : "Customer";
  const clientCompany = cleanText(payload.clientCompany || "—", 300) || "—";
  const clientLines: string[] = [];
  if (payload.clientBranch?.trim()) clientLines.push(cleanText(payload.clientBranch.trim(), 200));
  clientLines.push(cleanText(payload.clientAddress?.trim() || "—", 600));
  if (payload.clientTaxId?.trim()) {
    clientLines.push(
      `${lang === "th" ? "เลขประจำตัวผู้เสียภาษี" : "Tax ID"}: ${cleanText(payload.clientTaxId.trim(), 60)}`,
    );
  }
  const attnParts = [
    payload.contactName?.trim()
      ? `${lang === "th" ? "เรียน " : "Attn: "}${cleanText(payload.contactName.trim(), 160)}`
      : "",
    payload.contactPhone?.trim() ? cleanText(payload.contactPhone.trim(), 80) : "",
  ].filter(Boolean);
  if (attnParts.length) clientLines.push(attnParts.join(" · "));
  if (payload.contactEmail?.trim()) clientLines.push(cleanText(payload.contactEmail.trim(), 160));

  const wrappedClientTitle = fonts.wrap(clientCompany, leftColW, 9.2);
  const wrappedClientBody = clientLines.flatMap((l) => fonts.wrap(l, leftColW, 8));
  const leftBoxH = 12 + wrappedClientTitle.length * 12 + wrappedClientBody.length * 10.5;

  const secondaryDate = secondaryDocumentDate({
    documentType,
    validUntil: payload.validUntil,
    dueDate: payload.dueDate,
    paymentDate: payload.paymentDate,
  });

  const metaRows: Array<{ label: string; lines: string[] }> = [
    {
      label: lang === "th" ? "วันที่ออกเอกสาร" : "Issued Date",
      lines: [formatDate(payload.issueDate, lang)],
    },
    {
      label: secondaryDateLabel(documentType, lang),
      lines: [formatDate(secondaryDate, lang)],
    },
  ];
  if (documentType !== "QUOTATION" && payload.relatedQuotationNo?.trim()) {
    metaRows.push({
      label: lang === "th" ? "อ้างอิงใบเสนอราคา" : "Quotation Ref.",
      lines: [cleanText(payload.relatedQuotationNo.trim(), 80)],
    });
  }
  if (documentType === "RECEIPT") {
    const paySub = [
      payload.paymentReference?.trim() ? cleanText(payload.paymentReference.trim(), 120) : "",
      payload.relatedInvoiceNo?.trim() ? `Invoice: ${cleanText(payload.relatedInvoiceNo.trim(), 80)}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    metaRows.push({
      label: lang === "th" ? "วิธีชำระ" : "Payment",
      lines: [cleanText(payload.paymentMethod?.trim() || "—", 120), ...(paySub ? [paySub] : [])],
    });
  }
  if (payload.projectCode?.trim()) {
    metaRows.push({
      label: lang === "th" ? "รหัสโครงการ" : "Project",
      lines: [cleanText(payload.projectCode.trim(), 80)],
    });
  }
  if (payload.clientPo?.trim()) {
    metaRows.push({
      label: lang === "th" ? "PO / อ้างอิง" : "Client PO / Ref.",
      lines: [cleanText(payload.clientPo.trim(), 80)],
    });
  }
  const issuerSub = [payload.issuerPosition, payload.issuerPhone, payload.issuerEmail]
    .map((v) => cleanText(v ?? "", 140).trim())
    .filter(Boolean);
  metaRows.push({
    label: lang === "th" ? "ผู้ออกเอกสาร" : "Issued By",
    lines: [cleanText(payload.issuerName?.trim() || "—", 160), ...issuerSub],
  });

  const wrappedMetaRows = metaRows.map((row) => ({
    label: row.label,
    wrapped: row.lines.flatMap((line, idx) =>
      fonts.wrap(line, rightValW, idx === 0 ? 8.2 : 7.4).map((text) => ({ text, sub: idx > 0 })),
    ),
  }));
  const rightBoxH = wrappedMetaRows.reduce(
    (sum, r) => sum + Math.max(12, r.wrapped.length * 10.5) + 3,
    0,
  );
  const metaH = Math.max(leftBoxH, rightBoxH) + metaPadding * 2;
  ensureSpace(metaH + 10);

  page.drawRectangle({
    x: MARGIN_X,
    y: y - metaH,
    width: CONTENT_WIDTH,
    height: metaH,
    color: COLOR_TINT,
    borderColor: COLOR_LINE,
    borderWidth: 0.6,
  });

  let ly = y - metaPadding - 8;
  fonts.draw(page, customerLabel, MARGIN_X + metaPadding, ly, 7.5, COLOR_MUTED, true);
  ly -= 12;
  for (const line of wrappedClientTitle) {
    fonts.draw(page, line, MARGIN_X + metaPadding, ly, 9.2, COLOR_NAVY, true);
    ly -= 12;
  }
  for (const line of wrappedClientBody) {
    fonts.draw(page, line, MARGIN_X + metaPadding, ly, 8, COLOR_TEXT);
    ly -= 10.5;
  }

  let ry = y - metaPadding - 9;
  for (const row of wrappedMetaRows) {
    fonts.draw(page, row.label, rightColX, ry, 7.6, COLOR_MUTED, true);
    let innerY = ry;
    for (const item of row.wrapped) {
      fonts.draw(
        page,
        item.text,
        rightColX + rightLabelW,
        innerY,
        item.sub ? 7.4 : 8.2,
        item.sub ? COLOR_MUTED : COLOR_TEXT,
      );
      innerY -= 10.5;
    }
    ry = Math.min(ry - 12, innerY) - 3;
  }

  y -= metaH + 10;

  const showProgram =
    (documentType === "QUOTATION" || Boolean(payload.showProgramTitle)) &&
    Boolean(payload.programTitle?.trim());
  if (showProgram) {
    const programLines = fonts.wrap(payload.programTitle!.trim(), CONTENT_WIDTH - 20, 9.5);
    const progH = 14 + programLines.length * 12.5 + 8;
    ensureSpace(progH + 8);
    page.drawRectangle({
      x: MARGIN_X,
      y: y - progH,
      width: 3,
      height: progH,
      color: COLOR_BLUE,
    });
    page.drawRectangle({
      x: MARGIN_X + 3,
      y: y - progH,
      width: CONTENT_WIDTH - 3,
      height: progH,
      color: rgb(0.98, 0.984, 0.996),
    });
    fonts.draw(
      page,
      lang === "th" ? "หลักสูตร / โปรแกรม" : "Course / Program",
      MARGIN_X + 10,
      y - 11,
      7.5,
      COLOR_MUTED,
      true,
    );
    let py = y - 24;
    for (const line of programLines) {
      fonts.draw(page, line, MARGIN_X + 10, py, 9.5, COLOR_NAVY, true);
      py -= 12.5;
    }
    y -= progH + 10;
  }

  type ColDef = { key: string; label: string; width: number; align: "left" | "right" | "center" };
  let columns: ColDef[];
  if (documentType === "QUOTATION") {
    columns = [
      { key: "item", label: lang === "th" ? "รายการ" : "Item", width: CONTENT_WIDTH * (showDiscountColumn ? 0.42 : 0.52), align: "left" },
      { key: "qty", label: lang === "th" ? "จำนวน" : "Qty", width: CONTENT_WIDTH * 0.12, align: "center" },
      { key: "unit", label: lang === "th" ? "ราคาต่อหน่วย" : "Unit Price", width: CONTENT_WIDTH * (showDiscountColumn ? 0.15 : 0.17), align: "right" },
      ...(showDiscountColumn
        ? [{ key: "discount", label: lang === "th" ? "ส่วนลด" : "Discount", width: CONTENT_WIDTH * 0.12, align: "right" as const }]
        : []),
      { key: "amount", label: lang === "th" ? "จำนวนเงิน" : "Amount", width: CONTENT_WIDTH * 0.19, align: "right" },
    ];
  } else {
    const showQuantity = items.some(
      (item) => item.mode !== "TEXT" && ((item.mode ?? "QUANTITY") === "QUANTITY" || Boolean(item.quantityText)),
    );
    const showUnitPrice = items.some(
      (item) => item.mode !== "TEXT" && (item.mode ?? "QUANTITY") === "QUANTITY",
    );
    const amountPct = showUnitPrice ? 0.21 : 0.24;
    const qtyPct = showQuantity ? (showUnitPrice ? 0.12 : 0.18) : 0;
    const unitPct = showUnitPrice ? 0.17 : 0;
    const discPct = showDiscountColumn ? 0.12 : 0;
    const descPct = 1 - amountPct - qtyPct - unitPct - discPct;
    columns = [
      { key: "item", label: lang === "th" ? "รายการ" : "Item", width: CONTENT_WIDTH * descPct, align: "left" },
      ...(showQuantity
        ? [{ key: "qty", label: lang === "th" ? "จำนวน / รายละเอียด" : "Qty / Details", width: CONTENT_WIDTH * qtyPct, align: "center" as const }]
        : []),
      ...(showUnitPrice
        ? [{ key: "unit", label: lang === "th" ? "ราคาต่อหน่วย" : "Unit Price", width: CONTENT_WIDTH * unitPct, align: "right" as const }]
        : []),
      ...(showDiscountColumn
        ? [{ key: "discount", label: lang === "th" ? "ส่วนลด" : "Discount", width: CONTENT_WIDTH * discPct, align: "right" as const }]
        : []),
      { key: "amount", label: lang === "th" ? "จำนวนเงิน" : "Amount", width: CONTENT_WIDTH * amountPct, align: "right" },
    ];
  }

  const drawTableHeader = () => {
    const h = 22;
    page.drawRectangle({ x: MARGIN_X, y: y - h, width: CONTENT_WIDTH, height: h, color: COLOR_NAVY });
    let cx = MARGIN_X;
    for (const col of columns) {
      if (col.align === "left") {
        fonts.draw(page, col.label, cx + 6, y - 14.5, 8.2, COLOR_WHITE, true);
      } else if (col.align === "right") {
        fonts.drawRight(page, col.label, cx + col.width - 6, y - 14.5, 8.2, COLOR_WHITE, true);
      } else {
        fonts.drawCenter(page, col.label, cx + col.width / 2, y - 14.5, 8.2, COLOR_WHITE, true);
      }
      cx += col.width;
    }
    y -= h;
  };

  ensureSpace(44);
  drawTableHeader();

  const descColW = columns[0].width - 12;

  for (const item of items) {
    const descText = cleanText(item.description ?? "", 2000).trim();
    const detailsText = cleanText(item.details ?? "", 3000).trim();
    const isTextRow = item.mode === "TEXT";
    const rowWidthForDesc = isTextRow ? CONTENT_WIDTH - 12 : descColW;
    const descLines = descText ? fonts.wrap(descText, rowWidthForDesc, 8.6) : [];
    const detailLines = detailsText ? fonts.wrap(detailsText, rowWidthForDesc, 7.6) : [];
    const textHeight = descLines.length * 11.5 + (detailLines.length ? detailLines.length * 10 + 2 : 0);
    const stackedExtra = stacked ? 10 : 0;
    const rowH = Math.max(22 + stackedExtra, textHeight + 12);

    if (options.paginate && y - rowH < MARGIN_BOTTOM) {
      startNewPage();
      drawTableHeader();
    }

    page.drawLine({
      start: { x: MARGIN_X, y: y - rowH },
      end: { x: MARGIN_X + CONTENT_WIDTH, y: y - rowH },
      thickness: 0.5,
      color: COLOR_LINE,
    });

    let ty = y - 13;
    for (const line of descLines) {
      fonts.draw(page, line, MARGIN_X + 6, ty, 8.6, COLOR_TEXT, !isTextRow);
      ty -= 11.5;
    }
    if (detailLines.length) {
      ty -= 1;
      for (const line of detailLines) {
        fonts.draw(page, line, MARGIN_X + 6, ty, 7.6, COLOR_MUTED);
        ty -= 10;
      }
    }

    if (!isTextRow) {
      let cx = MARGIN_X + columns[0].width;
      const complimentary = documentType === "QUOTATION" && isComplimentary(item);
      const quantityMode = (item.mode ?? "QUANTITY") === "QUANTITY";
      const prices = quotationPricePairs(item, calcVersion);
      const gross =
        quantityMode && calcVersion !== 3
          ? (Number(item.qty) || 0) * (Number(item.unitPrice) || 0)
          : calculateLineGross(item, calcVersion === 3 ? 3 : 2);
      const net = calculateLineAmount(item, calcVersion);

      for (const col of columns.slice(1)) {
        if (col.key === "qty") {
          const qtyStr = complimentary
            ? ""
            : documentType === "QUOTATION"
              ? quantityMode
                ? `${formatQty(item.qty)} ${cleanText(item.unit ?? "", 40)}`.trim()
                : "—"
              : cleanText(item.quantityText ?? "", 80) ||
                (quantityMode ? `${formatQty(item.qty)} ${cleanText(item.unit ?? "", 40)}`.trim() : "");
          if (qtyStr) {
            const qLines = fonts.wrap(qtyStr, col.width - 8, 8);
            let qy = y - 13;
            for (const ql of qLines.slice(0, 3)) {
              fonts.drawCenter(page, ql, cx + col.width / 2, qy, 8, COLOR_TEXT);
              qy -= 10;
            }
          }
        } else if (col.key === "unit") {
          if (!complimentary) {
            if (stacked && prices.unit) {
              if (prices.unit.discounted) {
                const fullStr = formatMoney(prices.unit.full);
                const fw = fonts.width(fullStr, 7.4);
                fonts.drawRight(page, fullStr, cx + col.width - 6, y - 12, 7.4, COLOR_MUTED);
                page.drawLine({
                  start: { x: cx + col.width - 6 - fw, y: y - 9.5 },
                  end: { x: cx + col.width - 6, y: y - 9.5 },
                  thickness: 0.6,
                  color: COLOR_MUTED,
                });
                fonts.drawRight(page, formatMoney(prices.unit.net), cx + col.width - 6, y - 22.5, 8.3, COLOR_NAVY, true);
              } else {
                fonts.drawRight(page, formatMoney(prices.unit.net), cx + col.width - 6, y - 13, 8.3, COLOR_TEXT);
              }
            } else {
              const unitStr = quantityMode ? formatMoney(Number(item.unitPrice) || 0) : "—";
              fonts.drawRight(page, unitStr, cx + col.width - 6, y - 13, 8.3, COLOR_TEXT);
            }
          }
        } else if (col.key === "discount") {
          if (!complimentary) {
            const discStr =
              item.discount || item.discountPrecision === 6
                ? `${formatMoney(Number(item.discount) || 0)}%`
                : "—";
            fonts.drawRight(page, discStr, cx + col.width - 6, y - 13, 8.2, COLOR_MUTED);
          }
        } else if (col.key === "amount") {
          if (complimentary) {
            fonts.drawRight(page, complimentaryLabel(item), cx + col.width - 6, y - 13, 8.3, COLOR_BLUE, true);
          } else if (stacked) {
            if (prices.amount.discounted) {
              const fullStr = formatMoney(prices.amount.full);
              const fw = fonts.width(fullStr, 7.4);
              fonts.drawRight(page, fullStr, cx + col.width - 6, y - 12, 7.4, COLOR_MUTED);
              page.drawLine({
                start: { x: cx + col.width - 6 - fw, y: y - 9.5 },
                end: { x: cx + col.width - 6, y: y - 9.5 },
                thickness: 0.6,
                color: COLOR_MUTED,
              });
              fonts.drawRight(page, formatMoney(prices.amount.net), cx + col.width - 6, y - 22.5, 8.4, COLOR_NAVY, true);
            } else {
              fonts.drawRight(page, formatMoney(prices.amount.net), cx + col.width - 6, y - 13, 8.4, COLOR_NAVY, true);
            }
          } else {
            fonts.drawRight(
              page,
              formatMoney(showGrossAmount ? gross : net),
              cx + col.width - 6,
              y - 13,
              8.4,
              COLOR_NAVY,
              true,
            );
          }
        }
        cx += col.width;
      }
    }

    y -= rowH;
  }

  y -= 12;

  const appliesWht = documentType !== "QUOTATION" && withholdingTaxRate === 3;
  const summaryRows: Array<{ label: string; value: string; accent?: "total" | "due" }> = [
    { label: lang === "th" ? "รวมเป็นเงิน" : "Gross Amount", value: formatMoney(summary.gross) },
  ];
  if (summary.lineDiscount > 0) {
    summaryRows.push({
      label: lang === "th" ? "ส่วนลดรายการ" : "Item Discount",
      value: `- ${formatMoney(summary.lineDiscount)}`,
    });
  }
  if (summary.documentDiscount > 0) {
    summaryRows.push({
      label: lang === "th" ? "ส่วนลดท้ายเอกสาร" : "Document Discount",
      value: `- ${formatMoney(summary.documentDiscount)}`,
    });
  }
  summaryRows.push({
    label: lang === "th" ? "ยอดก่อนภาษีมูลค่าเพิ่ม" : "Subtotal before VAT",
    value: formatMoney(summary.beforeVat),
  });
  summaryRows.push({
    label: `${lang === "th" ? "ภาษีมูลค่าเพิ่ม" : "VAT"} ${vatRate}%`,
    value: formatMoney(summary.vat),
  });
  summaryRows.push({
    label: lang === "th" ? "ยอดรวมสุทธิ" : "Grand Total",
    value: `${formatMoney(summary.total)} ${currency}`,
    accent: "total",
  });
  if (appliesWht) {
    summaryRows.push({
      label: lang === "th" ? "หักภาษี ณ ที่จ่าย 3% (ก่อน VAT)" : "Less: Withholding Tax 3% (before VAT)",
      value: `- ${formatMoney(summary.withholdingTax)}`,
    });
    summaryRows.push({
      label:
        documentType === "RECEIPT"
          ? lang === "th"
            ? "เงินรับจริงหลังหักภาษี"
            : "Cash Received After Withholding"
          : lang === "th"
            ? "ยอดชำระหลังหักภาษี"
            : "Amount Due After Withholding",
      value: `${formatMoney(summary.amountDue)} ${currency}`,
      accent: "due",
    });
  }

  const summaryBoxW = 268;
  const summaryX = MARGIN_X + CONTENT_WIDTH - summaryBoxW;
  const summaryH = summaryRows.reduce((s, r) => s + (r.accent ? 21 : 16), 8);
  ensureSpace(summaryH + 12);

  let sy = y;
  for (const row of summaryRows) {
    const rh = row.accent ? 21 : 16;
    if (row.accent === "total") {
      page.drawRectangle({ x: summaryX, y: sy - rh + 2, width: summaryBoxW, height: rh, color: COLOR_BLUE });
      fonts.draw(page, row.label, summaryX + 8, sy - 12.5, 8.8, COLOR_WHITE, true);
      fonts.drawRight(page, row.value, summaryX + summaryBoxW - 8, sy - 12.5, 9.2, COLOR_WHITE, true);
    } else if (row.accent === "due") {
      page.drawRectangle({ x: summaryX, y: sy - rh + 2, width: summaryBoxW, height: rh, color: rgb(0.992, 0.945, 0.961), borderColor: COLOR_CRIMSON, borderWidth: 0.7 });
      fonts.draw(page, row.label, summaryX + 8, sy - 12.5, 8.4, COLOR_CRIMSON, true);
      fonts.drawRight(page, row.value, summaryX + summaryBoxW - 8, sy - 12.5, 9, COLOR_CRIMSON, true);
    } else {
      fonts.draw(page, row.label, summaryX + 8, sy - 11, 8.2, COLOR_MUTED);
      fonts.drawRight(page, row.value, summaryX + summaryBoxW - 8, sy - 11, 8.4, COLOR_TEXT, true);
      page.drawLine({
        start: { x: summaryX, y: sy - rh + 1 },
        end: { x: summaryX + summaryBoxW, y: sy - rh + 1 },
        thickness: 0.4,
        color: COLOR_LINE,
      });
    }
    sy -= rh;
  }

  y = sy - 14;

  const termsText = cleanText(payload.paymentTerms ?? "", 3000).trim();
  const notesText = cleanText(payload.notes ?? "", 3000).trim();
  if (termsText || notesText) {
    const halfW = (CONTENT_WIDTH - 16) / 2;
    const termsLines = termsText ? fonts.wrap(termsText, halfW, 7.9) : ["—"];
    const notesLines = notesText ? fonts.wrap(notesText, halfW, 7.9) : ["—"];
    const blockH = 16 + Math.max(termsLines.length, notesLines.length) * 10.5 + 8;
    ensureSpace(blockH + 10);

    page.drawLine({
      start: { x: MARGIN_X, y },
      end: { x: MARGIN_X + CONTENT_WIDTH, y },
      thickness: 0.6,
      color: COLOR_LINE,
    });
    const headY = y - 13;
    fonts.draw(page, termsHeading(documentType, lang), MARGIN_X, headY, 8.3, COLOR_NAVY, true);
    fonts.draw(page, lang === "th" ? "หมายเหตุ" : "Notes", MARGIN_X + halfW + 16, headY, 8.3, COLOR_NAVY, true);

    let ty1 = headY - 12;
    for (const line of termsLines) {
      fonts.draw(page, line, MARGIN_X, ty1, 7.9, COLOR_TEXT);
      ty1 -= 10.5;
    }
    let ty2 = headY - 12;
    for (const line of notesLines) {
      fonts.draw(page, line, MARGIN_X + halfW + 16, ty2, 7.9, COLOR_TEXT);
      ty2 -= 10.5;
    }
    y = Math.min(ty1, ty2) - 14;
  }

  const sigBlockH = 92;
  ensureSpace(sigBlockH + 10);

  const sigColW = (CONTENT_WIDTH - 40) / 2;
  const leftSigCenterX = MARGIN_X + sigColW / 2;
  const rightSigCenterX = MARGIN_X + sigColW + 40 + sigColW / 2;
  const lineY = y - 54;

  if (sigImage) {
    const scaleFactor = signatureScale(payload.signatureScale) / 100;
    const maxSigH = 44 * scaleFactor;
    const maxSigW = Math.min(sigColW - 24, 150 * scaleFactor);
    const ratio = Math.min(maxSigW / Math.max(1, sigImage.width), maxSigH / Math.max(1, sigImage.height));
    const drawW = sigImage.width * ratio;
    const drawH = sigImage.height * ratio;
    page.drawImage(sigImage, {
      x: leftSigCenterX - drawW / 2,
      y: lineY + 4,
      width: drawW,
      height: drawH,
    });
  }

  page.drawLine({
    start: { x: MARGIN_X + 18, y: lineY },
    end: { x: MARGIN_X + sigColW - 18, y: lineY },
    thickness: 0.7,
    color: COLOR_MUTED,
  });
  page.drawLine({
    start: { x: MARGIN_X + sigColW + 40 + 18, y: lineY },
    end: { x: MARGIN_X + CONTENT_WIDTH - 18, y: lineY },
    thickness: 0.7,
    color: COLOR_MUTED,
  });

  const optimaName =
    cleanText(payload.optimaSignatoryName ?? "", 160).trim() ||
    (lang === "th" ? "ผู้มีอำนาจลงนาม (OPTIMA)" : "Authorized Signature (OPTIMA)");
  const optimaPos = cleanText(payload.optimaSignatoryPosition ?? "", 160).trim();
  const clientSigName =
    cleanText(payload.clientSignatoryName ?? "", 160).trim() ||
    (lang === "th" ? "ผู้อนุมัติสั่งซื้อ / ลูกค้า" : "Accepted By (Client)");
  const clientSigPos = cleanText(payload.clientSignatoryPosition ?? "", 160).trim();

  fonts.drawCenter(page, optimaName, leftSigCenterX, lineY - 13, 8.4, COLOR_NAVY, true);
  if (optimaPos) fonts.drawCenter(page, optimaPos, leftSigCenterX, lineY - 24, 7.5, COLOR_MUTED);

  fonts.drawCenter(page, clientSigName, rightSigCenterX, lineY - 13, 8.4, COLOR_NAVY, true);
  if (clientSigPos) fonts.drawCenter(page, clientSigPos, rightSigCenterX, lineY - 24, 7.5, COLOR_MUTED);

  y = lineY - 36;

  const totalPages = pages.length;
  pages.forEach((p, idx) => {
    const footerY = 18;
    p.drawLine({
      start: { x: MARGIN_X, y: footerY + 11 },
      end: { x: MARGIN_X + CONTENT_WIDTH, y: footerY + 11 },
      thickness: 0.5,
      color: COLOR_LINE,
    });
    fonts.draw(p, company.nameEn, MARGIN_X, footerY, 7.4, COLOR_MUTED);
    const rightFooter =
      totalPages > 1 ? `${documentNo} · ${idx + 1} / ${totalPages}` : documentNo;
    fonts.drawRight(p, rightFooter, MARGIN_X + CONTENT_WIDTH, footerY, 7.4, COLOR_MUTED);
  });

  doc.setTitle(`${documentNo} - ${typeLabel(documentType, lang)}`);
  doc.setAuthor(company.nameEn);
  doc.setLanguage(lang === "th" ? "th-TH" : "en-US");

  const usedHeight = options.pageHeight - y + MARGIN_BOTTOM;
  return { doc, usedHeight };
}

export async function createDocumentPdf(
  payload: DocumentPdfPayload,
  assets: DocumentPdfAssets,
  mode: "fit" | "paginate" = "paginate",
): Promise<Uint8Array> {
  if (mode === "paginate") {
    const { doc } = await renderDocument(payload, assets, {
      pageHeight: A4_HEIGHT,
      paginate: true,
    });
    return doc.save();
  }

  const virtualHeight = 2600;
  const { usedHeight } = await renderDocument(payload, assets, {
    pageHeight: virtualHeight,
    paginate: false,
  });

  if (usedHeight <= A4_HEIGHT) {
    const { doc: exact } = await renderDocument(payload, assets, {
      pageHeight: A4_HEIGHT,
      paginate: false,
    });
    return exact.save();
  }

  const tightHeight = Math.min(virtualHeight, Math.ceil(usedHeight));
  const { doc: singleTall } = await renderDocument(payload, assets, {
    pageHeight: tightHeight,
    paginate: false,
  });

  const finalDoc = await PDFDocument.create();
  const [embedded] = await finalDoc.embedPages(singleTall.getPages());
  const outPage = finalDoc.addPage([A4_WIDTH, A4_HEIGHT]);
  const scale = Math.min(1, (A4_HEIGHT - 16) / tightHeight);
  const drawW = A4_WIDTH * scale;
  const drawH = tightHeight * scale;
  outPage.drawPage(embedded, {
    x: (A4_WIDTH - drawW) / 2,
    y: A4_HEIGHT - drawH - 8,
    width: drawW,
    height: drawH,
  });

  const documentType =
    payload.documentType === "INVOICE" || payload.documentType === "RECEIPT"
      ? payload.documentType
      : "QUOTATION";
  const lang = payload.lang === "en" ? "en" : "th";
  finalDoc.setTitle(`${payload.documentNo || "Document"} - ${typeLabel(documentType, lang)}`);
  finalDoc.setAuthor(payload.companySnapshot?.nameEn || defaultCompanySettings.nameEn);
  finalDoc.setLanguage(lang === "th" ? "th-TH" : "en-US");
  return finalDoc.save();
}
