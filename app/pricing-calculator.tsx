"use client";
import {pricingCalculationItems,pricingDocumentDiscount} from "../lib/pricing-calculator-state";

import { useMemo, type ComponentProps, type Dispatch, type SetStateAction } from "react";
import { calculateLineGross, calculateLineAmount, calculatePricing, calculateDocumentDiscount } from "../lib/pricing";
import {FoldSection} from "./workspace-ui";
import NumberInput from "./number-input";
import { formatInputNumber } from "../lib/number-format";
import type { PricingValues } from "../lib/pricing-calculator-state";

const clampPercent = (value: number | null) => Math.min(100, Math.max(0, Number(value) || 0));
const nonNegative = (value: number | null) => Math.max(0, Number(value) || 0);

export default function PricingCalculator({ lang, input, setInput, unmappedItems }: { lang: "th" | "en"; input: PricingValues; setInput: Dispatch<SetStateAction<PricingValues>>; unmappedItems: number }) {

  const result = useMemo(() => {
    const rows=pricingCalculationItems(input);
    const prepGross = calculateLineGross({ qty: nonNegative(input.prepUnits), unitPrice: nonNegative(input.prepRate) }, input.calculationVersion);
    const deliveryGross = calculateLineGross({ qty: nonNegative(input.days), unitPrice: nonNegative(input.deliveryRate) }, input.calculationVersion);
    const materialGross = calculateLineGross({ qty: nonNegative(input.participants), unitPrice: nonNegative(input.materialRate) }, input.calculationVersion);
    const prepNet = calculateLineAmount(rows[0], input.calculationVersion);
    const deliveryNet = calculateLineAmount(rows[1], input.calculationVersion);
    const materialNet = calculateLineAmount(rows[2], input.calculationVersion);
    const subtotal = prepNet + deliveryNet + materialNet;
    const extraAmount = pricingDocumentDiscount(input,subtotal);
    const netRevenue = subtotal - extraAmount;
    const rate = clampPercent(input.vatRate) / 100;
    const totals = calculatePricing({ documentType: "QUOTATION", calculationVersion: input.calculationVersion, items: [{mode: "AMOUNT", amount: prepNet}, {mode: "AMOUNT", amount: deliveryNet}, {mode: "AMOUNT", amount: materialNet}], documentDiscount: extraAmount, vatRate: clampPercent(input.vatRate), priceMode: input.priceMode });
    const { beforeVat, vat, total: clientPrice } = totals;
    const directCost = nonNegative(input.days) * nonNegative(input.trainerCost)
      + nonNegative(input.preparationCost)
      + nonNegative(input.participants) * nonNegative(input.materialCost)
      + nonNegative(input.travelCost)
      + nonNegative(input.otherCost);
    const hasCostInput = [input.trainerCost, input.preparationCost, input.materialCost, input.travelCost, input.otherCost].some((value) => nonNegative(value) > 0);
    const grossProfit = beforeVat - directCost;
    const grossMargin = beforeVat > 0 ? grossProfit / beforeVat : 0;
    const target = clampPercent(input.targetMargin) / 100;
    const minimum = clampPercent(input.minimumMargin) / 100;
    const guardrail = !hasCostInput || input.targetMargin === null || input.minimumMargin === null || minimum > target ? "missing" : grossMargin < minimum ? "below" : grossMargin < target ? "approval" : "target";
    return { prepGross, deliveryGross, materialGross, prepNet, deliveryNet, materialNet, subtotal, extraAmount, netRevenue, beforeVat, vat, clientPrice, directCost, hasCostInput, grossProfit, grossMargin, target, minimum, guardrail };
  }, [input]);

  const text = lang === "th" ? {
    project: "ข้อมูลโครงการ", projectHelp: "ข้อมูลพื้นฐานสำหรับคำนวณราคางาน", client: "ลูกค้า / โครงการ", days: "จำนวนวันอบรม", participants: "จำนวนผู้เข้าอบรม", prepUnits: "Preparation / Customization",
    structure: "โครงสร้างราคา", structureHelp: "Standard rate และส่วนลดในแต่ละรายการ", item: "รายการ", qty: "จำนวน", rate: "List Rate", discount: "ส่วนลด", revenue: "Net Revenue",
    prep: "Preparation / Customization", prepDetail: "Course design & project preparation", delivery: "Training Delivery", deliveryDetail: "Standard delivery rate / training day", materials: "Materials", materialsDetail: "Training materials / participant",
    extra: "ส่วนลดท้ายบิล (%)", vat: "VAT (%)", currency: "สกุลเงิน", cost: "Direct Cost", costHelp: "ข้อมูลต้นทุนสำหรับตรวจสอบ Gross Margin ภายใน", internal: "ข้อมูลภายใน",
    trainerCost: "Trainer Cost / Day", preparationCost: "Preparation Cost", materialCost: "Material Cost / Participant", travelCost: "Travel & Accommodation", otherCost: "Other Direct Cost", target: "Target Gross Margin (%)", minimum: "Minimum Gross Margin (%)",
    summary: "Commercial Summary", summaryHelp: "ตรวจสอบราคาและ Margin ก่อนสร้าง Quotation", net: "Net Revenue ก่อน VAT", margin: "Gross Margin", profit: "Gross Profit", price: "Client Price รวม VAT",
    scenarios: "Pricing Scenario", scenariosHelp: "เลือกส่วนลดอ้างอิงเพื่อเปรียบเทียบราคา", standard: "Standard", negotiated: "Negotiated", strategic: "Strategic", aggressive: "Aggressive",
    preview: "ตัวอย่างราคาเสนอขาย", clientFacing: "ข้อมูลที่ลูกค้าจะเห็น", afterLine: "ยอดหลังส่วนลดรายการ", extraAmount: "ส่วนลดท้ายบิล", beforeVat: "ยอดก่อน VAT", total: "ยอดรวมสุทธิ",
    missing: "กรอก Direct Cost เพื่อให้ระบบตรวจสอบ Pricing Guardrail", onTarget: "ราคาอยู่ใน Target Margin", approval: "Margin ต่ำกว่าเป้าหมาย กรุณาตรวจสอบก่อนส่ง", below: "Margin ต่ำกว่าเกณฑ์ขั้นต่ำ ไม่ควรเสนอราคา",
    note: "Cost, Gross Profit, Gross Margin และ Guardrail เป็นข้อมูลภายในและจะไม่แสดงใน Quotation",
  } : {
    project: "Project Details", projectHelp: "Basic inputs used in the pricing calculation", client: "Client / Project", days: "Training Days", participants: "Participants", prepUnits: "Preparation / Customization",
    structure: "Pricing Structure", structureHelp: "Standard rates and line discounts", item: "Item", qty: "Qty", rate: "List Rate", discount: "Discount", revenue: "Net Revenue",
    prep: "Preparation / Customization", prepDetail: "Course design & project preparation", delivery: "Training Delivery", deliveryDetail: "Standard delivery rate / training day", materials: "Materials", materialsDetail: "Training materials / participant",
    extra: "Additional Discount (%)", vat: "VAT (%)", currency: "Currency", cost: "Direct Cost", costHelp: "Internal cost inputs used to check gross margin", internal: "Internal only",
    trainerCost: "Trainer Cost / Day", preparationCost: "Preparation Cost", materialCost: "Material Cost / Participant", travelCost: "Travel & Accommodation", otherCost: "Other Direct Cost", target: "Target Gross Margin (%)", minimum: "Minimum Gross Margin (%)",
    summary: "Commercial Summary", summaryHelp: "Review price and margin before creating the quotation", net: "Net Revenue before VAT", margin: "Gross Margin", profit: "Gross Profit", price: "Client Price incl. VAT",
    scenarios: "Pricing Scenario", scenariosHelp: "Apply a reference discount to compare pricing", standard: "Standard", negotiated: "Negotiated", strategic: "Strategic", aggressive: "Aggressive",
    preview: "Client Price Preview", clientFacing: "Client-facing information", afterLine: "Subtotal after line discounts", extraAmount: "Additional discount", beforeVat: "Amount before VAT", total: "Grand Total",
    missing: "Enter Direct Cost to activate the Pricing Guardrail.", onTarget: "Price meets the target margin.", approval: "Margin is below target. Review before sending.", below: "Margin is below the minimum threshold. Do not quote.",
    note: "Cost, Gross Profit, Gross Margin and Guardrail are internal and will not appear on the quotation.",
  };

  const money = (value: number) => new Intl.NumberFormat(lang === "th" ? "th-TH" : "en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(value || 0) + (input.currency ? " " + input.currency : "");
  const pct = (value: number) => new Intl.NumberFormat(lang === "th" ? "th-TH" : "en-US", { style: "percent", maximumFractionDigits: 1 }).format(value);
  const set = <K extends keyof PricingValues>(key: K, value: PricingValues[K]) => setInput((current) => ({ ...current, [key]: value }));

  const scenario = (deliveryDiscount: number, extraDiscount: number) => setInput((current) => ({ ...current, deliveryDiscount, extraDiscount }));
  const scenarioActive = (deliveryDiscount: number, extraDiscount: number) => input.deliveryDiscount === deliveryDiscount && input.extraDiscount === extraDiscount;
  const guardrailText = result.minimum > result.target ? (lang === "th" ? "Minimum Margin ต้องไม่มากกว่า Target Margin" : "Minimum margin must not exceed target margin.") : result.guardrail === "missing" ? text.missing : result.guardrail === "target" ? text.onTarget : result.guardrail === "approval" ? text.approval : text.below;

  return <section className="pricing-view">
    {input.priceMode === "INCLUDE" && <p className="pricing-import-note" role="status">{lang === "th" ? "ราคาต่อหน่วยที่ดึงมารวม VAT แล้ว ระบบคำนวณยอดก่อน VAT จากราคานี้" : "Imported unit prices include VAT. The amount before VAT is calculated from these prices."}</p>}
    {unmappedItems > 0 && <p className="pricing-import-note" role="status">{lang === "th" ? `มี ${unmappedItems} รายการใน Quotation ที่ไม่ตรงกับ 3 หมวดมาตรฐานของ Pricing จึงไม่ได้แสดงในเครื่องคำนวณ กรุณาตรวจสอบยอดก่อนสร้างเอกสารใหม่` : `${unmappedItems} quotation item(s) do not match the three standard Pricing categories and are not shown here. Check totals before creating a new document.`}</p>}
    <div className="pricing-columns">
      <div className="pricing-stack">
        <PricingCard number="1" title={text.project} help={text.projectHelp}>
          <div className="pricing-grid four">
            <PricingField label={text.client}><input value={input.client} onChange={(event) => set("client", event.target.value)}/></PricingField>
            <p className="pricing-quantity-help">{lang==='th'?'กรอกจำนวนวัน ผู้เข้าอบรม และการเตรียมงานในตารางด้านล่าง · จำนวนจะเชื่อมกับต้นทุนอัตโนมัติ':'Enter days, participants and preparation quantities in the table below. The same quantities are used for costs.'}</p>
          </div>
        </PricingCard>

        <PricingCard number="2" title={text.structure} help={text.structureHelp} badge="OPTIMA Rate Card">
          <div className="pricing-table-wrap"><table className="pricing-table"><thead><tr><th>{text.item}</th><th>{text.qty}</th><th>{text.rate}</th><th>{text.discount}</th><th>{text.revenue}</th></tr></thead><tbody>
            <PricingRow labels={text} title={text.prep} detail={text.prepDetail} qty={input.prepUnits} onQty={(value) => set("prepUnits", value)} rate={input.prepRate} onRate={(value) => set("prepRate", value)} discount={input.prepDiscount} onDiscount={(value) => set("prepDiscount", value)} net={result.prepNet} money={money}/>
            <PricingRow labels={text} title={text.delivery} detail={text.deliveryDetail} qty={input.days} onQty={(value) => set("days", value)} rate={input.deliveryRate} onRate={(value) => set("deliveryRate", value)} discount={input.deliveryDiscount} onDiscount={(value) => set("deliveryDiscount", value)} net={result.deliveryNet} money={money}/>
            <PricingRow labels={text} title={text.materials} detail={text.materialsDetail} qty={input.participants} onQty={(value) => set("participants", value)} rate={input.materialRate} onRate={(value) => set("materialRate", value)} discount={input.materialDiscount} onDiscount={(value) => set("materialDiscount", value)} net={result.materialNet} money={money}/>
          </tbody></table></div>
          <div className="pricing-grid three compact-grid">
            <PricingField label={text.extra}><PricingNumberInput min={0} max={100} value={input.extraDiscount} onValueChange={(value) => set("extraDiscount", value)}/></PricingField>
            <PricingField label={text.vat}><PricingNumberInput min={0} max={100} value={input.vatRate} onValueChange={(value) => set("vatRate", value)}/></PricingField>
            <PricingField label={text.currency}><select value={input.currency} onChange={(event) => set("currency", event.target.value)}><option value="">{lang === "th" ? "เลือกสกุลเงิน" : "Choose currency"}</option><option>THB</option><option>USD</option><option>SGD</option></select></PricingField>
          </div>
        </PricingCard>

        <PricingCard number="3" title={text.cost} help={text.costHelp} badge={text.internal}>
          <div className="pricing-grid four">
            <PricingField label={text.trainerCost}><PricingNumberInput min={0} value={input.trainerCost} onValueChange={(value) => set("trainerCost", value)}/></PricingField>
            <PricingField label={text.preparationCost}><PricingNumberInput min={0} value={input.preparationCost} onValueChange={(value) => set("preparationCost", value)}/></PricingField>
            <PricingField label={text.materialCost}><PricingNumberInput min={0} value={input.materialCost} onValueChange={(value) => set("materialCost", value)}/></PricingField>
            <PricingField label={text.travelCost}><PricingNumberInput min={0} value={input.travelCost} onValueChange={(value) => set("travelCost", value)}/></PricingField>
            <PricingField label={text.otherCost}><PricingNumberInput min={0} value={input.otherCost} onValueChange={(value) => set("otherCost", value)}/></PricingField>
            <PricingField label={text.target}><PricingNumberInput min={0} max={100} value={input.targetMargin} onValueChange={(value) => set("targetMargin", value)}/></PricingField>
            <PricingField label={text.minimum}><PricingNumberInput min={0} max={100} value={input.minimumMargin} onValueChange={(value) => set("minimumMargin", value)}/></PricingField>
          </div>
        </PricingCard>


        <PricingCard number="5" title={text.scenarios} help={text.scenariosHelp}><FoldSection title={lang==='th'?'เปรียบเทียบส่วนลด':'Compare discount scenarios'} summary={lang==='th'?'เปิดเมื่อจำเป็น · การเลือกจะเปลี่ยนส่วนลดในเครื่องคำนวณ':'Optional · choosing a scenario updates calculator discounts'}>
          <div className="scenario-grid-v3">
            <Scenario active={scenarioActive(10, 0)} title={text.standard} value="10%" help="Light / tactical discount" onClick={() => scenario(10, 0)}/>
            <Scenario active={scenarioActive(15, 0)} title={text.negotiated} value="15%" help="Standard negotiated discount" onClick={() => scenario(15, 0)}/>
            <Scenario active={scenarioActive(20, 0)} title={text.strategic} value="20%" help="Volume / strategic account" onClick={() => scenario(20, 0)}/>
            <Scenario active={scenarioActive(25, 5)} title={text.aggressive} value="25% + 5%" help="Exception — check margin" onClick={() => scenario(25, 5)}/>
          </div></FoldSection>
        </PricingCard>
      </div>

      <aside className="pricing-preview panel" tabIndex={0} aria-label={text.preview}>
        {unmappedItems>0&&<p className="pricing-partial-summary" role="status">{lang==='th'?`ยอดเฉพาะรายการที่แสดง · ไม่รวม ${unmappedItems} รายการจาก Quotation`:`Partial totals · excludes ${unmappedItems} quotation items`}</p>}
        <PricingCard number="4" title={text.summary} help={text.summaryHelp} badge={guardrailText} badgeTone={result.guardrail}>
          <div className="pricing-kpis">
            <PricingKpi label={text.net} value={money(result.beforeVat)}/>
            <PricingKpi label={text.margin} value={result.hasCostInput ? pct(result.grossMargin) : "—"} tone={result.guardrail}/>
            <PricingKpi label={text.profit} value={result.hasCostInput ? money(result.grossProfit) : "—"}/>
            <PricingKpi label={text.price} value={money(result.clientPrice)} accent/>
          </div>
          <div className={`pricing-guardrail ${result.guardrail}`}>{guardrailText}</div>
        </PricingCard>

        <details className="client-preview-disclosure"><summary>{lang==='th'?'ดูตัวอย่างราคาเสนอให้ลูกค้า':'Show client price preview'}</summary><div className="pricing-preview-head"><div><strong>{text.preview}</strong><small>{text.clientFacing}</small></div><span>DRAFT</span></div>
        <div className="pricing-paper">
          <header><div className="pricing-brand"><img src="/assets/optima-logo.png" alt="OPTIMA"/><div><strong>OPTIMA Consulting Ltd.</strong><small>Training & Consulting Services</small></div></div><div className="pricing-doc-title"><strong>{lang === "th" ? "ใบเสนอราคา" : "QUOTATION"}</strong><small>QUOTATION · DRAFT</small></div></header>
          <section className="pricing-client"><small>{lang === "th" ? "เสนอราคาให้" : "Prepared for"}</small><strong>{input.client || "—"}</strong></section>
          <table><thead><tr><th>{text.item}</th><th>{text.qty}</th><th>{lang === "th" ? "จำนวนเงิน" : "Amount"}</th></tr></thead><tbody>
            <tr><td>{text.prep}</td><td>{formatInputNumber(input.prepUnits ?? 0)}</td><td>{money(result.prepNet)}</td></tr>
            <tr><td>{text.delivery}</td><td>{formatInputNumber(input.days ?? 0)}</td><td>{money(result.deliveryNet)}</td></tr>
            <tr><td>{text.materials}</td><td>{formatInputNumber(input.participants ?? 0)}</td><td>{money(result.materialNet)}</td></tr>
          </tbody></table>
          <div className="pricing-totals"><div><span>{text.afterLine}</span><b>{money(result.subtotal)}</b></div><div><span>{text.extraAmount}</span><b>− {money(result.extraAmount)}</b></div><div><span>{text.beforeVat}</span><b>{money(result.beforeVat)}</b></div><div><span>VAT {input.vatRate ?? 0}%</span><b>{money(result.vat)}</b></div><div className="grand"><span>{text.total}</span><b>{money(result.clientPrice)}</b></div></div>
          <footer className="pricing-paper-footer">OPTIMA Consulting Ltd.</footer>
        </div>
        </details><p className="pricing-internal-note">{text.note}</p>
      </aside>
    </div>
  </section>;
}

function PricingCard({ number, title, help, badge, badgeTone = "neutral", children }: { number: string; title: string; help: string; badge?: string; badgeTone?: string; children: React.ReactNode }) {
  return <article className="pricing-card"><header><div><h2><span>{number}</span>{title}</h2><p>{help}</p></div>{badge && <em className={`pricing-badge ${badgeTone}`}>{badge}</em>}</header><div className="pricing-card-body">{children}</div></article>;
}

function PricingField({ label, children }: { label: string; children: React.ReactNode }) { return <label className="pricing-field"><span>{label}</span>{children}</label>; }

function PricingNumberInput({ value, onValueChange, ...props }: Omit<ComponentProps<typeof NumberInput>, "onValueChange" | "onEmpty"> & { onValueChange: (value: number | null) => void }) {
  return <NumberInput {...props} value={value} onValueChange={onValueChange} onEmpty={() => onValueChange(null)}/>;
}

function PricingRow({ labels, title, detail, qty, onQty, rate, onRate, discount, onDiscount, net, money }: { labels: { item: string; qty: string; rate: string; discount: string; revenue: string }; title: string; detail: string; qty: number | null; onQty: (value: number | null) => void; rate: number | null; onRate: (value: number | null) => void; discount: number | null; onDiscount: (value: number | null) => void; net: number; money: (value: number) => string }) {
  return <tr><td data-label={labels.item}><strong>{title}</strong><small>{detail}</small></td><td data-label={labels.qty}><PricingNumberInput aria-label={`${title} ${labels.qty}`} fractionDigits={12} min={0} value={qty} onValueChange={onQty}/></td><td data-label={labels.rate}><PricingNumberInput aria-label={`${title} rate`} min={0} value={rate} onValueChange={onRate}/></td><td data-label={labels.discount}><div className="pricing-percent"><PricingNumberInput aria-label={`${title} discount`} min={0} max={100} value={discount} onValueChange={onDiscount}/><span>%</span></div></td><td data-label={labels.revenue}><b>{money(net)}</b></td></tr>;
}

function PricingKpi({ label, value, tone = "neutral", accent = false }: { label: string; value: string; tone?: string; accent?: boolean }) { return <div className={`pricing-kpi ${tone} ${accent ? "accent" : ""}`}><span>{label}</span><strong>{value}</strong></div>; }

function Scenario({ active, title, value, help, onClick }: { active: boolean; title: string; value: string; help: string; onClick: () => void }) { return <button className={active ? "pricing-scenario active" : "pricing-scenario"} onClick={onClick}><span>{title}</span><strong>{value}</strong><small>{help}</small></button>; }
