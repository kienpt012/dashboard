"""Dựng các tờ khai hộ tịch tại Phụ lục 5 Thông tư số 04/2024/TT-BTP.

Công báo chỉ có tệp .doc. Hai tệp .docx cạnh đây do Word lưu lại từ hai tệp đó, chỉ giữ phần tờ khai,
bỏ đầu trang của Công báo và những kiểu không dùng.
"""
from copy import deepcopy
from hashlib import sha256
from pathlib import Path
import re
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lxml import etree as xml

from extract import DOC, W, content, parse, save
from mark import PRESERVE, build, row, token
from sheet import DOTS, Sheet, date, drop, gather, space, style, texts

VERSION = '2024-06-06'
RIGHT = 9356
VML = '{urn:schemas-microsoft-com:vml}'


def element(tag, **values):
    return xml.Element(W + tag, {W + k: str(v) for k, v in values.items()})


def leaders(node, *keys, stops=(), right=RIGHT):
    """Mỗi hàng chấm thành một khoá và một tab có chấm dẫn, chữ ngắn thì chấm tự chạy tới hết ô."""
    gather(node)
    # Hai hàng chấm trong cùng một đoạn chữ thì tách ra.
    for item in [t for t in texts(node) if len(DOTS.findall(t.text)) > 1]:
        cut = DOTS.search(item.text).end()
        rest = xml.Element(W + 't', {PRESERVE: 'preserve'})
        rest.text = item.text[cut:]
        item.text = item.text[:cut]
        item.addnext(rest)
    # Mục dài nhiều dòng không bị ngắt đôi giữa hai trang.
    first(node, 'keepLines')
    values = iter(keys)
    before = ''
    tabs = node.find(W + 'pPr/' + W + 'tabs')
    tabs[:] = [element('tab', val='left', leader='dot', pos=pos) for pos in (*stops, right)]
    for item in [n for n in node.iter(W + 't', W + 'tab') if n.getparent().tag == W + 'r']:
        if item.tag == W + 'tab':
            text = xml.Element(W + 't', {PRESERVE: 'preserve'})
            text.text = (' ' if before and not before.endswith(' ') else '') + token(next(values))
            item.addprevious(text)
            continue
        before = item.text or before
        dots = DOTS.search(item.text or '')
        if not dots:
            continue
        rest = item.text[dots.end():]
        item.text = item.text[:dots.start()] + ' ' + token(next(values))
        item.set(PRESERVE, 'preserve')
        item.addnext(element('tab'))
        if rest:
            after = xml.Element(W + 't', {PRESERVE: 'preserve'})
            after.text = rest
            item.getnext().addnext(after)
    if next(values, None) is not None:
        raise ValueError('Thiếu chỗ trống')


def ruled(mark, node, key, blank, around=''):
    """Khoá thay cho dấu tab đầu tiên của đoạn, để trống thì in hàng chấm thường."""
    tab = node.find('.//' + W + 'r/' + W + 'tab')
    tab.tag = W + 't'
    tab.set(PRESERVE, 'preserve')
    tab.text = around + token(key) + around
    mark.blanks[key] = blank


def fonts(lines):
    """Vài đoạn của mẫu gốc ghi tên kiểu chữ thay cho tên phông, máy không có tên đó sẽ hiện sang phông khác."""
    for node in [n for line in lines for n in line.iter(W + 'rFonts')]:
        for name, value in node.items():
            if value == 'Times New Roman Italic' or name == W + 'eastAsia' and value == 'Calibri':
                node.set(name, 'Times New Roman')


def first(p, name, value=None):
    """Thêm thuộc tính đoạn vào đúng chỗ theo lược đồ."""
    order = ['pStyle', 'keepNext', 'keepLines', 'pageBreakBefore', 'framePr', 'widowControl', 'numPr', 'pBdr', 'shd', 'tabs',
             'spacing', 'ind', 'jc', 'rPr']
    props = p.find(W + 'pPr')
    old = props.find(W + name)
    if old is not None:
        props.remove(old)
    item = element(name, **(value or {}))
    later = {W + tag for tag in order[order.index(name) + 1:]}
    after = next((n for n in props if n.tag in later), None)
    props.append(item) if after is None else after.addprevious(item)


