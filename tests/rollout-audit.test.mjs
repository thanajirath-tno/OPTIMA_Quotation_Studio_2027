import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import {
  calculateLineAmount,
  calculateLineGross,
  calculatePricing,
  reverseDiscountPercent,
  roundMoney,
} from "../lib/pricing.ts";
import {
  blankPricingValues,
  pricingDraftFromValues,
  pricingValuesFromQuotation,
} from "../lib/pricing-calculator-state.ts";
import { paymentSummary } from "../lib/reconciliation.ts";
import { blankWht, whtTotals } from "../lib/withholding.ts";
import { createWhtPdf, thaiBaht } from "../lib/withholding-pdf.ts";
import { withholdingAssets } from "../lib/withholding-assets.ts";
import { defaultCompanySettings, validCompanySettings } from "../lib/settings.ts";
import {
  composeDocumentNumber,
  documentNumberSuffix,
  documentPrefix,
  documentYearMonth,
  validDocumentNumber,
} from "../lib/document-number.ts";

test("Roll-out audit: v3 pricing, VAT Exclude/Include, WHT 3%, complimentary items, and reverse discount parity", () => {
  // 1. Reverse discount -> calculateLineAmount exact satang parity (including awkward repeating decimals)
  for (const [unitPrice, netUnit] of [
    [10000, 8500],
    [15000, 10000],
    [3333.33, 2500.01],
    [99999.99, 66666.66],
    [1250.5, 1111.11],
  ]) {
    const discount = reverseDiscountPercent(unitPrice, netUnit);
    const item = { mode: "QUANTITY", qty: 3, unitPrice, discount, discountPrecision: 6, netUnitPrice: netUnit };
    assert.equal(calculateLineAmount({ ...item, qty: 1 }, 3), netUnit);
    assert.equal(calculateLineAmount(item, 3), roundMoney(netUnit * 3));
  }

  // 2. VAT EXCLUDE + document discount + complimentary items + 3% WHT on Invoice/Receipt
  const invoiceSummary = calculatePricing({
    documentType: "INVOICE",
    calculationVersion: 3,
    priceMode: "EXCLUDE",
    vatRate: 7,
    documentDiscount: 500,
    withholdingTaxRate: 3,
    items: [
      { mode: "QUANTITY", qty: 2, unitPrice: 12500, discount: 10 }, // gross 25000, net 22500
      { mode: "AMOUNT", amount: 3000.5, discount: 0 }, // gross 3000.5, net 3000.5
      { mode: "TEXT", description: "Header note", amount: 99999 }, // excluded
    ],
  });
  assert.equal(invoiceSummary.gross, 28000.5);
  assert.equal(invoiceSummary.lineDiscount, 2500);
  assert.equal(invoiceSummary.documentDiscount, 500);
  assert.equal(invoiceSummary.beforeVat, 25000.5);
  assert.equal(invoiceSummary.vat, 1750.04); // 25000.5 * 0.07 = 1750.035 -> 1750.04
  assert.equal(invoiceSummary.total, 26750.54);
  assert.equal(invoiceSummary.withholdingTax, 750.02); // 25000.5 * 0.03 = 750.015 -> 750.02
  assert.equal(invoiceSummary.amountDue, 26000.52); // 26750.54 - 750.02

  // 3. VAT INCLUDE + complimentary items on Quotation (WHT must be 0 on Quotations)
  const quoteSummary = calculatePricing({
    documentType: "QUOTATION",
    calculationVersion: 3,
    priceMode: "INCLUDE",
    vatRate: 7,
    documentDiscount: 0,
    withholdingTaxRate: 3,
    items: [
      { mode: "QUANTITY", qty: 1, unitPrice: 10700, discount: 0 },
      { mode: "QUANTITY", qty: 1, unitPrice: 5000, discount: 0, amountDisplay: "OFFERED" },
      { mode: "QUANTITY", qty: 2, unitPrice: 2500, discount: 0, amountDisplay: "INCLUDED" },
    ],
  });
  assert.equal(quoteSummary.gross, 10700);
  assert.equal(quoteSummary.total, 10700);
  assert.equal(quoteSummary.beforeVat, 10000);
  assert.equal(quoteSummary.vat, 700);
  assert.equal(quoteSummary.withholdingTax, 0);
  assert.equal(quoteSummary.amountDue, 10700);

  // 4. Document discount exceeding net subtotal caps cleanly at 0 (no negative totals)
  const capped = calculatePricing({
    documentType: "QUOTATION",
    calculationVersion: 3,
    priceMode: "EXCLUDE",
    vatRate: 7,
    documentDiscount: 99999,
    items: [{ mode: "AMOUNT", amount: 1000 }],
  });
  assert.equal(capped.beforeVat, 0);
  assert.equal(capped.vat, 0);
  assert.equal(capped.total, 0);
  assert.equal(capped.documentDiscount, 1000);

  // 5. Floating-point subtotal edge case (0.1 + 0.2) in Pricing Calculator -> Quotation roundtrip
  const values = {
    ...blankPricingValues(),
    clientCompany: "Float Audit Co., Ltd.",
    prepUnits: 1,
    prepRate: 100.1,
    days: 1,
    deliveryRate: 200.2,
    participants: 0,
    materialRate: 0,
    vatRate: 7,
    priceMode: "EXCLUDE",
  };
  const draft = pricingDraftFromValues(values, "th");
  const summary = calculatePricing({ ...draft, documentType: "QUOTATION", calculationVersion: 3 });
  assert.equal(summary.beforeVat, 300.3);
  assert.equal(summary.vat, 21.02);
  assert.equal(summary.total, 321.32);
  const reimported = pricingValuesFromQuotation({
    clientCompany: draft.clientCompany,
    currency: draft.currency,
    vatRate: draft.vatRate,
    priceMode: draft.priceMode,
    documentDiscount: draft.documentDiscount,
    calculationVersion: 3,
    items: draft.items,
  });
  assert.equal(reimported.unmappedItems, 0);
  assert.equal(calculateLineGross({ qty: 1.5, unitPrice: 33.33 }, 3), 50);
  assert.equal(calculateLineGross({ qty: 3, unitPrice: 33.34 }, 3), 100.02);
});

