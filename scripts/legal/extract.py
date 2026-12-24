"""Extract the text layer of primary Government PDFs. Never guess missing OCR text."""
import gzip
import hashlib
import json
import re
import unicodedata
from pathlib import Path

import pypdfium2 as pdf

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'apps/api/data/laws'
VOLUME = ROOT / 'legal-data/government'
CACHE = ROOT / 'work/legal/extract-v1'
VI = re.compile('[ăâđêôơưạ-ỹ]', re.I)


def clean(text):
    text = unicodedata.normalize('NFC', text)
    return '\n'.join(' '.join(s.split()) for s in text.splitlines() if s.strip())


def extract(path):
    """Skip scans, corrupted fonts and mixed files with missing body pages."""
    doc = pdf.PdfDocument(path)
    pages = []
    size = 0
    try:
        if not 1 <= len(doc) <= 400:
            return ''
        for i in range(len(doc)):
            page = doc[i]
            try:
                layer = page.get_textpage()
                try:
                    text = clean(layer.get_text_bounded())
                finally:
                    layer.close()
            finally:
                page.close()
            if i == 0 and (len(text) < 300 or len(VI.findall(text)) < 15):
                return ''
            if '\ufffd' in text or '\x00' in text or len(text) < 20:
                return ''
            size += len(text)
            if size > 1_500_000:
                return ''
            pages.append(text)
    finally:
        doc.close()
    return '\n\n'.join(pages)


def main():
    CACHE.mkdir(parents=True, exist_ok=True)
    data = (OUT / 'government.json.gz').read_bytes()
    bundle = json.loads(gzip.decompress(data))
    result = {}
    checked = 0
    for item in bundle['items']:
        url = next(iter(item['files']), '')
        name = hashlib.sha256(url.encode('utf-8')).hexdigest()
        path = VOLUME / (name + '.pdf')
        if not path.is_file():
            continue
        with path.open('rb') as file:
            digest = hashlib.file_digest(file, 'sha256').hexdigest()
        cached = CACHE / (digest + '.txt')
        try:
            if cached.exists():
                text = cached.read_text('utf-8')
            else:
                text = extract(path)
                cached.write_text(text, encoding='utf-8')
            checked += 1
            if text:
                result[item['id']] = dict(text=text, sha256=digest)
        except (pdf.PdfiumError, ValueError, OSError):
            print('Không thể đọc lớp chữ', item['id'], flush=True)

    payload = dict(sourceHash=hashlib.sha256(data).hexdigest(), items=result)
    raw = json.dumps(payload, ensure_ascii=False).encode('utf-8')
    if len(raw) > 64 * 1024 * 1024 or not result:
        raise ValueError('Kiểm tra lại kích thước và dữ liệu trước khi xuất bản')
    target = OUT / 'government-text.json.gz'
    stage = target.with_suffix('.tmp')
    stage.write_bytes(gzip.compress(raw, mtime=0))
    stage.replace(target)
    print('Tệp chính đã kiểm tra', checked, 'bản trích chữ', len(result), 'số byte', len(raw))


if __name__ == '__main__':
    main()