def squares(node, *keys):
    """Ô vuông in sẵn là ký hiệu Wingdings 2, dấu X nằm đè trong ô."""
    for run in [r for r in node.iter(W + 'r') if r.find(W + 'sym') is not None]:
        holder = xml.Element(W + 'p')
        run.addprevious(holder)
        holder.append(run)
        Sheet.symbols(holder, keys[0], -211)
        style(holder[1], raised=2)
        keys = keys[1:]
        for part in list(holder):
            holder.addprevious(part)
        after = next((t for t in holder.itersiblings() if t.find(W + 't') is not None), None)
        node.remove(holder)
        # Dấu X rộng hơn phần còn lại của ô, chừa thêm một khoảng trước chữ kế tiếp.
        if after is not None:
            t = after.find(W + 't')
            t.text = '\u2009' + t.text
            t.set(PRESERVE, 'preserve')
    if keys:
        raise ValueError('Thiếu ô đánh dấu')


def inline_note(parts, start, stop, at):
    """Phần đề nghị cấp bản sao nằm ở chú thích cuối trang của Word. Đưa vào thân mẫu để điền được,
    số chú thích tự động đổi thành chữ, ô vuông dạng ảnh đổi thành ký hiệu cùng hình."""
    body = parts[DOC].find(W + 'body')
    reference, = [r for block in body[start:stop] for r in block.iter(W + 'footnoteReference')]
    note, = [n for n in parts['word/footnotes.xml'] if n.get(W + 'id') == reference.get(W + 'id')]
    paragraphs = list(note)
    run = reference.getparent()
    run.find(W + 'rPr').replace(run.find(W + 'rPr/' + W + 'rStyle'), element('vertAlign', val='superscript'))
    number = element('t')
    number.text = '1'
    run.replace(reference, number)
    for p in paragraphs:
        first(p, 'pStyle', {'val': 'Normal'})
        first(p, 'spacing', {'before': 0, 'after': 0})
        for old in list(p.iter(W + 'pict')):
            box = old.getparent()
            box.remove(old)
            props = box.find(W + 'rPr')
            props.remove(props.find(W + 'position'))
            for size in props:
                size.set(W + 'val', '30')
            box.append(element('sym', font='Wingdings 2', char='F0A3'))
    for p in reversed(paragraphs):
        body[at].addnext(p)


def opinions(body, at):
    """Hai khung chữ nổi ghi ý kiến có chiều cao cố định, ý kiến dài bị cắt mất phần cuối. Đổi thành bảng
    hai cột không viền ở đúng chỗ đó để hàng tự cao theo chữ và đẩy phần chú thích xuống."""
    parents, subject = [list(box) for box in body[at].iter(W + 'txbxContent')]
    table, props, grid, line = element('tbl'), element('tblPr'), element('tblGrid'), element('tr')
    props.extend([element('tblW', w=RIGHT, type='dxa'), element('tblLayout', type='fixed')])
    size = xml.SubElement(line, W + 'trPr')
    size.extend([element('cantSplit'), element('trHeight', val=2600)])
    # Các hàng chấm dưới cùng bị khung che, bản in gốc không có.
    for lines, shown, width, gap in ((subject, 2, 4920, 576), (parents, 3, RIGHT - 4920, 108)):
        if re.sub(r'[.…\s]', '', ''.join(content(p) for p in lines[shown:])):
            raise ValueError('Khung ý kiến còn chữ')
        grid.append(element('gridCol', w=width))
        cell = xml.SubElement(line, W + 'tc')
        look = xml.SubElement(cell, W + 'tcPr')
        look.append(element('tcW', w=width, type='dxa'))
        margins = xml.SubElement(look, W + 'tcMar')
        margins.extend([element('left', w=108, type='dxa'), element('right', w=gap, type='dxa')])
        cell.extend(lines[:shown])
    table.extend([props, grid, line])
    body.replace(body[at], table)