test("Roll-out audit: Invoice + multi-installment Receipt reconciliation with 3% WHT", () => {
  const invoicePayload = {
    documentType: "INVOICE",
    calculationVersion: 3,
    priceMode: "EXCLUDE",
    vatRate: 7,
    withholdingTaxRate: 3,
    items: [{ mode: "AMOUNT", amount: 50000 }],
  };
  const invTotals = calculatePricing(invoicePayload);
  const invoiceRow = {
    id: "inv-1",
    documentNo: "IN-202612-001",
    documentType: "INVOICE",
    clientCompany: "Audit Client",
    currency: "THB",
    totalMinor: Math.round(invTotals.total * 100), // 5350000
    status: "ISSUED",
    payload: JSON.stringify(invoicePayload),
  };

  // Two receipts settling 50% each with 3% WHT (cash = 26,000 + WHT = 750 each = 26,750 x 2 = 53,500)
  const makeReceipt = (id, no, amount, status = "PAID") => {
    const payload = {
      documentType: "RECEIPT",
      calculationVersion: 3,
      priceMode: "EXCLUDE",
      vatRate: 7,
      withholdingTaxRate: 3,
      relatedInvoiceNo: "IN-202612-001",
      items: [{ mode: "AMOUNT", amount }],
    };
    const totals = calculatePricing(payload);
    return {
      id,
      documentNo: no,
      documentType: "RECEIPT",
      clientCompany: "Audit Client",
      currency: "THB",
      totalMinor: Math.round(totals.total * 100),
      status,
      payload: JSON.stringify(payload),
    };
  };

  const partial = paymentSummary(invoiceRow, [makeReceipt("rc-1", "RC-202612-001", 25000)]);
  assert.equal(partial.status, "PARTIAL");
  assert.equal(partial.cashReceivedMinor, 2600000);
  assert.equal(partial.withholdingMinor, 75000);
  assert.equal(partial.outstandingMinor, 2675000);
  assert.equal(partial.excessMinor, 0);

  const paid = paymentSummary(invoiceRow, [
    makeReceipt("rc-1", "RC-202612-001", 25000),
    makeReceipt("rc-2", "RC-202612-002", 25000),
  ]);
  assert.equal(paid.status, "PAID");
  assert.equal(paid.cashReceivedMinor, 5200000);
  assert.equal(paid.withholdingMinor, 150000);
  assert.equal(paid.settledTotalMinor, 5350000);
  assert.equal(paid.outstandingMinor, 0);
  assert.equal(paid.warnings.length, 0);
});

