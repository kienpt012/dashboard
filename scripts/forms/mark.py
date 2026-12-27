"""Đặt khoá {{ten}} vào chỗ trống của mẫu Word và ghi lại dấu kiểm. Chữ của mẫu không đổi."""
from copy import deepcopy
from hashlib import sha256
from pathlib import Path
import json
import re
import sys

from lxml import etree as xml

from extract import DOC, W, content, extract, save

DATA = Path(__file__).resolve().parents[2] / 'apps/api/data/forms'
PRESERVE = '{http://www.w3.org/XML/1998/namespace}space'
WPS = '{http://schemas.microsoft.com/office/word/2010/wordprocessingShape}'
TOKEN = re.compile(r'\{\{(\w+(?:\{i\}\w*)?)\}\}')
if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')


def token(key):
    return '{{' + key + '}}'


class Marker:
    def __init__(self):
        # Chỗ chấm nguyên gốc, dùng lại khi người khai để trống.
        self.blanks = {}

    def dots(self, node, *keys):
        values = iter(keys)

        def put(match):
            key = next(values)
            if key is None:
                return match[0]
            self.blanks[key] = match[0]
            return token(key)

        for t in node.iter(W + 't'):
            text = re.sub(r'[.…]{2,}', put, t.text or '')
            text = re.sub(r'(?<=[^\W\d_])(?=\{\{)|(?<=\}\})(?=[^\W\d_])', ' ', text)
            if text != t.text:
                t.text = text
                t.set(PRESERVE, 'preserve')
        if next(values, 0) != 0:
            raise ValueError('Thiếu chỗ trống')

    @staticmethod
    def tabs(node, *keys):
        """Chèn trước dấu tab để giữ hàng chấm có sẵn của mẫu."""
        for tab, key in zip(node.findall('.//' + W + 'r/' + W + 'tab'), keys, strict=True):
            t = xml.Element(W + 't', {PRESERVE: 'preserve'})
            tab.addprevious(t)
            t.text = '\ue000'
            before = content(node).split('\ue000')[0]
            t.text = ('' if before.endswith(' ') else ' ') + token(key)

    def date(self, node, day, month, year):
        """Dòng ngày sinh dùng tab thay chỗ chấm."""
        for tab, key, blank in zip(node.findall('.//' + W + 'r/' + W + 'tab'), (day, month, year),
                                   ('……', '……', '………'), strict=True):
            tab.tag = W + 't'
            tab.set(PRESERVE, 'preserve')
            tab.text = token(key)
            self.blanks[key] = blank


def row(table_row, keys, size=None):
    """Điền một dòng bảng. Cột có khoá None, chẳng hạn cột chữ ký, để trống."""
    cells = list(table_row.iter(W + 'tc'))
    if len(cells) != len(keys):
        raise ValueError('Số cột đã thay đổi')
    for cell, key in zip(cells, keys):
        if not key:
            continue
        p = cell.find(W + 'p')
        props = p.find(W + 'pPr')
        for tag in ('ind', 'tabs'):
            node = props.find(W + tag)
            if node is not None:
                props.remove(node)
        align = props.find(W + 'jc')
        if align is not None:
            align.set(W + 'val', 'center')
        run = xml.SubElement(p, W + 'r')
        style = props.find(W + 'rPr')
        if style is not None:
            style = deepcopy(style)
            run.append(style)
            if size:
                for tag in ('sz', 'szCs'):
                    node = style.find(W + tag)
                    if node is not None:
                        node.set(W + 'val', str(size))
        xml.SubElement(run, W + 't').text = token(key)


def narrow(table):
    """Bảng nhiều cột hẹp, thu lề ô để họ tên và địa chỉ không bị ngắt giữa chữ."""
    props = table.find(W + 'tblPr')
    margins = props.find(W + 'tblCellMar')
    if margins is None:
        margins = xml.Element(W + 'tblCellMar')
        after = props.find(W + 'tblLook')
        if after is None:
            props.append(margins)
        else:
            after.addprevious(margins)
    for side in ('left', 'right'):
        node = margins.find(W + side)
        if node is None:
            node = xml.SubElement(margins, W + side)
        node.set(W + 'w', '28')
        node.set(W + 'type', 'dxa')


def check(node, *keys):
    """Giữ toạ độ hình chữ nhật gốc, đặt dấu X vào giữa hình."""
    for shape, key in zip(node.iter(WPS + 'wsp'), keys, strict=True):
        props = shape.find(WPS + 'bodyPr')
        for side in 'lrtb':
            props.set(side + 'Ins', '0')
        props.set('anchor', 'ctr')
        box = xml.Element(WPS + 'txbx')
        props.addprevious(box)
        p = xml.SubElement(xml.SubElement(box, W + 'txbxContent'), W + 'p')
        pr = xml.SubElement(p, W + 'pPr')
        xml.SubElement(pr, W + 'spacing', {W + 'before': '0', W + 'after': '0', W + 'line': '260',
                                        W + 'lineRule': 'exact'})
        xml.SubElement(pr, W + 'jc', {W + 'val': 'center'})
        r = xml.SubElement(p, W + 'r')
        xml.SubElement(xml.SubElement(r, W + 'rPr'), W + 'sz', {W + 'val': '24'})
        xml.SubElement(r, W + 't').text = token(key)


def build(form, version, source, digest, start, stop, title, mark, number=1):
    """Ghi source.docx, template.docx rồi cập nhật dấu kiểm và chỗ chấm trong form.json."""
    target = DATA / form / version
    target.mkdir(parents=True, exist_ok=True)
    parts = extract(source, digest, start, stop, title, number)
    save(target / 'source.docx', parts)
    body = parts[DOC].find(W + 'body')
    before = content(body)
    marker = Marker()
    mark(marker, lambda index: body[index - start])
    plain = re.compile(r'[.…\s]')
    if plain.sub('', before) != plain.sub('', TOKEN.sub('', content(body))):
        raise ValueError('Chữ trong mẫu đã đổi')
    save(target / 'template.docx', parts)
    path = target / 'form.json'
    if not path.exists():
        return print(form, 'chưa có khai báo')
    data = json.loads(path.read_text('utf-8'))
    used = set(TOKEN.findall(content(body)))
    if used != set(data['fill']):
        raise ValueError('Khoá không khớp khai báo: ' + ', '.join(sorted(used ^ set(data['fill']))))
    for key, blank in marker.blanks.items():
        data['fill'][key]['blank'] = blank
    data['files'] = {name: sha256((target / (name + '.docx')).read_bytes()).hexdigest()
                     for name in ('source', 'template')}
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + '\n', 'utf-8', newline='\n')
    print(form, version, 'đã dựng')
