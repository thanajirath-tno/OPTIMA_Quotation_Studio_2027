"use client";
import {useEffect,useRef,useState} from 'react';
import {EditorContent,useEditor,useEditorState} from '@tiptap/react';
import {Extension} from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import TextAlign from '@tiptap/extension-text-align';
import {Plugin} from '@tiptap/pm/state';
import {Bold,Italic,Underline,List,ListOrdered,IndentIncrease,IndentDecrease,AlignLeft,AlignCenter,AlignRight,RemoveFormatting,Undo2,Redo2} from 'lucide-react';
import {matchingRich,plainRich,richPlain,validRichDoc,richSpacing,type RichDoc} from '../lib/rich-text';
import type {RichEditorProps} from './rich-text-editor';
const ParagraphLayout=Extension.create({
  name:'paragraphLayout',
  addGlobalAttributes(){return [{types:['paragraph'],attributes:{
    indent:{default:0,parseHTML:el=>{const explicit=el.getAttribute('data-indent');const style=el.style.marginLeft||'0';const n=explicit!==null?Number(explicit):parseFloat(style)/(style.endsWith('em')?1.5:style.endsWith('pt')?18:24);return Number.isFinite(n)?Math.min(6,Math.max(0,Math.round(n))):0;},renderHTML:attrs=>attrs.indent?{'data-indent':attrs.indent,style:`margin-left:${attrs.indent*1.5}em`}:{}},
    size:{default:'normal',parseHTML:el=>el.getAttribute('data-size')==='small'?'small':el.getAttribute('data-size')==='large'?'large':'normal',renderHTML:attrs=>({'data-size':attrs.size,style:attrs.size==='small'?'font-size:0.9em':attrs.size==='large'?'font-size:1.1em':''})},
    spacing:{default:'normal',parseHTML:el=>el.getAttribute('data-spacing')==='compact'?'compact':el.getAttribute('data-spacing')==='relaxed'?'relaxed':'normal',renderHTML:attrs=>{const spacing=richSpacing(attrs.spacing);return {'data-spacing':attrs.spacing,style:`line-height:${spacing.lineHeight};margin-bottom:${spacing.marginBottom}`};}},
  }}];},
});
export const richExtensions=(maxLength=500000,onLimit=()=>{})=>[StarterKit.configure({heading:false,blockquote:false,code:false,codeBlock:false,horizontalRule:false,strike:false,link:false,trailingNode:false}),TextAlign.configure({types:['paragraph'],alignments:['left','center','right']}),ParagraphLayout,Extension.create({name:'richLimits',addProseMirrorPlugins(){return [new Plugin({filterTransaction:tr=>{if(!tr.docChanged)return true;const doc=tr.doc.toJSON();if(!validRichDoc(doc)||richPlain(doc).length>maxLength){queueMicrotask(onLimit);return false;}return true;}})];}})];
export default function RichTextSurface({value,doc,onChange,lang,label,itemDescription,maxLength=500000,disabled,initialSelection}:RichEditorProps&{disabled:boolean;initialSelection?:{start:number;end:number}}){
  const latest=useRef({onChange,maxLength});latest.current={onChange,maxLength};
  const incoming=useRef(JSON.stringify({value,doc}));
  const [error,setError]=useState('');
  const editor=useEditor({
    extensions:richExtensions(maxLength,()=>setError(lang==='th'?'ข้อความยาวหรือซ้อนกันเกินขีดจำกัด':'Text exceeds the length or nesting limit')),immediatelyRender:false,editable:!disabled,
    content:matchingRich(doc,value)??plainRich(value),
    editorProps:{attributes:{class:'rich-content rich-editable',role:'textbox','aria-label':label,'aria-multiline':'true',...(itemDescription?{'data-item-description':'true'}:{})},
      // Reject oversize transactions before they can change the field or its plain-text copy.
    },
    onCreate:({editor})=>{if(!disabled){editor.commands.focus('end',{scrollIntoView:false});if(initialSelection){const positions:number[]=[];let offset=0;editor.state.doc.descendants((node,pos)=>{if(node.type.name==='paragraph'){if(positions.length)offset++;positions[offset]=pos+1;}if(node.isText){for(let i=0;i<=node.text!.length;i++)positions[offset+i]=pos+i;offset+=node.text!.length;}if(node.type.name==='hardBreak'){positions[offset]=pos;offset++;positions[offset]=pos+1;}});editor.commands.setTextSelection({from:positions[initialSelection.start]??editor.state.doc.content.size-1,to:positions[initialSelection.end]??editor.state.doc.content.size-1});}}},
    onUpdate:({editor})=>{const next=editor.getJSON() as RichDoc;const text=richPlain(next);if(text.length>latest.current.maxLength){setError(lang==='th'?'ข้อความยาวเกินขีดจำกัด':'Text exceeds the field limit');return;}setError('');incoming.current=JSON.stringify({value:text,doc:next});latest.current.onChange(text,next);},
  });
  const states=useEditorState({editor,selector:({editor:e})=>({bold:e?.isActive('bold'),italic:e?.isActive('italic'),underline:e?.isActive('underline'),bullet:e?.isActive('bulletList'),ordered:e?.isActive('orderedList'),left:e?.isActive({textAlign:'left'}),center:e?.isActive({textAlign:'center'}),right:e?.isActive({textAlign:'right'}),size:e?.getAttributes('paragraph').size??'normal',spacing:e?.getAttributes('paragraph').spacing??'normal'})});
  useEffect(()=>{if(editor)editor.setEditable(!disabled);},[editor,disabled]);
  useEffect(()=>{if(!editor)return;const signature=JSON.stringify({value,doc});if(signature===incoming.current)return;incoming.current=signature;const next=matchingRich(doc,value)??plainRich(value);editor.commands.setContent(next,{emitUpdate:false});setError('');},[editor,value,doc]);
  const command=(run:()=>void)=>{if(!editor||disabled)return;run();};
  const button=(name:string,Icon:typeof Bold,run:()=>void,pressed?:boolean)=><button key={name} type="button" title={name} aria-label={name} aria-pressed={pressed} disabled={!editor||disabled} onMouseDown={e=>e.preventDefault()} onClick={()=>command(run)}><Icon size={16}/></button>;
  const indent=(direction:1|-1)=>{if(!editor)return;if(editor.isActive('listItem')){if(direction===1){editor.chain().focus().sinkListItem('listItem').run();}else{editor.chain().focus().liftListItem('listItem').run();}}else{editor.chain().focus().updateAttributes('paragraph',{indent:Math.min(6,Math.max(0,Number(editor.getAttributes('paragraph').indent??0)+direction))}).run();}};
  return <>
    <div className="rich-toolbar" role="toolbar" aria-label={lang==='th'?`จัดรูปแบบ ${label}`:`Format ${label}`}>
      <span className="rich-tool-group">
        {button(lang==='th'?'ตัวหนา':'Bold',Bold,()=>editor?.chain().focus().toggleBold().run(),states?.bold)}
        {button(lang==='th'?'ตัวเอียง':'Italic',Italic,()=>editor?.chain().focus().toggleItalic().run(),states?.italic)}
        {button(lang==='th'?'ขีดเส้นใต้':'Underline',Underline,()=>editor?.chain().focus().toggleUnderline().run(),states?.underline)}
      </span><span className="rich-tool-group">
        {button(lang==='th'?'รายการหัวข้อย่อย':'Bullet list',List,()=>editor?.chain().focus().toggleBulletList().run(),states?.bullet)}
        {button(lang==='th'?'รายการลำดับเลข':'Numbered list',ListOrdered,()=>editor?.chain().focus().toggleOrderedList().run(),states?.ordered)}
        {button(lang==='th'?'ลดระยะเยื้อง':'Decrease indent',IndentDecrease,()=>indent(-1))}
        {button(lang==='th'?'เพิ่มระยะเยื้อง':'Increase indent',IndentIncrease,()=>indent(1))}
      </span><span className="rich-tool-group">
        {button(lang==='th'?'ชิดซ้าย':'Align left',AlignLeft,()=>editor?.chain().focus().setTextAlign('left').run(),states?.left)}
        {button(lang==='th'?'กึ่งกลาง':'Align center',AlignCenter,()=>editor?.chain().focus().setTextAlign('center').run(),states?.center)}
        {button(lang==='th'?'ชิดขวา':'Align right',AlignRight,()=>editor?.chain().focus().setTextAlign('right').run(),states?.right)}
      </span>
      <select aria-label={lang==='th'?'ขนาดข้อความ':'Text size'} disabled={!editor||disabled} value={states?.size??'normal'} onChange={e=>command(()=>{editor?.chain().focus().updateAttributes('paragraph',{size:e.target.value}).run();})}><option value="small">{lang==='th'?'เล็ก':'Small'}</option><option value="normal">{lang==='th'?'ปกติ':'Normal'}</option><option value="large">{lang==='th'?'ใหญ่':'Large'}</option></select>
      <select aria-label={lang==='th'?'ระยะบรรทัดและย่อหน้า':'Line and paragraph spacing'} disabled={!editor||disabled} value={states?.spacing??'normal'} onChange={e=>command(()=>{editor?.chain().focus().updateAttributes('paragraph',{spacing:e.target.value}).run();})}><option value="compact">{lang==='th'?'กระชับ (1.4)':'Compact (1.4)'}</option><option value="normal">{lang==='th'?'ปกติ (1.5)':'Normal (1.5)'}</option><option value="relaxed">{lang==='th'?'โปร่ง (1.75)':'Relaxed (1.75)'}</option></select>
      <span className="rich-tool-group">
        {button(lang==='th'?'ล้างรูปแบบ':'Clear formatting',RemoveFormatting,()=>editor?.chain().focus().unsetAllMarks().clearNodes().resetAttributes('paragraph',['indent','size','spacing','textAlign']).run())}
        {button(lang==='th'?'เลิกทำ':'Undo',Undo2,()=>editor?.chain().focus().undo().run())}
        {button(lang==='th'?'ทำซ้ำ':'Redo',Redo2,()=>editor?.chain().focus().redo().run())}
      </span>
    </div>
    <EditorContent editor={editor}/>{error&&<div className="rich-error" role="alert">{error}</div>}
  </>;
}