test("Roll-out audit: Thai Baht spelling, 50 Tawi PDF rendering, and static print assets", async () => {
  // Static print & PDF assets must exist and be non-empty
  for (const rel of [
    "public/assets/optima-logo.png",
    "public/assets/quotation-studio/horizontal.webp",
    "public/assets/quotation-studio/login-stacked.webp",
    "public/assets/wht/form.pdf",
    "public/assets/wht/noto-thai.ttf",
    "public/assets/wht/noto-latin.ttf",
  ]) {
    const full = path.join(process.cwd(), rel);
    assert.ok(fs.existsSync(full), `Missing asset: ${rel}`);
    assert.ok(fs.statSync(full).size > 1000, `Asset unexpectedly empty: ${rel}`);
  }

  // Thai Baht edge cases
  assert.equal(thaiBaht(0), "ศูนย์บาทถ้วน");
  assert.equal(thaiBaht(100), "หนึ่งบาทถ้วน");
  assert.equal(thaiBaht(101), "หนึ่งบาทหนึ่งสตางค์");
  assert.equal(thaiBaht(1100), "สิบเอ็ดบาทถ้วน");
  assert.equal(thaiBaht(2100), "ยี่สิบเอ็ดบาทถ้วน");
  assert.equal(thaiBaht(10100), "หนึ่งร้อยเอ็ดบาทถ้วน");
  assert.equal(thaiBaht(100000100), "หนึ่งล้านเอ็ดบาทถ้วน");
  assert.equal(thaiBaht(100001100), "หนึ่งล้านสิบเอ็ดบาทถ้วน");
  assert.equal(thaiBaht(100002100), "หนึ่งล้านยี่สิบเอ็ดบาทถ้วน");

  // Full 50 Tawi official PDF generation (with 3 payment lines -> 3 copies + 3 annex pages = 6 A4 pages)
  const wht = blankWht("OUTGOING", defaultCompanySettings);
  wht.status = "ISSUED";
  wht.number = "WHT-202612-00001";
  wht.issueDate = "2026-12-04";
  wht.form = "PND53";
  wht.paymentConfirmed = true;
  wht.accountingNote = "ตรวจสอบอัตรา 3% ตามมาตรา 3 เตรสแล้ว";
  wht.payee = {
    kind: "COMPANY",
    name: "บริษัท ทดสอบบริการฝึกอบรมและที่ปรึกษา จำกัด",
    taxId: "0105562015900",
    address: "123 อาคารทดสอบ ชั้น 15 ถนนสุขุมวิท แขวงคลองตันเหนือ เขตวัฒนา กรุงเทพมหานคร 10110",
  };
  wht.lines = [
    { description: "ค่าวิทยากรอบรม Leadership รอบที่ 1", paymentDate: "2026-12-01", category: "5", mode: "DEDUCT", amount: 15000, rate: 3, manual: false, manualTax: 0 },
    { description: "ค่าวิทยากรอบรม Leadership รอบที่ 2", paymentDate: "2026-12-02", category: "5", mode: "DEDUCT", amount: 12500.5, rate: 3, manual: false, manualTax: 0 },
    { description: "ค่าจัดทำเอกสารหลักสูตร (Gross-up)", paymentDate: "2026-12-03", category: "5", mode: "GROSS_UP", amount: 9700, rate: 3, manual: false, manualTax: 0 },
  ];
  const sums = whtTotals(wht.lines);
  assert.equal(sums.base, 3750050); // 15000 + 12500.5 + 10000 = 37500.50
  assert.equal(sums.tax, 112502); // 450 + 375.02 + 300 = 1125.02

  const pdfBytes = await createWhtPdf(wht, await withholdingAssets("http://localhost:3000"));
  assert.equal(Buffer.from(pdfBytes.slice(0, 5)).toString("ascii"), "%PDF-");
  const parsed = await PDFDocument.load(pdfBytes);
  assert.equal(parsed.getPageCount(), 6); // 3 official copies + 3 annex pages
  assert.equal(parsed.getForm().getFields().length, 0); // Flattened, zero interactive widgets
});