def person(nodes, prefix):
    """Họ tên, ngày sinh, nơi cư trú, giấy tờ tùy thân. Dòng chấm thứ hai bỏ đi, chữ dài tự xuống dòng."""
    nodes = iter(nodes)
    for key in ('Name', 'Date', *([] if prefix == 'self' else ['Gender']), 'Home', None, 'Paper', None):
        node = next(nodes)
        if key is None:
            drop(node)
        elif key == 'Gender':
            leaders(node, prefix + 'Gender', prefix + 'Ethnic', prefix + 'Nation', stops=(3300, 6100))
        else:
            leaders(node, prefix + key)


def recognition(mark, lines):
    mark.dots(lines[4], 'agency')
    space(lines[4])
    person(lines[5:11], 'self')
    leaders(lines[11], 'relation')
    person(lines[13:20], 'parent')
    mark.dots(lines[20], 'role')
    person(lines[21:28], 'child')
    gather(lines[28], lines[30])
    mark.dots(lines[28], 'taken')
    mark.dots(lines[30], 'signPlace', *date('sign'))
    opinion = deepcopy(lines[33])
    for run in opinion.findall(W + 'r'):
        opinion.remove(run)
    first(opinion, 'spacing', {'before': 0, 'line': 320, 'lineRule': 'exact'})
    run = xml.SubElement(opinion, W + 'r')
    xml.SubElement(run, W + 't').text = token('opinion')
    copies, count, notes = lines[35:38]
    lines[34].addnext(opinion)
    # Chừa chỗ để người đang là mẹ hoặc cha ghi ý kiến và ký.
    first(copies, 'spacing', {'before': 700, 'after': 0})
    squares(copies, 'copyYes', 'copyNo')
    mark.dots(count, 'copyCount')
    # Lời cam đoan, ngày lập và chỗ ký đi cùng nhau; phần cuối và chú thích mỗi phần nằm trọn trên một trang.
    for p in (*lines[28:33], lines[34], opinion, copies, notes, *lines[38:47]):
        first(p, 'keepNext')
        first(p, 'keepLines')


def correction(mark, lines):
    leaders(lines[5], 'agency', right=8000)
    person(lines[7:13], 'self')
    leaders(lines[13], 'relation')
    leaders(lines[15], 'work')
    person(lines[17:24], 'subject')
    leaders(lines[24], 'event')
    leaders(lines[25], 'eventPlace')
    gather(lines[26], lines[35])
    mark.dots(lines[26], *date('event'), 'eventNumber', 'eventBook')
    del mark.blanks['eventBook']
    leaders(lines[27], 'content')
    extra = lines[30].findall('.//' + W + 'r/' + W + 'tab')[-1]
    extra.getparent().remove(extra)
    leaders(lines[30], 'reason')
    squares(lines[33], 'copyYes', 'copyNo')
    mark.dots(lines[33], 'copyCount')
    line = lines[35]
    for tab in line.findall('.//' + W + 'r/' + W + 'tab'):
        tab.getparent().remove(tab)
    mark.dots(line, 'signPlace', *date('sign'))
    texts(line)[2].text = ''
    first(line, 'jc', {'val': 'right'})
    first(line, 'ind', {'firstLine': 0})
    subject, parents = [cell.findall(W + 'p') for cell in lines[39].iter(W + 'tc')]
    mark.dots(parents[1], 'parentsOpinion')
    ruled(mark, subject[1], 'subjectOpinion', mark.blanks['parentsOpinion'])
    # Chừa chỗ ký phía trên hai cột ý kiến và cuối mỗi cột.
    first(lines[38], 'spacing', {'before': 0, 'after': 0, 'line': 800, 'lineRule': 'exact'})
    for last in (subject[-1], parents[-1]):
        first(last, 'spacing', {'after': 700, 'line': 360, 'lineRule': 'exact'})
    first(lines[45], 'spacing', {'before': 120, 'after': 0})
    # Lời cam đoan, chữ ký và ý kiến nằm cùng một trang.
    for p in lines[32:39]:
        first(p, 'keepNext')
        first(p, 'keepLines')
    drop(*[lines[i] for i in (14, 28, 29, 31, *range(40, 45))])


def blank(*nodes):
    """Dòng chấm viết tiếp bỏ đi, chữ dài tự xuống dòng."""
    for node in nodes:
        for t in texts(node):
            if DOTS.sub('', t.text).strip(' .…'):
                raise ValueError('Dòng viết tiếp có chữ')
            t.text = ''
        drop(node)


