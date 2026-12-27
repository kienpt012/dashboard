"""Phần dùng chung khi dựng mẫu: hàng chấm, ô vuông in sẵn, bảng, chữ ký và ngắt trang."""
from copy import deepcopy
import re

from lxml import etree as xml

from extract import W, content
from mark import PRESERVE, Marker, narrow, row, token

FONT = 'Times New Roman'
# Hàng chấm có thể bị ngắt bằng dấu cách, vẫn là một chỗ trống.
DOTS = re.compile(r'[.…](?:[.…]|\s+(?=[.…]))+')


def texts(node):
    return [t for t in node.iter(W + 't') if t.text]


def style(run, spacing=None, size=None, raised=None, bold=False):
    props = run.find(W + 'rPr')
    if props is None:
        props = xml.Element(W + 'rPr')
        run.insert(0, props)
    fonts = props.find(W + 'rFonts')
    if fonts is None:
        fonts = xml.Element(W + 'rFonts')
        props.insert(0, fonts)
    for kind in ('ascii', 'hAnsi', 'eastAsia', 'cs'):
        fonts.set(W + kind, FONT)
    if bold:
        for tag in ('b', 'i'):
            for old in props.findall(W + tag):
                props.remove(old)
        fonts.addnext(xml.Element(W + 'b'))
    # Thứ tự thẻ theo lược đồ: spacing, w, kern, position, sz, szCs.
    order = ['spacing', 'w', 'kern', 'position', 'sz', 'szCs', 'highlight', 'u', 'effect', 'bdr', 'shd', 'fitText',
             'vertAlign', 'rtl', 'cs', 'em', 'lang', 'eastAsianLayout', 'specVanish', 'oMath']
    for tag, value in [('spacing', spacing), ('position', raised), ('sz', size), ('szCs', size)]:
        if value is None:
            continue
        old = props.find(W + tag)
        if old is not None:
            props.remove(old)
        item = xml.Element(W + tag, {W + 'val': str(value)})
        later = {W + name for name in order[order.index(tag) + 1:]}
        after = next((n for n in props if n.tag in later or not n.tag.startswith(W)), None)
        if after is None:
            props.append(item)
        else:
            after.addprevious(item)


class Sheet(Marker):
    def __init__(self, blanks):
        super().__init__()
        self.blanks = blanks

    def dots(self, node, *keys):
        """Đặt khoá vào từng hàng chấm theo thứ tự, None giữ nguyên hàng chấm."""
        values = iter(keys)

        def put(match):
            key = next(values)
            if key is None:
                return match[0]
            # Bớt hai dấu chấm bù cho dấu cách thêm quanh khoá, dòng in sẵn không bị xuống hàng.
            self.blanks[key] = match[0][:-2] if len(match[0]) > 9 else match[0]
            return token(key)

        before = ''
        for t in texts(node):
            text = DOTS.sub(put, t.text)
            text = re.sub(r'(?<=\}\})\s*/\s*(?=\{\{)', '/', text)
            text = re.sub(r'(?<=[^\W\d_]|[:.])(?=\{\{)|(?<=\}\})(?=[^\W\d_])', ' ', text)
            if text.startswith('{{') and re.search(r'[^\W\d_]$|:$', before) or before.endswith('}}') and text[0].isalpha():
                text = ' ' + text
            before = text
            if text != t.text:
                t.text = text
                t.set(PRESERVE, 'preserve')
        if next(values, 0) != 0:
            raise ValueError('Thiếu chỗ trống')

    @staticmethod
    def boxes(node, *keys):
        """Giữ ô vuông in sẵn, dấu X nằm đè trong ô. Khi không chọn, khoá trả về khoảng trắng rộng bằng dấu X."""
        values = iter(keys)
        for run in list(node.iter(W + 'r')):
            if not any('□' in (t.text or '') for t in run.findall(W + 't')):
                continue
            props = run.find(W + 'rPr')
            pieces = []

            def piece():
                new = xml.Element(W + 'r')
                if props is not None:
                    new.append(deepcopy(props))
                pieces.append(new)
                return new

            def write(target, text):
                xml.SubElement(target, W + 't', {PRESERVE: 'preserve'}).text = text

            current = piece()
            for child in run:
                if child.tag == W + 'rPr':
                    continue
                if child.tag != W + 't':
                    current.append(deepcopy(child))
                    continue
                for i, text in enumerate(child.text.split('□')):
                    if i:
                        box, mark = piece(), piece()
                        style(box, spacing=-173)
                        write(box, '□')
                        style(mark, size=24, raised=-1, bold=True)
                        write(mark, token(next(values)))
                        current = piece()
                    if text:
                        write(current, text)
            for new in pieces:
                if any(n.tag != W + 'rPr' for n in new):
                    run.addprevious(new)
            run.getparent().remove(run)
        if next(values, None) is not None:
            raise ValueError('Thừa ô đánh dấu')

    @staticmethod
    def symbols(node, key, width=-173):
        """Ô vuông là ký hiệu in sẵn, không phải chữ, dấu X cũng nằm đè trong ô."""
        symbol, = node.iter(W + 'sym')
        box = symbol.getparent()
        mark = xml.Element(W + 'r')
        if box.find(W + 'rPr') is not None:
            mark.append(deepcopy(box.find(W + 'rPr')))
        style(box, spacing=width)
        style(mark, size=24, raised=-1, bold=True)
        xml.SubElement(mark, W + 't', {PRESERVE: 'preserve'}).text = token(key)
        box.addnext(mark)


