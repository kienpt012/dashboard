"""Build a local, read-only search catalogue and an optional large text volume.

Source: Thịnh Ngô, Vietnamese Legal Documents (VBPL), CC BY 4.0.
Only the three active Parquet files are downloaded. No remote code is loaded.
"""
import gzip
import hashlib
import json
import re
import shutil
import sqlite3
import subprocess
import unicodedata
from pathlib import Path

import duckdb
from lxml import etree, html

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / 'work/legal'
OUT = ROOT / 'apps/api/data/laws'
VOLUME = ROOT / 'legal-data'
SOURCE = 'https://huggingface.co/datasets/th1nhng0/vietnamese-legal-documents'
REV = '8977887f17be2defae4c5171d55562e1cde7d695'
SNAPSHOT = '2026-07-23'
FILES = {
    'metadata': 'd7278e8b911a3a37bde871e24f4061f5beed651bb5f4ee177e2504f0633903fa',
    'relationships': '2cdb628b4dfdc92e33d234785f80378d0b99418c7711adcbe6402ade98b57ffb',
    'content': '69c5b99c7e22bd14075ebc60e8d216e9eb35c4f1ab28bfc4c0bc38a87de45aab',
}


def fetch(name):
    path = CACHE / (name + '.parquet')
    if not path.exists():
        part = path.with_suffix('.part')
        subprocess.run(['curl', '-fSL', '--proto', '=https', '--retry', '3', '-C', '-',
                        f'{SOURCE}/resolve/{REV}/data/{name}.parquet', '-o', str(part)], check=True)
    else:
        part = path
    with part.open('rb') as f:
        if hashlib.file_digest(f, 'sha256').hexdigest() != FILES[name]:
            raise ValueError(f'SHA-256 không khớp: {part}')
    if part != path:
        part.replace(path)
    return path.as_posix()


def normalized(s):
    return ''.join(c for c in unicodedata.normalize('NFD', s.lower().replace('đ', 'd')) if not unicodedata.combining(c))


def create(path):
    if path.exists():
        path.unlink()  # Only the staging file, never a live database.
    conn = sqlite3.connect(path)
    conn.executescript("""
        PRAGMA journal_mode=OFF;
        PRAGMA synchronous=OFF;
        PRAGMA cache_size=-64000;
        CREATE TABLE info (version TEXT, snapshot TEXT);
    """)
    conn.execute('INSERT INTO info VALUES (?, ?)', (REV, SNAPSHOT))
    return conn


def finish(db):
    db.commit()
    if db.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
        raise RuntimeError('Chỉ mục SQLite không hợp lệ')
    db.close()


def catalog(reader):
    stage = CACHE / 'catalog.stage'
    db = create(stage)
    db.executescript("""
        CREATE TABLE laws(id TEXT PRIMARY KEY, title TEXT, code TEXT, issued TEXT, kind TEXT,
           effective TEXT, expires TEXT, field TEXT, issuer TEXT, scope TEXT, status TEXT,
           issuedSort TEXT, key TEXT);
        CREATE VIRTUAL TABLE titles USING fts5(title, code, issuer, field, content='', tokenize='unicode61 remove_diacritics 2');
    """)
    data = reader.execute("""SELECT id,title,so_ky_hieu,ngay_ban_hanh,loai_van_ban,ngay_co_hieu_luc,
       ngay_het_hieu_luc,linh_vuc,co_quan_ban_hanh,pham_vi,tinh_trang_hieu_luc FROM read_parquet(?)""",
                          [fetch('metadata')])
    n = 0
    while rows := data.fetchmany(1000):
        for row in rows:
            values = [(x or '').strip() for x in row]
            _, title, code, issued, _, _, _, field, issuer, _, _ = values
            key = re.sub('[^a-z0-9]', '', normalized(code))
            idx = db.execute('INSERT INTO laws VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
                             (*values, ''.join(reversed(issued.split('/'))), key)).lastrowid
            db.execute('INSERT INTO titles(rowid,title,code,issuer,field) VALUES (?,?,?,?,?)',
                       (idx, *map(normalized, (values[4] + ' ' + title, code, issuer, field))))
            n += 1
    if n != 171556:
        raise ValueError(f'Thiếu bản ghi: {n}')
    db.executescript("""
        CREATE INDEX code_idx ON laws(key);
        CREATE INDEX date_idx ON laws(issuedSort DESC);
        INSERT INTO titles(titles) VALUES('optimize');
    """)
    finish(db)
    archive = CACHE / 'catalog.sqlite.gz'
    with stage.open('rb') as src, gzip.GzipFile(filename=str(archive), mode='wb', compresslevel=5, mtime=0) as dst:
        shutil.copyfileobj(src, dst)
    print(f'{n:,} bản ghi', flush=True)
    return archive


