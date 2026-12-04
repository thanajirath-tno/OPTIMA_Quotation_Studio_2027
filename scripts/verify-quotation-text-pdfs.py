"""Verify outputs of quotation-text-browser-acceptance.mjs (requires PyMuPDF)."""
import json
from pathlib import Path
import fitz

output = Path('.sites-runtime/quotation-text-acceptance')
results = json.loads((output / 'results.json').read_text())
verified = 0
for case in results['results']:
    if 'file' not in case:
        assert case['readabilityGuard']
        continue
    pdf = fitz.open(output / case['file'])
    text = ''.join(page.get_text() for page in pdf)
    assert 'QA SECOND LINE' in text
    assert '#' not in text
    short = 'short' in case['file']
    assert len(pdf) == (1 if short else 2), case['file']
    assert ('QA NOTE 2' if short else 'QA NOTE 20') in text
    if not short:
        assert '115,560,000.00' in text
    for page in pdf:
        assert ('QUOTATION' if case['lang'] == 'en' else 'ใบเสนอราคา') in page.get_text()
        for word in page.get_text('words'):
            assert word[0] >= 20 and word[2] <= page.rect.width - 20, (case['file'], word)
    verified += 1
    print(case['file'], len(pdf), 'pages PASS')
assert verified == 12
assert results['pageErrors'] == []
print('Verified 12 PDFs, complete content, repeated headers, margins and no sequence column.')
