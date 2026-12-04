"""Verify native app PDF output; synthetic signature fixture, never company data."""
import json
from pathlib import Path
import fitz
from PIL import Image, ImageOps, ImageDraw
root=Path('.sites-runtime/signature-qa')
data=json.loads((root/'results.json').read_text());checks=[]
for case in data['pdfs']:
 if 'pdf' not in case: continue
 doc=fitz.open(root/case['pdf']);signatures=[]
 for page in doc:
  assert abs(page.rect.width-595.28)<2 and abs(page.rect.height-841.89)<2,case['name']
  assert case['documentNo'] in page.get_text(),(case['name'],'missing running header')
  for item in page.get_images(full=True):
   if item[2:4]!=(900,220):continue
   for rect in page.get_image_rects(item[0]):
    signatures.append((page.number,rect))
    assert rect.x0>=18 and rect.x1<=page.rect.width-18 and rect.y0>=18 and rect.y1<=page.rect.height-18,(case['name'],rect)
    names=page.search_for('QA SIGNATORY')
    assert names and rect.y1<=names[0].y0+1,(case['name'],'signature overlaps name',rect,names)
    assert abs(rect.width/rect.height-900/220)<0.04,(case['name'],'distorted signature')
 assert len(signatures)==1,(case['name'],'missing or duplicate signature',len(signatures))
 p,r=signatures[0];checks.append({**case,'pages':len(doc),'signaturePage':p+1,'signatureBox':[round(v,2) for v in r]})
for kind in ['quotation','invoice','receipt']:
 for lang in ['en','th']:
  sizes=[next(c['signatureBox'][2]-c['signatureBox'][0] for c in checks if c['name']==f'{kind}-{lang}-short-{s}-paginate') for s in [50,100,200,300]]
  assert all(a<b for a,b in zip(sizes,sizes[1:])),(kind,lang,sizes)
summary={'verifiedPDFs':len(checks),'pages':sum(c['pages'] for c in checks),'readabilityGuards':sum('readabilityGuard' in c for c in data['pdfs']),'imageProportions':True,'noNameOverlap':True,'runningHeaders':True,'cases':checks}
(root/'pdf-verification.json').write_text(json.dumps(summary,indent=2))
# Render representative minimum/maximum and last multi-page sheets for visual QA.
samples=['quotation-en-short-50-paginate','quotation-en-short-300-paginate','invoice-th-short-300-fit','receipt-th-flow-300-paginate']
thumbs=[]
for name in samples:
 doc=fitz.open(root/(name+'.pdf'));page=doc[-1] if 'flow' in name else doc[0];pix=page.get_pixmap(matrix=fitz.Matrix(1.2,1.2));im=Image.frombytes('RGB',(pix.width,pix.height),pix.samples)
 im.save(root/(name+'.png'));im.thumbnail((425,600));panel=Image.new('RGB',(445,635),'#e9e6ee');panel.paste(im,((445-im.width)//2,25));ImageDraw.Draw(panel).text((8,8),name,fill='black');thumbs.append(panel)
sheet=Image.new('RGB',(890,1270),'white')
for i,im in enumerate(thumbs):sheet.paste(im,((i%2)*445,(i//2)*635))
sheet.save(root/'pdf-review.png')
print(json.dumps({k:v for k,v in summary.items() if k!='cases'}))