BLOCK = re.compile(r'<(?:br\b[^>]*|/(?:p|li|tr|td|th|section|div|h[1-6])\s*)>', re.I)
SPACES = re.compile(r'[^\S\n]+')
PARSER = html.HTMLParser(no_network=True, recover=True)


def plain_text(raw):
    if not raw:
        return ''
    try:
        tree = html.fromstring(BLOCK.sub('\n', raw), parser=PARSER)
        etree.strip_elements(tree, 'script', 'style', 'head', 'iframe', 'noscript', with_tail=False)
        return '\n'.join(line.strip() for line in SPACES.sub(' ', tree.text_content()).splitlines() if line.strip())
    except (etree.Error, ValueError):
        return ''


def extract(row):
    doc_id, raw = row
    text = plain_text(raw)
    if len(text) < 100:
        return None
    compressed = gzip.compress(text.encode('utf-8'), compresslevel=2, mtime=0)
    return doc_id, compressed, text.lower().replace('đ', 'd')


def volume(reader, pool):
    stage = VOLUME / 'content.stage'
    db = create(stage)
    db.executescript("""
        CREATE TABLE links (src TEXT, dst TEXT, relation TEXT);
        CREATE TABLE bodies (id TEXT UNIQUE, text BLOB);
        CREATE VIRTUAL TABLE bodyIndex USING fts5(body,content='',tokenize='unicode61 remove_diacritics 2');
    """)
    data = reader.execute('SELECT doc_id, other_doc_id, relationship FROM read_parquet(?)', [fetch('relationships')])
    while rows := data.fetchmany(8192):
        db.executemany('INSERT INTO links VALUES (?,?,?)', rows)
    db.execute('CREATE INDEX links_src ON links(src)')
    db.commit()
    data = reader.execute('SELECT id, content_html FROM read_parquet(?)', [fetch('content')])
    count = total = 0
    while rows := data.fetchmany(128):
        for item in pool.map(extract, rows, chunksize=5):
            total += 1
            if item is None:
                continue
            doc_id, compressed, text = item
            idx = db.execute('INSERT INTO bodies VALUES (?,?)', (doc_id, compressed)).lastrowid
            db.execute('INSERT INTO bodyIndex(rowid,body) VALUES (?,?)', (idx, text))
            count += 1
        if total % 8192 == 0:
            db.commit()
            print(f'{total:,} / 170,824', flush=True)
    if total != 170824 or count < 100000:
        raise ValueError(f'Nội dung chưa đầy đủ: {total}, {count}')
    db.execute("INSERT INTO bodyIndex(bodyIndex) VALUES ('optimize')")
    relationships = db.execute('SELECT count(*) FROM links').fetchone()[0]
    finish(db)
    return stage, dict(contentRows=total, readable=count, relationships=relationships)


if __name__ == '__main__':
    for directory in (CACHE, OUT, VOLUME):
        directory.mkdir(exist_ok=True, parents=True)
    reader = duckdb.connect(config={'threads': 2, 'memory_limit': '1GB'})
    archive = catalog(reader)
    from concurrent.futures import ProcessPoolExecutor
    with ProcessPoolExecutor(max_workers=4) as pool:
        stage, stats = volume(reader, pool)
    reader.close()
    stats.update(source=SOURCE, version=REV, snapshot=SNAPSHOT, records=171556, sha256=FILES)
    print(stats)
    stage.replace(VOLUME / 'content.sqlite')
    archive.replace(OUT / 'catalog.sqlite.gz')
    (OUT / 'source.json').write_text(json.dumps(stats, indent=2) + '\n', encoding='utf-8')
