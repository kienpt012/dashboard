"""Dựng bốn tờ khai ghi vào Sổ hộ tịch việc đã giải quyết ở nước ngoài, Phụ lục 5 Thông tư số 04/2024/TT-BTP:
khai sinh, khai tử, nuôi con nuôi, giám hộ và nhận cha, mẹ, con. Tờ khai các việc hộ tịch khác nằm ở template.py."""
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

from lxml import etree as xml

sys.dont_write_bytecode = True
from template import (VERSION, closing, copies, element, erase, first, leaders, newborn, paper, person, placed, prepare,
                      single, untab)
from extract import W, content
from mark import build
from sheet import FONT, Sheet, date, drop, gather, space, texts


def clear(line):
    """Dòng viết tiếp in bằng hàng chấm, bỏ chấm để dòng trên tự xuống hàng."""
    for t in texts(line):
        if t.text.strip(' .…'):
            raise ValueError('Dòng viết tiếp có chữ')
        t.text = ''


def fonts(lines):
    """Vài chỗ ghi tên phông là Times New Roman Bold, Times New Roman Italic. Máy không có tên này sẽ thay bằng phông khác,
    trong khi đoạn chữ đã có kiểu đậm, nghiêng."""
    for node in [n for line in lines for n in line.iter(W + 'rFonts')]:
        for name, value in node.items():
            if value in (FONT + ' Bold', FONT + ' Italic'):
                node.set(name, FONT)


def columns(lines):
    """Tên dân tộc dài như Bru-Vân Kiều vượt cột giữa thì mục quốc tịch bị đẩy ra ngoài lề, nên nới cột này."""
    for line in lines:
        tabs = line.find(W + 'pPr/' + W + 'tabs')
        if 'Ethnic}}' in content(line) and len(tabs) == 3:
            for tab, stop in zip(tabs, (2700, 6100) if 'Giới tính' in content(line) else (3300, 6350)):
                tab.set(W + 'pos', str(stop))


def birth(mark, lines):
    lines = lines[3:]
    leaders(lines[1], 'agency', right=7420)
    person(lines[3:9], 'self')
    single(lines[9], 'relation')
    place, number = newborn(mark, lines[11:29], 1)
    leaders(place, 'regPlace')
    gather(number)
    mark.dots(number, 'certNumber', *date('cert'))
    space(number)
    # Ngày cấp viết liền dạng 12/05/2021.
    for t in texts(number)[-2:]:
        t.text = t.text.strip()
    first(number, 'keepLines')
    placed(mark, lines[31])
    copies(mark, lines[32])
    # Phần đề nghị cấp bản sao nằm trong bảng lồng, nới hết cột để hai ô vuông cùng một dòng.
    outer, inner = lines[32], lines[32].find('.//' + W + 'tc/' + W + 'tbl')
    width = outer.find(W + 'tblGrid/' + W + 'gridCol').get(W + 'w')
    for node in (inner.find(W + 'tblPr/' + W + 'tblW'), *inner.iter(W + 'gridCol', W + 'tcW')):
        node.set(W + 'w', width)
    for cell in inner.iter(W + 'tcPr'):
        margin = xml.SubElement(cell, W + 'tcMar')
        margin.append(element('right', w=0, type='dxa'))
    closing(lines[29:33], lines[42:51])
    drop(*lines[33:42])


def death(mark, lines):
    lines = lines[3:]
    leaders(lines[2], 'agency', right=7000)
    person(lines[3:9], 'self')
    leaders(lines[9], 'relation')
    person(lines[11:18], 'dead')
    leaders(lines[18], 'deathHour', 'deathMinute', *date('death'), stops=(3220, 4340, 6440, 7840))
    leaders(lines[19], 'deathPlace')
    leaders(lines[20], 'deathCause')
    paper(mark, lines[21], lines[22])
    placed(mark, lines[25])
    copies(mark, lines[26])
    closing(lines[23:27], lines[27:35])


def adoption(mark, lines):
    lines = lines[3:]
    leaders(lines[2], 'agency', right=7000)
    clear(lines[9])
    person(lines[4:10], 'self')
    person(lines[11:18], 'child')
    for prefix, part in (('mother', lines[19:24]), ('father', lines[24:29])):
        leaders(part[0], prefix + 'Name')
        # Ngày sinh đủ ngày, tháng, năm không vừa cột nên dân tộc, quốc tịch viết nối liền.
        gather(part[1])
        mark.dots(part[1], prefix + 'Date', prefix + 'Ethnic')
        space(part[1])
        leaders(part[1], prefix + 'Nation')
        leaders(part[2], prefix + 'Home')
        drop(part[3])
        leaders(part[4], prefix + 'Paper')
    # Tên giấy tờ, số, cơ quan cấp và ngày cấp nằm trên ba dòng, hai chỗ viết tiếp bỏ đi.
    name, number, issued = lines[29:32]
    leaders(name, 'decree')
    gather(number)
    erase(number)
    mark.dots(number, 'decreeNumber')
    leaders(number, 'decreeBy')
    untab(issued)
    line_break, = issued.iter(W + 'br')
    line_break.getparent().remove(line_break)
    mark.dots(issued, *date('decree'))
    for line in (name, number):
        first(line, 'keepNext')
    placed(mark, lines[34])
    copies(mark, lines[35])
    closing(lines[32:36], lines[36:47])


def relation(mark, lines):
    lines = lines[3:]
    leaders(lines[2], 'agency', right=7000)
    person(lines[4:10], 'self')
    gather(lines[10], lines[18])
    mark.dots(lines[10], 'work')
    space(lines[10])
    person(lines[11:18], 'first')
    mark.dots(lines[18], 'role')
    space(lines[18])
    # Họ tên người thứ hai in cả hàng chấm lẫn dấu tab.
    extra = lines[19].findall('.//' + W + 'r/' + W + 'tab')[-1]
    extra.getparent().remove(extra)
    person(lines[19:26], 'second')
    paper(mark, lines[26], lines[27])
    placed(mark, lines[30])
    copies(mark, lines[31])
    closing(lines[28:32], lines[33:46])
    drop(lines[32])


def main():
    name = '04-2024-tt-btp-1.docx'
    source = 'ceec9d8ad2254b8be7e330e55d2bf6307bc8e647135c6b03649b81b1de72bc33'
    for form, number, start, stop, title, fill in [
        ('ht-gcks', 7, 289, 343, 'TỜ KHAI GHI VÀO SỔ HỘ TỊCH VIỆC KHAI SINH', birth),
        ('ht-gckt', 10, 434, 472, 'TỜ KHAI GHI VÀO SỔ HỘ TỊCH VIỆC KHAI TỬ ', death),
        ('ht-gcnc', 11, 478, 528, 'TỜ KHAI GHI VÀO SỔ HỘ TỊCH VIỆC NUÔI CON NUÔI ', adoption),
        ('ht-gcgh', 12, 528, 577, 'TỜ KHAI GHI VÀO SỔ HỘ TỊCH VIỆC GIÁM HỘ, NHẬN CHA, MẸ, CON ', relation),
    ]:
        if len(sys.argv) > 1 and form not in sys.argv[1:]:
            continue
        with TemporaryDirectory() as folder:
            target = Path(folder) / name
            digest = prepare(Path(__file__).with_name(name), source, target, number, start, stop)

            def mark(marker, at):
                lines = [at(i) for i in range(start, stop)]
                fonts(lines)
                fill(Sheet(marker.blanks), lines)
                columns(lines)

            build(form, VERSION, target, digest, start, stop, title, mark)


if __name__ == '__main__':
    main()
