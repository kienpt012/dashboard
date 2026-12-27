"""Dựng mẫu đơn về người có công tại Phụ lục I Nghị định số 131/2021/NĐ-CP.

Công báo chỉ có tệp .doc. Tệp .docx cạnh đây do Word lưu lại từ tệp đó, chỉ giữ Mẫu số 08 đến Mẫu số 32.
"""
from pathlib import Path
import sys

sys.dont_write_bytecode = True
sys.path[:0] = [str(Path(__file__).resolve().parents[1] / 'civil'), str(Path(__file__).resolve().parents[1])]
from extract import W
from mark import build
from sheet import Sheet, date, gather, keep, resize
from template import element, first, leaders, single

VERSION = '2022-02-15'
RIGHT = 9342
SOURCE = Path(__file__).with_name('131-2021-nd-cp-3.docx')
DIGEST = '7b6fdc2499cf5919f7ef89af96a0f72b4c54e5fe07c5b5c181afd19cd69c583b'


def cover(node):
    """Mẫu in riêng nên bỏ dấu ngắt trang đứng trước tên mẫu."""
    mark, = [n for n in node.iter(W + 'br') if n.get(W + 'type') == 'page']
    mark.getparent().remove(mark)


def person(lines):
    single(lines[0], 'selfName', RIGHT)
    leaders(lines[1], 'selfDate', 'selfGender', stops=(5760,), right=RIGHT)
    leaders(lines[2], 'selfId', 'selfIssued', 'selfPlace', stops=(4350, 6850), right=RIGHT)
    leaders(lines[3], 'selfHome', right=RIGHT)
    leaders(lines[4], 'phone', right=RIGHT)


def closing(mark, lines, table):
    """Phần xác nhận bên trái do cơ quan ghi, chỉ điền nơi và ngày lập bên phải. Chỗ ký không đứng riêng một trang."""
    for node in lines:
        first(node, 'keepNext')
    keep(table)
    # Bớt lề ô để dòng chức vụ của người ký và dòng nơi, ngày lập đều nằm trên một dòng.
    margins = element('tblCellMar')
    margins.extend(element(side, w=57, type='dxa') for side in ('left', 'right'))
    table.find(W + 'tblPr/' + W + 'tblLook').addprevious(margins)
    resize(table, [5200, 4268])
    # Word luôn thêm một đoạn sau bảng cuối, đoạn này để nhỏ nhất cho khỏi sinh một trang trắng.
    end, props, size = element('p'), element('pPr'), element('rPr')
    size.append(element('sz', val=2))
    props.extend([element('spacing', before=0, after=0, line=20, lineRule='exact'), size])
    end.append(props)
    table.addnext(end)
    # Chú thích ở trang sau vẫn giữ số như bản in, không đánh lại từ 1.
    for restart in table.getparent().iter(W + 'numRestart'):
        restart.set(W + 'val', 'continuous')
    cell = table.findall('.//' + W + 'tc')[-1]
    gather(cell)
    mark.dots(cell, 'signPlace', *date('sign'))


def remains(mark, lines):
    cover(lines[0])
    gather(lines[7])
    mark.dots(lines[7], 'agency')
    person(lines[10:15])
    single(lines[15], 'relation', RIGHT)
    for node, key in zip(lines[17:21], ('martyrName', 'martyrOrigin', 'martyrUnit', 'martyrRank'), strict=True):
        leaders(node, key, right=RIGHT)
    leaders(lines[21], 'deathDate', 'deathPlace', stops=(5000,), right=RIGHT)
    leaders(lines[23], 'basis', right=RIGHT)
    gather(lines[24])
    mark.dots(lines[24], 'origin', 'destination')
    closing(mark, lines[25:27], lines[27])


def main():
    for form, start, stop, title, fill in [
        ('ncc-32', 696, 724, 'Di chuyển hài cốt liệt sĩ', remains),
    ]:
        if len(sys.argv) > 1 and form not in sys.argv[1:]:
            continue

        def mark(marker, at, fill=fill, span=range(start, stop)):
            fill(Sheet(marker.blanks), [at(i) for i in span])

        build(form, VERSION, SOURCE, DIGEST, start, stop, title, mark)


if __name__ == '__main__':
    main()
