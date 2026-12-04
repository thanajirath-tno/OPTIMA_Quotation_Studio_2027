// A deliberately small document schema. Never store or render arbitrary HTML.
export type RichNode = {type:string;text?:string;marks?:{type:string}[];attrs?:Record<string,unknown>;content?:RichNode[]};
export type RichDoc = RichNode & {type:'doc'};
export type RichFields = Partial<Record<'description'|'details'|'programTitle'|'paymentTerms'|'notes',RichDoc>>;
const blocks = new Set(['paragraph','bulletList','orderedList','listItem']);
export function richPlain(node:RichNode):string {
  if(node.type==='text')return node.text??'';
  if(node.type==='hardBreak')return '\n';
  return (node.content??[]).map(richPlain).join(node.type==='paragraph'?'':'\n');
}
export function plainRich(text:string):RichDoc {
  return {type:'doc',content:text.split('\n').map(line=>({type:'paragraph',...(line?{content:[{type:'text',text:line}]}:{})}))};
}
export function validRichDoc(value:unknown):value is RichDoc {
  let count=0,characters=0;
  const visit=(value:unknown,parent:string,depth:number):boolean=>{
    if(!value||typeof value!=='object'||Array.isArray(value)||depth>20||++count>20000)return false;
    const n=value as RichNode;
    if(Object.keys(n).some(k=>!['type','text','marks','attrs','content'].includes(k)))return false;
    const allowed=parent===''?['doc']:parent==='paragraph'?['text','hardBreak']:parent==='bulletList'||parent==='orderedList'?['listItem']:parent==='listItem'?['paragraph','bulletList','orderedList']:['paragraph','bulletList','orderedList'];
    if(!allowed.includes(n.type))return false;
    if(n.type==='text'){
      if(typeof n.text!=='string'||!n.text.length||n.content||n.attrs)return false;
      characters+=n.text.length;if(characters>500000)return false;
      return !n.marks||Array.isArray(n.marks)&&n.marks.length<=3&&new Set(n.marks.map(m=>m.type)).size===n.marks.length&&n.marks.every(m=>m&&Object.keys(m).length===1&&['bold','italic','underline'].includes(m.type));
    }
    if(n.text!==undefined||n.marks!==undefined)return false;
    if(n.attrs!==undefined){
      if(!n.attrs||typeof n.attrs!=='object'||Array.isArray(n.attrs))return false;
      for(const [k,v]of Object.entries(n.attrs)){
        if(n.type==='paragraph'){
          if(k==='textAlign'&&(v===null||['left','center','right'].includes(String(v))))continue;
          if(k==='indent'&&Number.isInteger(v)&&Number(v)>=0&&Number(v)<=6)continue;
          if(k==='size'&&['small','normal','large'].includes(String(v)))continue;
          if(k==='spacing'&&['compact','normal','relaxed'].includes(String(v)))continue;
        }
        if(n.type==='orderedList'&&k==='start'&&Number.isInteger(v)&&Number(v)>=1&&Number(v)<=1000000)continue;
        // Tiptap's list node emits a nullable HTML type attribute.
        if(n.type==='orderedList'&&k==='type'&&v===null)continue;
        return false;
      }
    }
    if(n.type==='hardBreak')return !n.content&&!n.attrs;
    if(n.content!==undefined&&!Array.isArray(n.content))return false;
    if((n.type==='doc'||n.type==='listItem')&&!n.content?.length)return false;
    if(n.type==='listItem'&&n.content?.[0]?.type!=='paragraph')return false;
    if((n.type==='bulletList'||n.type==='orderedList')&&!n.content?.length)return false;
    return (n.content??[]).every(child=>visit(child,n.type,depth+1));
  };
  return visit(value,'',0);
}
export function matchingRich(value:unknown,text:string):RichDoc|undefined {
  return validRichDoc(value)&&richPlain(value)===text?value:undefined;
}
export function hasRichFormatting(doc:RichNode):boolean {
  return Boolean(doc.marks?.length||doc.type==='bulletList'||doc.type==='orderedList'||doc.attrs&&(Number(doc.attrs.indent)>0||doc.attrs.textAlign&&doc.attrs.textAlign!=='left'||doc.attrs.size&&doc.attrs.size!=='normal'||doc.attrs.spacing&&doc.attrs.spacing!=='normal')||doc.content?.some(hasRichFormatting));
}
export function validateRichFields(value:unknown,fields:Record<string,unknown>,keys:readonly string[]) {
  if(value===undefined)return;
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid formatted text');
  for(const [key,doc]of Object.entries(value)){
    if(!keys.includes(key)||!validRichDoc(doc))throw new Error('Invalid formatted text: '+key);
    // Stale formatting can legitimately remain after a plain-text import. The
    // renderer falls back to the new plain text rather than displaying old content.
    if(typeof fields[key]!=='string')throw new Error('Formatted text requires a text field: '+key);
  }
}
// Shared by Tiptap HTML, the document preview and browser print.
export function richSpacing(value:unknown){
  return value==='compact'?{lineHeight:1.4,marginBottom:'0'}:value==='relaxed'?{lineHeight:1.75,marginBottom:'0.5em'}:{lineHeight:1.5,marginBottom:'0.2em'};
}
export const richParagraphStyle=(attrs:Record<string,unknown>={})=>({
  textAlign:['left','center','right'].includes(String(attrs.textAlign))?attrs.textAlign as 'left'|'center'|'right':undefined,
  marginLeft:Number(attrs.indent)>0?`${Number(attrs.indent)*1.5}em`:undefined,
  fontSize:attrs.size==='small'?'0.9em':attrs.size==='large'?'1.1em':undefined,
  ...richSpacing(attrs.spacing),
});