def single(node, key, right=RIGHT):
    """Chỗ trống in bằng nhiều dấu tab hoặc lẫn tab với hàng chấm, chỉ giữ tab cuối."""
    runs = [n for n in node.iter(W + 't', W + 'tab') if n.getparent().tag == W + 'r']
    for item in runs:
        if item.tag == W + 't' and DOTS.fullmatch((item.text or '').strip()) or item.text == '.':
            item.text = ''
    for tab in [n for n in runs if n.tag == W + 'tab']:
        tab.getparent().remove(tab)
    end = xml.SubElement(xml.SubElement(node, W + 'r'), W + 'tab')
    last = [n for n in runs if n.tag == W + 't' and n.text][-1].getparent()
    props = last.find(W + 'rPr')
    if props is not None:
        props = deepcopy(props)
        for tag in ('b', 'bCs', 'vertAlign'):
            for old in props.findall(W + tag):
                props.remove(old)
        end.getparent().insert(0, props)
    first(node, 'tabs')
    leaders(node, key, right=right)


def placed(mark, line):
    """Nơi lập và ngày lập nằm trọn một dòng, dóng lề phải."""
    for tab in line.findall('.//' + W + 'r/' + W + 'tab'):
        tab.getparent().remove(tab)
    start = texts(line)[0]
    if not start.text.strip():
        start.text = ''
    gather(line)
    mark.dots(line, 'signPlace', *date('sign'))
    first(line, 'jc', {'val': 'right'})
    first(line, 'ind', {'firstLine': 0})
    for run in line.findall(W + 'r'):
        props = run.find(W + 'rPr')
        if props is not None and props.find(W + 'i') is None:
            (props.find(W + 'bCs') if props.find(W + 'bCs') is not None else props[0]).addnext(element('i'))


def roomy(table):
    """Hàng chữ ký cao cố định, nơi lập dài thì mất phần chữ ký. Cho hàng tự cao, bỏ các dòng trống ở cuối ô."""
    for line in table.iter(W + 'tr'):
        height = line.find(W + 'trPr/' + W + 'trHeight')
        if height is None:
            continue
        height.set(W + 'hRule', 'atLeast')
        for cell in line.findall(W + 'tc'):
            for p in reversed(cell.findall(W + 'p')):
                if content(p).strip():
                    break
                cell.remove(p)


def copies(mark, table):
    """Ô đề nghị cấp bản sao nằm trong cột trái của bảng chữ ký."""
    lines = [p for p in table.iter(W + 'p')]
    choice, = [p for p in lines if p.find('.//' + W + 'sym') is not None]
    squares(choice, 'copyYes', 'copyNo')
    count, = [p for p in lines if content(p).startswith('Số lượng')]
    gather(count)
    mark.dots(count, 'copyCount')


def closing(nodes, notes):
    """Lời cam đoan, ngày lập và chữ ký nằm cùng một trang, phần chú thích cũng không bị tách."""
    for note in notes:
        first(note, 'keepLines')
        if note is not notes[-1]:
            first(note, 'keepNext')
    for node in nodes:
        for line in node.iter(W + 'tr'):
            if line.find(W + 'trPr') is None:
                line.find(W + 'tc').addprevious(element('trPr'))
            line.find(W + 'trPr').insert(0, element('cantSplit'))
        if node.tag == W + 'p':
            first(node, 'keepNext')
            first(node, 'keepLines')


def paper(mark, theo, line):
    """Giấy tờ do nước ngoài cấp: tên, số, cơ quan, ngày cấp."""
    leaders(theo, 'decree')
    gather(line)
    items = list(line.iter(W + 't', W + 'br'))
    for t in items[[n.tag for n in items].index(W + 'br') + 1:]:
        t.text = (t.text or '').lstrip(' .…')
        if t.text:
            break
    mark.dots(line, 'decreeNumber', 'decreeDay', 'decreeMonth')
    mark.tabs(line, 'decreeBy', 'decreeYear')
    first(theo, 'keepNext')
    first(line, 'keepLines')


