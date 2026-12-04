"""Inspect native Chromium acceptance PDFs; run with the PDF runtime Python."""
import json, re, logging
from pathlib import Path
import pdfplumber
logging.disable(logging.CRITICAL)
root = Path('.sites-runtime/browser-acceptance')
run = json.loads((root / 'results.json').read_text())
checked = []
for case in run['fixtures']:
    if 'pdf' not in case:
        assert case['blockedReadableFit'] and case['name'].endswith('-fit'), case
        continue
    with pdfplumber.open(root / case['pdf']) as pdf:
        texts = [page.extract_text() or '' for page in pdf.pages]
        full = '\n'.join(texts)
        compact = re.sub(r'\s+', '', full)
        assert 'qa.issuer.long.address@example.invalid' in compact, case['name']
        for marker in ['QA FINAL NOTES', 'QA SIGNATORY', 'QA CLIENT SIGNATORY', '50% within 14 days of project completion']:
            assert re.sub(r'\s+', '', marker) in compact, (case['name'], marker)
        assert 'SHOULD-NOT-PRINT' not in full, case['name']
        for item in range(1, case['itemCount'] + 1):
            for line in range(1, case['lineCount'] + 1):
                assert re.search(rf'QA\s+LINE\s+{item}\.{line}(?!\d)', full), (case['name'], item, line)
        assert 'October' in full if case['lang']=='en' else 'ตุลาคม' in full, case['name']
        if case['mode']=='fit': assert len(pdf.pages)==1, case['name']
        if case['mode']=='paginate' and case['content'] in ('flow','extreme'): assert len(pdf.pages)>=2, case['name']
        for index, page in enumerate(pdf.pages):
            assert abs(page.width-595.28)<1 and abs(page.height-841.89)<1, case['name']
            text = texts[index]
            assert case['documentNo'] in text, (case['name'], index, 'missing header number')
            assert ('OPTIMA Consulting Ltd.' if case['lang']=='en' else 'บริษัท ออพติมา') in text, (case['name'], index, 'missing letterhead')
            header_text = page.crop((0, 0, page.width, 110)).extract_text() or ''
            assert case['documentNo'] in header_text, (case['name'], index, 'number must be in the header, not only the footer')
            assert ('OPTIMA Consulting Ltd.' if case['lang']=='en' else 'บริษัท ออพติมา') in header_text, (case['name'], index, 'letterhead must repeat at the top')
            assert len(page.chars)>100, (case['name'], index, 'blank page')
            assert min(c['x0'] for c in page.chars)>=20 and max(c['x1'] for c in page.chars)<=page.width-20, (case['name'], index, 'horizontal clipping')
            assert min(c['top'] for c in page.chars)>=20 and max(c['bottom'] for c in page.chars)<=page.height-20, (case['name'], index, 'vertical clipping')
            if index and 'QA LINE' in text:
                assert ('Description' if case['lang']=='en' else 'รายการ') in text, (case['name'], index, 'missing repeated item headings')
        # Compare full table rules, not glyph bounds, to detect an inward width squeeze.
        spans=[r['width'] for page in pdf.pages for r in page.rects if 1<r['height']<22 and r['width']>400]
        if spans: assert max(spans)>=545, (case['name'], 'table width squeezed', max(spans))
        checked.append({'file':case['pdf'],'pages':len(pdf.pages),'allScopeLinesPresent':True,'letterheadOnEveryPage':True,'a4':True,'fullEmail':True,'finalTermsSignatoriesFooterPresent':True,'boundsInsideMargins':True,'tableRuleWidth':round(max(spans),2) if spans else None})
(root/'pdf-verification.json').write_text(json.dumps({'verifiedFiles':len(checked),'cases':checked,'method':'Native Chromium PDFs, text/bounds checks; PNG visual review recorded separately','thaiExtractionNote':'Chromium Type 3 font extraction can represent Thai combining marks as null or reordered characters; rendered glyphs require visual inspection.'},indent=2))
print(json.dumps({'verifiedFiles':len(checked),'pages':sum(x['pages'] for x in checked),'readabilityGuards':sum('pdf' not in x for x in run['fixtures'])}))
