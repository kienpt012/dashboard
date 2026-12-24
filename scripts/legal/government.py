"""Read public search result pages up to the date of the VBPL snapshot."""
import datetime as dt
import gzip
import json
import re
import time
from http.cookiejar import CookieJar
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import build_opener, HTTPCookieProcessor

from lxml import html

PORTAL = 'https://vanban.chinhphu.vn'
URL = PORTAL + '/he-thong-van-ban?classid=1&mode=1'
OUT = Path(__file__).resolve().parents[2] / 'apps/api/data/laws'
SINCE = dt.date.fromisoformat(json.loads((OUT / 'source.json').read_text('utf-8'))['snapshot'])


def collect():
    session = build_opener(HTTPCookieProcessor(CookieJar()))
    session.addheaders = [('User-Agent', 'IOC-public-catalog/1.0')]
    payload = None
    records = {}
    for page in range(1, 101):
        if page > 1:
            time.sleep(1)
        with session.open(URL, data=payload, timeout=25) as response:
            if response.geturl().split('?')[0] != URL.split('?')[0]:
                raise ValueError('Địa chỉ danh mục đã thay đổi')
            root = html.fromstring(response.read(4_000_000), parser=html.HTMLParser(encoding='utf-8'))
        table = root.xpath('//table[contains(@class,"search-result")]')[0]
        rows = table.xpath('.//tr[td/a/span[@class="code"]]')
        if not rows:
            raise ValueError('Không có dòng dữ liệu')
        older = 0
        for row in rows:
            code = row.xpath('td/a/span[@class="code"]')[0].text_content().strip()
            title = row.xpath('td/a/span[@class="substract"]')[0].text_content().strip()
            issued = row.xpath('td/span[@class="issued-date"]')[0].text_content().strip()
            date = dt.datetime.strptime(issued, '%d/%m/%Y').date()
            path = row.xpath('td/a/@href')[0]
            doc_id = re.fullmatch(r'/\?pageid=27160&docid=(\d+)&classid=1', path)
            if not doc_id or not title or not code:
                raise ValueError('Cần kiểm tra lại nguồn hoặc số hiệu')
            key = doc_id.group(1)
            if date <= SINCE:
                older += 1
                continue
            if key in records:
                raise ValueError('Có dữ liệu trùng giữa các trang, cần đồng bộ lại')
            files = [f for f in row.xpath('.//div[@class="bl-doc-file"]/a/@href')
                     if f.startswith('https://datafiles.chinhphu.vn/')]
            records[key] = dict(id='cp-' + key, code=code, issued=issued, title=title, url=PORTAL + path, files=files)
        print(f'Trang {page} · {len(records)} mục · {issued}', flush=True)
        if older == len(rows):
            return list(records.values())
        next_page = f'Page${page + 1}'
        link = next((href for href in table.xpath('.//tr[@class="grid-pager"]//a/@href')
                     if "'" + next_page + "'" in href), '')
        match = re.search(r"__doPostBack\('([\w$]+)','Page\$\d+'\)", link)
        if not match:
            raise ValueError('Không xác định được trang tiếp theo')
        fields = dict(root.forms[0].form_values())
        fields.update(__EVENTTARGET=match.group(1), __EVENTARGUMENT=next_page)
        payload = urlencode(fields).encode('ascii')
    raise ValueError('Chưa duyệt đủ các trang đến ngày của bản chụp')


if __name__ == '__main__':
    items = collect()
    if items:
        archive = OUT / 'government.json.gz'
        staging = archive.with_suffix('.tmp')
        bundle = dict(source=URL, fetchedAt=dt.datetime.now(dt.timezone.utc).isoformat(), since=SINCE.isoformat(), items=items)
        staging.write_bytes(gzip.compress(json.dumps(bundle, ensure_ascii=False).encode('utf-8'), mtime=0))
        staging.replace(archive)
