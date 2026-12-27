"""Cache official attachments without executing or unpacking downloaded files."""
import gzip
import hashlib
import json
import re
import subprocess
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'legal-data/government'


def download():
    bundle = json.loads(gzip.decompress((ROOT / 'apps/api/data/laws/government.json.gz').read_bytes()))
    OUT.mkdir(parents=True, exist_ok=True)
    files = {}
    for item in bundle['items']:
        for url in item['files']:
            if not re.fullmatch(r'https://datafiles\.chinhphu\.vn/[^?#\s]+\.(?:pdf|docx|rar)', url, flags=re.I):
                continue
            files[url] = item['id']
    failed = 0
    for n, (url, doc_id) in enumerate(files.items(), start=1):
        suffix = url.rsplit('.', 1)[-1].lower()
        dest = OUT / (hashlib.sha256(url.encode('utf-8')).hexdigest() + '.' + suffix)
        if dest.exists():
            continue
        part = dest.with_suffix('.part')
        for delay in (0.6, 3):
            time.sleep(delay)
            r = subprocess.run(['curl', '-sS', '--fail', '--max-time', '240', '--max-filesize', str(150 * 1024 ** 2),
                                '--proto', '=https', '-o', str(part), '-w', '%{http_code}', url],
                               stdout=subprocess.PIPE, text=True)
            if r.returncode not in (7, 18, 28, 35, 56):
                break
        if r.stdout in ('403', '429'):
            raise RuntimeError('Nguồn giới hạn truy cập, dừng tải')
        if r.returncode == 0 and r.stdout == '200' and part.exists() and part.stat().st_size > 100:
            with part.open('rb') as f:
                header = f.read(8)
                if suffix == 'pdf':
                    f.seek(max(0, part.stat().st_size - 2048))
                    valid = header.startswith(b'%PDF-') and b'%%EOF' in f.read()
                elif suffix == 'docx':
                    valid = header.startswith(b'PK\x03\x04')
                else:
                    valid = header.startswith(b'Rar!\x1a\x07')
            if valid:
                part.replace(dest)
                if n % 25 == 0:
                    print(f'{n}/{len(files)}', flush=True)
                continue
        print('Chưa tải được', doc_id, r.stdout, flush=True)
        failed += 1
    print('Tổng số tệp riêng biệt', len(files), 'chưa tải', failed, flush=True)


if __name__ == '__main__':
    download()
