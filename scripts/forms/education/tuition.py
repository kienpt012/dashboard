"""Dựng ba mẫu đơn về học phí, chi phí học tập tại Phụ lục II, III, IV Nghị định số 238/2025/NĐ-CP.

Công báo chỉ có tệp .doc. Tệp .docx cạnh đây do Word lưu lại từ tệp đó, chỉ giữ phần ba mẫu đơn.
"""
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True
sys.path[:0] = [str(Path(__file__).resolve().parents[1] / 'civil'), str(Path(__file__).resolve().parents[1])]
from extract import W, content
from mark import PRESERVE, build, token
from sheet import Sheet, date, drop, follow, gather, space, texts, together
from template import blank, first, leaders

VERSION = '2025-09-03'
RIGHT = 9345
SOURCE = Path(__file__).with_name('238-2025-nd-cp-1.docx')
DIGEST = '4e6a86204bae841ddaa7aaf3139aad2a65b2f186a274ce5866c2ed53433a93d6'


def line(node, *keys, stops=()):
    first(node, 'tabs')
    # Hàng chấm chạy theo tab nên không dóng đều hai lề.
    first(node, 'jc', {'val': 'left'})
    leaders(node, *keys, stops=stops, right=RIGHT)


def put(node, start, end, text):
    """Thay chữ từ vị trí start đến end của đoạn, dù phần đó bị chia thành nhiều đoạn chữ."""
    seen = 0
    for t in texts(node):
        size = len(t.text)
        a, b = max(start - seen, 0), min(end - seen, size)
        seen += size
        if a >= b:
            continue
        t.text = t.text[:a] + text + t.text[b:]
        t.set(PRESERVE, 'preserve')
        text = ''


def after(node, label, key):
    """Lời hướng dẫn in sẵn giữ nguyên, nội dung khai ghi ngay sau nhãn."""
    at = content(node).index(label) + len(label)
    put(node, at - 1, at, content(node)[at - 1] + token(key))


def decree(mark, node):
    """Số và ngày của nghị định còn để trống trên bản in Công báo."""
    for pattern, key in [(r'(?<=Nghị định số)[.…\s]+(?=/2025)', 'decree'), (r'(?<=ngày)\s+(?=tháng)', 'decreeDay'),
                         (r'(?<=tháng)\s+(?=năm 2025)', 'decreeMonth')]:
        found = re.search(pattern, content(node))
        if found:
            put(node, *found.span(), ' ' + token(key) + (' ' if key != 'decree' else ''))
            mark.blanks[key] = '……'
    if token('decree') not in content(node):
        raise ValueError('Thiếu số nghị định')


def group(mark, node):
    after(node, 'Thuộc đối tượng: ', 'group')
    decree(mark, node)
    put(node, content(node).index('(ghi rõ'), content(node).index('(ghi rõ') + 1, ' (')


def closing(mark, table, notes, spare):
    cell = table.findall('.//' + W + 'tc')[-1]
    gather(cell)
    mark.dots(cell, 'signPlace', *date('sign'))
    for node in notes:
        together(node)
    drop(*spare)


def support(mark, lines):
    decree(mark, lines[2])
    after(lines[5], 'Tên cơ sở giáo dục mầm non và phổ thông', 'agency')
    line(lines[6], 'selfName', 'selfId', stops=(5000,))
    line(lines[7], 'childName')
    line(lines[8], 'className')
    line(lines[9], 'school')
    group(mark, lines[10])
    decree(mark, lines[11])
    follow(lines[11], lines[12])
    closing(mark, lines[13], lines[17:20], lines[14:16])


def student(lines):
    line(lines[0], 'selfName', 'selfId', stops=(5000,))
    line(lines[1], 'selfDate')
    line(lines[2], 'birthPlace')
    line(lines[3], 'className', 'course', 'faculty', stops=(3000, 5000))


def public(mark, lines):
    after(lines[4], 'Tên cơ sở giáo dục nghề nghiệp và giáo dục đại học công lập', 'agency')
    student(lines[5:9])
    line(lines[9], 'studentCode')
    group(mark, lines[10])
    decree(mark, lines[11])
    follow(lines[11], lines[12])
    closing(mark, lines[13], (), ())


def private(mark, lines):
    gather(lines[4])
    mark.dots(lines[4], 'agency')
    space(lines[4])
    note = next(t for t in texts(lines[4]) if t.text.startswith('(1)') or t.text.endswith('}}(1)'))
    note.text = note.text.replace('(1)', ' (1)')
    note.set(PRESERVE, 'preserve')
    student(lines[5:9])
    line(lines[9], 'parentName')
    line(lines[10], 'selfHome')
    blank(lines[11])
    group(mark, lines[12])
    decree(mark, lines[13])
    follow(lines[13], lines[14])
    closing(mark, lines[15], lines[18:19], lines[16:18])


def main():
    for form, start, stop, title, fill in [
        ('hp-2', 4, 24, 'ĐƠN ĐỀ NGHỊ HỖ TRỢ CHI PHÍ HỌC TẬP(Dùng cho các đối tượng được hỗ trợ chi phí học tập '
         'theo quy định tại ', support),
        ('hp-3', 28, 42, 'ĐƠN ĐỀ NGHỊ MIỄN, GIẢM HỌC PHÍ\xa0(Dùng cho học sinh, sinh viên đang học tại các cơ sở'
         'giáo dục nghề nghiệp và giáo dục đại học công lập)', public),
        ('hp-4', 47, 66, 'ĐƠN ĐỀ NGHỊ CHI TRẢ TIỀN MIỄN, GIẢM HỌC PHÍ(Dùng cho các cơ sở giáo dục nghề nghiệp '
         'và giáo dục đại học tư thục, ', private),
    ]:
        if len(sys.argv) > 1 and form not in sys.argv[1:]:
            continue

        def mark(marker, at, fill=fill, span=range(start, stop)):
            fill(Sheet(marker.blanks), [at(i) for i in span])

        build(form, VERSION, SOURCE, DIGEST, start, stop, title, mark)


if __name__ == '__main__':
    main()