def guardianship(mark, lines):
    lines = lines[3:]
    leaders(lines[2], 'agency', right=7000)
    person(lines[4:10], 'self')
    person(lines[12:19], 'guardian')
    person(lines[20:27], 'ward')
    single(lines[27], 'reason')
    first(lines[27], 'keepLines')
    placed(mark, lines[29])
    copies(mark, lines[30])
    closing(lines[28:31], lines[31:40])


def ended(mark, lines):
    lines = lines[4:]
    leaders(lines[2], 'agency', right=7000)
    person(lines[4:10], 'self')
    single(lines[17], 'guardianPaper')
    blank(lines[18])
    leaders(lines[12], 'guardianName')
    leaders(lines[13], 'guardianDate')
    leaders(lines[14], 'guardianGender', 'guardianEthnic', 'guardianNation', stops=(3300, 6100))
    leaders(lines[15], 'guardianHome')
    person(lines[20:27], 'ward')
    leaders(lines[27], 'eventPlace')
    gather(lines[28])
    mark.dots(lines[28], *date('event'), 'eventNumber')
    mark.tabs(lines[28], 'eventBook')
    leaders(lines[29], 'reason')
    first(lines[29], 'keepLines')
    placed(mark, lines[32])
    copies(mark, lines[33])
    closing(lines[31:34], lines[41:51])
    drop(lines[16], lines[30], *lines[34:40])


def divorce(mark, lines):
    lines = lines[3:]
    leaders(lines[2], 'agency', right=7000)
    person(lines[4:10], 'self')
    leaders(lines[10], 'relation')
    mark.dots(lines[11], 'work')
    space(lines[11])
    subject = lines[12:19]
    person([*subject[:3], *subject[5:7], *subject[3:5]], 'subject')
    leaders(lines[19], 'exitHome')
    leaders(lines[21], 'married')
    gather(lines[23])
    mark.dots(lines[23], 'done')
    leaders(lines[24], 'spouseName')
    leaders(lines[25], 'spouseDate')
    leaders(lines[26], 'spouseGender', 'spouseEthnic', stops=(4600,))
    leaders(lines[27], 'spouseNation')
    leaders(lines[28], 'spousePaper')
    paper(mark, lines[30], lines[31])
    placed(mark, lines[34])
    copies(mark, lines[35])
    closing(lines[32:36], lines[41:50])
    drop(lines[20], lines[22], lines[29], *lines[36:41])


def marriage(mark, lines):
    lines = lines[4:]
    leaders(lines[2], 'agency', right=7000)
    person(lines[4:10], 'self')
    for cell, who in zip(lines[11].iter(W + 'tc'), ('bride', 'groom'), strict=True):
        p = cell.findall(W + 'p')
        leaders(p[0], who + 'Name', right=4536)
        leaders(p[2], who + 'Date', right=4536)
        # Cột hẹp, tách quốc tịch xuống dòng riêng để dân tộc và tên nước dài không tràn ô.
        nation = deepcopy(p[3])
        p[3].addnext(nation)
        half = next(i for i, r in enumerate(p[3].findall(W + 'r')) if content(r).strip().startswith('Quốc'))
        for q, extra in ((p[3], slice(half, None)), (nation, slice(half))):
            for run in q.findall(W + 'r')[extra]:
                q.remove(run)
        leaders(p[3], who + 'Ethnic', right=4536)
        leaders(nation, who + 'Nation', right=4536)
        leaders(p[4], who + 'Home', right=4536)
        single(p[7], who + 'Paper', right=4536)
        blank(p[1], *p[5:7], *p[8:])
    for height in lines[11].findall('.//' + W + 'trHeight'):
        height.getparent().remove(height)
    leaders(lines[12], 'certPlace')
    gather(lines[13], lines[14])
    mark.dots(lines[13], 'certName')
    mark.tabs(lines[13], 'certNumber')
    mark.dots(lines[14], 'certDay', 'certMonth')
    mark.tabs(lines[14], 'certYear')
    single(lines[15], 'before')
    blank(*lines[16:19])
    table = lines[21]
    line = table.findall('.//' + W + 'tc')[1].find(W + 'p')
    placed(mark, line)
    # Cột phải của bảng không đủ rộng cho cả nơi lập và ngày lập, ngày xuống dòng riêng.
    comma = next(t for t in texts(line) if t.text.lstrip().startswith(','))
    rest = element('t')
    rest.text = comma.text.split(',', 1)[1].lstrip()
    rest.set(PRESERVE, 'preserve')
    comma.text = ','
    comma.addnext(element('br'))
    comma.getnext().addnext(rest)
    copies(mark, table)
    roomy(table)
    closing(lines[19:22], lines[26:34])
    drop(*lines[22:26])