def gather(*nodes):
    """Hàng chấm bị chia ra nhiều đoạn chữ liền nhau thì gộp về đoạn đầu."""
    for node in nodes:
        last = None
        for t in texts(node):
            if last is not None and last.text[-1] in '.…':
                rest = t.text.lstrip('.…')
                last.text += t.text[:len(t.text) - len(rest)]
                t.text = rest
                t.set(PRESERVE, 'preserve')
            if t.text:
                last = t


def space(node):
    """Khoá đứng ngay sau dấu ngoặc hoặc số chú thích thì thêm dấu cách."""
    for t in texts(node):
        if t.text.startswith('{{'):
            t.text = ' ' + t.text
            t.set(PRESERVE, 'preserve')


def keep(table):
    """Không ngắt một dòng sang hai trang, dòng tiêu đề đi cùng dòng đầu."""
    for line in table.findall(W + 'tr'):
        props = line.find(W + 'trPr')
        if props is None:
            props = xml.Element(W + 'trPr')
            line.find(W + 'tc').addprevious(props)
        props.insert(0, xml.Element(W + 'cantSplit'))
    for line in table.findall(W + 'tr')[:-3]:
        for p in line.iter(W + 'p'):
            p.find(W + 'pPr').insert(0, xml.Element(W + 'keepNext'))


def drop(*nodes):
    """Bỏ đoạn trống thừa để phần cuối không bị đẩy sang trang riêng."""
    for node in nodes:
        if node.tag != W + 'p' or content(node).strip() or node.find('.//' + W + 'sectPr') is not None:
            raise ValueError('Đoạn không trống')
        node.getparent().remove(node)


def signature(mark, table):
    """Nới cột ngày lập để địa danh và ngày nằm trên một dòng."""
    mark.dots(table.find(W + 'tr').findall(W + 'tc')[-1], 'signPlace', *date('sign'))
    widths = ['4250', '4820']
    for column, width in zip(table.iter(W + 'gridCol'), widths, strict=True):
        column.set(W + 'w', width)
    for line in table.findall(W + 'tr'):
        for cell, width in zip(line.findall(W + 'tc'), widths, strict=True):
            cell.find(W + 'tcPr/' + W + 'tcW').set(W + 'w', width)
            for side in ('left', 'right'):
                cell.find(W + 'tcPr/' + W + 'tcMar/' + W + side).set(W + 'w', '0')


def together(p):
    """Ghi chú cuối mẫu không bị cắt đôi giữa hai trang."""
    props = p.find(W + 'pPr')
    line = xml.Element(W + 'keepLines')
    before = next((n for n in props if n.tag not in (W + 'pStyle', W + 'keepNext')), None)
    props.append(line) if before is None else before.addprevious(line)


def follow(*nodes):
    """Giữ các dòng cuối cùng trang với chỗ ký."""
    for node in nodes:
        props = node.find(W + 'pPr')
        if props.find(W + 'keepNext') is None:
            props.insert(0, xml.Element(W + 'keepNext'))


def resize(table, widths):
    """Chia lại bề rộng cột, tổng không đổi, để số định danh và ngày sinh không bị ngắt."""
    columns = list(table.iter(W + 'gridCol'))
    if sum(int(c.get(W + 'w')) for c in columns) != sum(widths):
        raise ValueError('Bề rộng bảng đã thay đổi')
    for column, width in zip(columns, widths, strict=True):
        column.set(W + 'w', str(width))
    for line in table.findall(W + 'tr'):
        at = 0
        for cell in line.findall(W + 'tc'):
            span = cell.find(W + 'tcPr/' + W + 'gridSpan')
            count = 1 if span is None else int(span.get(W + 'val'))
            cell.find(W + 'tcPr/' + W + 'tcW').set(W + 'w', str(sum(widths[at:at + count])))
            at += count


def list_rows(table, name, more, columns, size=None):
    """Hai dòng in sẵn số 1, 2 dành cho hai người đầu, dòng ba chấm lặp cho người thứ ba trở đi."""
    narrow(table)
    keep(table)
    first, second, rest = lines = table.findall(W + 'tr')[-3:]
    row(first, [None] + [name + '1' + c for c in columns])
    row(second, [None] + [name + '2' + c for c in columns])
    cell = rest.find(W + 'tc')
    dots, = texts(cell)
    dots.text = token(more + '{i}Seq')
    row(rest, [None] + [more + '{i}' + c for c in columns])
    for run in [run for line in lines if size for run in line.iter(W + 'r')]:
        style(run, size=size)


def date(prefix):
    return [prefix + part for part in ('Day', 'Month', 'Year')]
