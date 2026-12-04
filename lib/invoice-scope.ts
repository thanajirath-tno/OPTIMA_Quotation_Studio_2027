import type { DocumentItem } from "./document-items";
import {isComplimentary,type PricingItem} from './pricing';
import {matchingRich,plainRich,richPlain,type RichFields,type RichDoc,type RichNode} from './rich-text';

type ScopeItem = { description: string; details: string; richText?:RichFields; amountDisplay?:PricingItem['amountDisplay']; mode?: "QUANTITY" | "AMOUNT" | "TEXT" };
const copyRich=<T,>(value:T):T=>JSON.parse(JSON.stringify(value));
// Apply compact paragraph spacing only to the imported combined copy.
// Preserve deliberate line breaks, lists, marks and all other paragraph attributes.
function compactScope(node:RichNode):RichNode {
  return {...node,...(node.type==='paragraph'?{attrs:{...node.attrs,spacing:'compact'}}:{}),...(node.content?{content:node.content.map(compactScope)}:{})};
}
export type InvoiceScopeLayout = "GROUPED" | "SEPARATE";

/** One-time editable copy of scope, never a financial conversion or live sync. */
export function invoiceItemsFromQuotation(source: { programTitle?: string; richText?:RichFields; items: ScopeItem[] }, layout: InvoiceScopeLayout, lang: "th" | "en", id: () => string): DocumentItem[] {
  const blank = (description: string, details: string, mode: "AMOUNT" | "TEXT" = "AMOUNT"): DocumentItem => ({
    id: id(), description, details, mode, category: "", quantityText: "", unit: "",
    qty: 0, unitPrice: 0, amount: 0, discount: 0,
  });
  if (layout === "SEPARATE") return source.items.length ? source.items.map(item => ({...blank(item.description, item.details, item.mode === "TEXT"||isComplimentary(item) ? "TEXT" : "AMOUNT"),...(item.richText?{richText:copyRich(item.richText)}:{})})) : [{...blank(source.programTitle ?? "", ""),...(matchingRich(source.richText?.programTitle,source.programTitle??'')?{richText:{description:copyRich(source.richText!.programTitle)}}:{})}];
  const title = source.programTitle?.trim() || (source.items.length === 1 ? source.items[0].description : lang === "th" ? "รายละเอียดหลักสูตร / โปรแกรม" : "Course / Program");
  const details = source.items.length === 1 && title === source.items[0].description
    ? source.items[0].details
    : source.items.map((item, index) => [item.description ? `${index + 1}. ${item.description}` : "", item.details].filter(Boolean).join("\n")).filter(Boolean).join("\n");
  if (details.length > 50000) throw new Error(lang === "th" ? "รายละเอียดรวมยาวเกินหนึ่งรายการ กรุณาเลือกแยกรายการจาก Quotation" : "Combined details exceed one item's limit. Choose separate quotation items.");
  const richText:RichFields={};
  const titleDoc=matchingRich(source.richText?.programTitle,title)??(source.items.length===1?matchingRich(source.items[0].richText?.description,title):undefined);
  if(titleDoc)richText.description=copyRich(titleDoc);
  if(source.items.length===1&&title===source.items[0].description){const doc=matchingRich(source.items[0].richText?.details,details);if(doc)richText.details=copyRich(doc);}
  else if(source.items.some(item=>item.richText)){
    const content:RichNode[]=[];
    source.items.forEach((item,index)=>{
      const parts:RichNode[]=[];
      if(item.description){const doc=copyRich(matchingRich(item.richText?.description,item.description)??plainRich(item.description));const firstParagraph=(node:RichNode):RichNode|undefined=>node.type==='paragraph'?node:node.content?.map(firstParagraph).find(Boolean);const first=firstParagraph(doc);if(first)first.content=[{type:'text',text:`${index+1}. `},...(first.content??[])];parts.push(...doc.content??[]);}
      if(item.details)parts.push(...copyRich(matchingRich(item.richText?.details,item.details)??plainRich(item.details)).content??[]);
      if(parts.length)content.push(...parts.map(compactScope));
    });
    const doc:RichDoc={type:'doc',content};if(richPlain(doc)===details)richText.details=doc;
  }
  return [{...blank(title, details),...(Object.keys(richText).length?{richText}:{})}];
}