def otherwise(mark, lines):
    lines = lines[3:]
    leaders(lines[2], 'agency', right=7000)
    person(lines[4:10], 'self')
    leaders(lines[10], 'work')
    person(lines[12:19], 'subject')
    leaders(lines[19], 'content')
    paper(mark, lines[22], lines[23])
    placed(mark, lines[25])
    copies(mark, lines[26])
    closing(lines[24:27], lines[27:36])
    drop(*lines[20:22])


def newborn(mark, lines, words):
    """Người được khai sinh, người mẹ, người cha. words là số dòng chấm viết tiếp sau ngày sinh bằng chữ."""
    leaders(lines[0], 'childName')
    # Ngày sinh đủ ngày, tháng dài hơn hàng chấm in sẵn nên phần ghi bằng chữ nối liền sau đó.
    gather(lines[1])
    mark.dots(lines[1], 'childDate')
    leaders(lines[1], 'childWords')
    blank(*lines[2:2 + words])
    rest = lines[2 + words:]
    leaders(rest[0], 'childGender', 'childEthnic', 'childNation', stops=(3000, 6000))
    leaders(rest[1], 'birthPlace')
    if not content(rest[2]).strip():
        drop(rest.pop(2))
    leaders(rest[2], 'homeTown')
    for prefix, part in (('mother', rest[3:8]), ('father', rest[8:13])):
        leaders(part[0], prefix + 'Name')
        leaders(part[1], prefix + 'Date', prefix + 'Ethnic', prefix + 'Nation', stops=(3900, 6500))
        leaders(part[2], prefix + 'Home')
        drop(part[3])
        leaders(part[4], prefix + 'Paper')
    return rest[13:]


def birth(mark, lines):
    lines = lines[4:]
    leaders(lines[2], 'agency', right=7420)
    person(lines[4:10], 'self')
    leaders(lines[10], 'relation')
    wedding = newborn(mark, lines[12:30], 1)[0]
    gather(wedding)
    mark.dots(wedding, 'certNumber', 'certBook', *date('cert'), 'certPlace')
    first(wedding, 'keepLines')
    # Hàng chấm cuối không ngắt được, dóng đều hai lề thì dòng trên bị giãn chữ.
    first(wedding, 'jc', {'val': 'left'})
    placed(mark, lines[33])
    copies(mark, lines[34])
    closing(lines[30:35], lines[36:48])
    drop(lines[35])


def birth_again(mark, lines):
    lines = lines[4:]
    leaders(lines[2], 'agency', right=7420)
    person(lines[4:10], 'self')
    leaders(lines[10], 'relation')
    before, number = newborn(mark, lines[12:30], 1)
    leaders(before, 'regPlace')
    gather(number)
    mark.dots(number, 'regNumber', 'regBook', *date('reg'))
    space(number)
    for t in texts(number)[-4:]:
        t.text = re.sub(r'^ (?=\{\{reg(?:Month|Year))', '', t.text)
    placed(mark, lines[32])
    copies(mark, lines[35])
    closing(lines[30:36], lines[45:55])
    drop(*lines[36:45])
    # Chừa chỗ ký bên phải trước phần chú thích.
    first(lines[45], 'spacing', {'before': 900})


def wedding(mark, lines):
    lines = lines[4:]
    gather(lines[3])
    mark.dots(lines[3], 'agency')
    space(lines[3])
    table = lines[5]
    keys = ('Name', 'Date', 'Ethnic', 'Nation', 'Home', 'Paper', 'Order')
    for line, key in zip(table.findall(W + 'tr')[1:], keys, strict=True):
        row(line, (None, 'bride' + key, 'groom' + key))
        for p in line.iter(W + 'p'):
            first(p, 'jc', {'val': 'left'})
    placed(mark, lines[10])
    copies(mark, lines[13])
    closing(lines[7:14], lines[14:21])