test("Roll-out audit: CSS print isolation and reduced-motion transition guards", () => {
  const globalsCss = fs.readFileSync(path.join(process.cwd(), "app/globals.css"), "utf8");
  const brandCss = fs.readFileSync(path.join(process.cwd(), "app/studio-brand.css"), "utf8");

  // Print safety: animations disabled, persistent views & ribbon hidden, all paginated running headers protected
  assert.match(globalsCss, /@media print\s*\{[\s\S]*animation:\s*none\s*!important;\s*transition:\s*none\s*!important;/);
  assert.match(globalsCss, /\.workspace-persistent-view[\s\S]*display:\s*none\s*!important/);
  assert.match(globalsCss, /\.workspace-ribbon\s*\{\s*display:\s*none\s*!important;/);
  assert.match(globalsCss, /html\[data-pdf-mode="paginate"\]\s+\.paginated-paper\s*>\s*\.print-running-header\s*\{\s*break-inside:\s*avoid;/);

  // Smooth transitions + reduced-motion respect
  assert.match(globalsCss, /@keyframes workspace-view-in/);
  assert.match(globalsCss, /@keyframes optima-panel-in/);
  assert.match(globalsCss, /@keyframes optima-modal-in/);
  assert.match(globalsCss, /@media screen and \(prefers-reduced-motion: reduce\)/);
  assert.match(brandCss, /@keyframes qs-card-in/);
  assert.match(brandCss, /@media screen and \(prefers-reduced-motion: reduce\)/);

  // Settings action spacing & header user info visibility beside digital clock
  assert.match(globalsCss, /\.settings-actions\s*\{[^}]*margin-top:\s*22px/);
  assert.match(globalsCss, /\.app-ribbon-account\s*\{[^}]*border-left:/);
  assert.match(globalsCss, /@media \(max-width: 1260px\)[\s\S]*\.app-ribbon-account > span\s*\{\s*display:\s*flex;/);
});

test("Document numbering uses QT/IN/RE-YYMM-[number] while preserving legacy suffix parsing", () => {
  assert.equal(documentPrefix("QUOTATION"), "QT");
  assert.equal(documentPrefix("INVOICE"), "IN");
  assert.equal(documentPrefix("RECEIPT"), "RE");
  assert.equal(documentYearMonth("2026-12-04"), "2612");
  assert.equal(documentYearMonth("2026-01-15"), "2601");

  assert.equal(composeDocumentNumber("QUOTATION", "2026-12-04", "001"), "QT-2612-001");
  assert.equal(composeDocumentNumber("INVOICE", "2026-12-04", "042"), "IN-2612-042");
  assert.equal(composeDocumentNumber("RECEIPT", "2026-12-04", "108"), "RE-2612-108");

  assert.equal(validDocumentNumber("QT-2612-001", "QUOTATION", "2026-12-04"), true);
  assert.equal(validDocumentNumber("IN-2612-042", "INVOICE", "2026-12-04"), true);
  assert.equal(validDocumentNumber("RE-2612-108", "RECEIPT", "2026-12-04"), true);

  // Rejects legacy 6-digit YYYYMM on newly composed/validated numbers and mismatched prefix/month
  assert.equal(validDocumentNumber("QT-202612-001", "QUOTATION", "2026-12-04"), false);
  assert.equal(validDocumentNumber("QT-2612-001", "INVOICE", "2026-12-04"), false);
  assert.equal(validDocumentNumber("RE-2611-001", "RECEIPT", "2026-12-04"), false);

  // Suffix extraction continues to parse both new YYMM and legacy YYYYMM numbers cleanly
  assert.equal(documentNumberSuffix("QT-2612-007", "QUOTATION", "2026-12-04"), "007");
  assert.equal(documentNumberSuffix("IN-2612-120", "INVOICE", "2026-12-04"), "120");
  assert.equal(documentNumberSuffix("RE-2612-05", "RECEIPT", "2026-12-04"), "05");
  assert.equal(documentNumberSuffix("QT-202612-007", "QUOTATION", "2026-12-04"), "007");
});

test("Company settings accept optional default signatureKey UUID and reject malformed keys", () => {
  assert.equal(validCompanySettings(defaultCompanySettings), true);
  assert.equal(validCompanySettings({ ...defaultCompanySettings, signatureKey: "" }), true);
  assert.equal(
    validCompanySettings({
      ...defaultCompanySettings,
      signatureKey: "123e4567-e89b-12d3-a456-426614174000",
    }),
    true,
  );
  assert.equal(
    validCompanySettings({
      ...defaultCompanySettings,
      signatureKey: "../traversal.png",
    }),
    false,
  );
  assert.equal(
    validCompanySettings({
      ...defaultCompanySettings,
      signatureKey: "NOT-A-UUID",
    }),
    false,
  );
  assert.equal(
    validCompanySettings({
      ...defaultCompanySettings,
      signatureKey: 12345,
    }),
    false,
  );
});