def untab(line):
    for tab in line.findall('.//' + W + 'r/' + W + 'tab'):
        tab.getparent().remove(tab)
    gather(line)


def erase(line, after=''):
    """Bỏ hàng chấm viết tiếp của mục trên, là hàng chấm đầu tiên của dòng hoặc đứng ngay sau đoạn chữ after."""
    items = texts(line)
    if after:
        items = items[next(i for i, t in enumerate(items) if t.text.endswith(after)) + 1:]
    dots = next(t for t in items if DOTS.search(t.text))
    dots.text = DOTS.sub('', dots.text, count=1).lstrip()
    if not after:
        while not dots.text.strip():
            dots.text = ''
            dots = texts(line)[0]
        dots.text = dots.text.lstrip()


def death(mark, lines):
    lines = lines[3:]
    leaders(lines[1], 'agency', right=7000)
    person(lines[2:8], 'self')
    leaders(lines[8], 'relation')
    person(lines[10:17], 'dead')
    leaders(lines[17], 'deathHour', 'deathMinute', *date('death'), stops=(3220, 4340, 6440, 7840))
    leaders(lines[18], 'deathPlace')
    leaders(lines[20], 'deathCause')
    ruled(mark, lines[21], 'noticeNumber', '................', ' ')
    leaders(lines[21], 'noticeBy')
    untab(lines[22])
    erase(lines[22])
    mark.dots(lines[22], *date('notice'))
    placed(mark, lines[25])
    copies(mark, lines[26])
    closing(lines[23:27], lines[27:34])
    blank(lines[19])


def death_again(mark, lines):
    lines = lines[3:]
    leaders(lines[2], 'agency', right=7000)
    person(lines[3:9], 'self')
    leaders(lines[9], 'relation')
    person(lines[11:18], 'dead')
    untab(lines[18])
    erase(lines[18], 'phút,')
    mark.dots(lines[18], 'deathHour', 'deathMinute', *date('death'))
    leaders(lines[19], 'deathPlace')
    single(lines[21], 'deathCause')
    gather(lines[22])
    mark.dots(lines[22], 'regPlace', 'regDay', 'regMonth')
    space(lines[22])
    leaders(lines[22], 'regYear')
    leaders(lines[23], 'regNumber', 'regBook', stops=(6521,))
    placed(mark, lines[25])
    copies(mark, lines[26])
    closing(lines[24:27], lines[27:36])
    blank(lines[20])


def wedding_again(mark, lines):
    lines = lines[3:]
    leaders(lines[2], 'agency', right=7420)
    for key, at in (('Name', 4), ('Date', 5), ('Home', 6), ('Paper', 8)):
        leaders(lines[at], 'self' + key)
    for prefix, part in (('wife', lines[12:18]), ('husband', lines[20:26])):
        leaders(part[0], prefix + 'Name')
        leaders(part[1], prefix + 'Date')
        leaders(part[2], prefix + 'Ethnic', prefix + 'Nation', stops=(4700,))
        leaders(part[3], prefix + 'Home')
        leaders(part[5], prefix + 'Paper')
    leaders(lines[29], 'regPlace')
    erase(lines[30])
    leaders(lines[30], *date('reg'), stops=(1900, 3500), right=5200)
    extra = lines[31].findall('.//' + W + 'r/' + W + 'tab')[-1]
    extra.getparent().remove(extra)
    leaders(lines[31], 'regNumber', 'regBook', stops=(6521,))
    placed(mark, lines[34])
    copies(mark, lines[35])
    closing(lines[32:36], lines[39:47])
    blank(lines[7], *lines[9:11], lines[16], *lines[18:20], lines[24], *lines[26:29], *lines[36:39])


def frames(blocks):
    """Word chỉ khai kiểu khung chữ ở khung đầu tiên của cả tệp. Chỗ đó nằm ngoài tờ khai nên đã bị bỏ,
    phải khai lại thì khung dán ảnh mới có viền."""
    boxes = [n for block in blocks for n in block.iter(VML + 'shape') if n.get('type') == '#_x0000_t202']
    if boxes and not any(n.get('id') == '_x0000_t202' for block in blocks for n in block.iter(VML + 'shapetype')):
        boxes[0].addprevious(xml.fromstring(
            '<v:shapetype xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"'
            ' id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe">'
            '<v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>'))


def prepare(source, digest, target, number, start, stop):
    if sha256(source.read_bytes()).hexdigest() != digest:
        raise ValueError('Nguồn đã đổi, cần kiểm tra lại')
    with ZipFile(source) as archive:
        parts = {name: parse(archive.read(name)) for name in archive.namelist()}
    body = parts[DOC].find(W + 'body')
    if number == 6:
        inline_note(parts, start, stop, start + 34)
    if number == 17:
        opinions(body, start + 39)
    frames(body[start:stop])
    # Ngắt cột trước tiêu đề không thuộc mẫu.
    for br in body[start].findall('.//' + W + 'br'):
        br.getparent().remove(br)
    save(target, parts)
    return sha256(target.read_bytes()).hexdigest()


def main():
    one = ('04-2024-tt-btp-1.docx', 'ceec9d8ad2254b8be7e330e55d2bf6307bc8e647135c6b03649b81b1de72bc33')
    two = ('04-2024-tt-btp-2.docx', '14587a665bb0cbe58bb561869a6c866480414512244f42e43bb6f6ced3f7710d')
    for form, (name, digest), number, start, stop, title, fill in [
        ('ht-cmc', one, 6, 237, 285, 'TỜ KHAI ĐĂNG KÝ NHẬN CHA, MẸ, CON', recognition),
        ('ht-tdcc', two, 17, 173, 231, 'TỜ KHAI ĐĂNG KÝ VIỆC THAY ĐỔI, CẢI CHÍNH, BỔ SUNG THÔNG TIN HỘ TỊCH, '
         'XÁC ĐỊNH LẠI DÂN TỘC', correction),
        ('ht-gh', one, 4, 136, 179, 'TỜ KHAI ĐĂNG KÝ GIÁM HỘ', guardianship),
        ('ht-cdgh', one, 5, 182, 237, 'TỜ KHAI ĐĂNG KÝ CHẤM DỨT GIÁM HỘ', ended),
        ('ht-gckh', one, 8, 343, 381, 'TỜ KHAI GHI CHÚ KẾT HÔN ', marriage),
        ('ht-gcly', one, 9, 381, 434, 'TỜ KHAI GHI CHÚ LY HÔN', divorce),
        ('ht-khac', one, 13, 577, 616, 'TỜ KHAI GHI VÀO SỔ HỘ TỊCH CÁC VIỆC H\u00d4\u0323 TI\u0323CH KHÁC', otherwise),
        ('ht-ks', one, 1, 0, 52, 'TỜ KHAI ĐĂNG KÝ KHAI SINH', birth),
        ('ht-kh', one, 2, 52, 77, 'TỜ KHAI ĐĂNG KÝ KẾT HÔN', wedding),
        ('ht-kt', one, 3, 81, 118, 'TỜ KHAI ĐĂNG KÝ KHAI TỬ', death),
        ('ht-ksl', two, 14, 14, 73, 'TỜ KHAI ĐĂNG KÝ LẠI KHAI SINH', birth_again),
        ('ht-khl', two, 15, 73, 123, 'TỜ KHAI ĐĂNG KÝ LẠI KẾT HÔN', wedding_again),
        ('ht-ktl', two, 16, 125, 164, 'TỜ KHAI ĐĂNG KÝ LẠI KHAI TỬ', death_again),
    ]:
        if len(sys.argv) > 1 and form not in sys.argv[1:]:
            continue

        def mark(marker, at, fill=fill, span=range(start, stop)):
            lines = [at(i) for i in span]
            fill(Sheet(marker.blanks), lines)
            fonts(lines)

        with TemporaryDirectory() as folder:
            target = Path(folder) / name
            digest = prepare(Path(__file__).with_name(name), digest, target, number, start, stop)
            build(form, VERSION, target, digest, start, stop, title, mark)


if __name__ == '__main__':
    main()
