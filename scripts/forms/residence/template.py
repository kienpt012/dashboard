"""Dựng các mẫu cư trú và xuất nhập cảnh từ văn bản gốc trên Công báo."""
from copy import deepcopy
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lxml import etree as xml

from extract import W
from mark import PRESERVE, build, token
from sheet import Sheet, date, drop, follow, gather, keep, resize, space, style, texts, together

DOWNLOADS = Path(__file__).resolve().parents[1] / 'downloads'
WP = '{http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing}'
A = '{http://schemas.openxmlformats.org/drawingml/2006/main}'


def continued(first, second):
    """Hàng chấm thứ hai của cùng một mục chuyển lên dòng đầu để nội dung ngắn không bỏ lại dòng chấm thừa."""
    dots, = texts(second)
    texts(first)[-1].text += ' ' + dots.text.strip()
    dots.text = ''
    gather(first)


def added(p, key, before=0):
    """Thêm một dòng cùng kiểu ngay sau đoạn p."""
    new = xml.Element(W + 'p')
    new.append(deepcopy(p.find(W + 'pPr')))
    space = new.find(W + 'pPr/' + W + 'spacing')
    space.set(W + 'before', str(before))
    space.set(W + 'after', '0')
    run = xml.SubElement(new, W + 'r')
    run.append(deepcopy(p.find(W + 'r/' + W + 'rPr')))
    xml.SubElement(run, W + 't').text = token(key)
    p.addnext(new)
    return new


def digits(source, label, key, width):
    """Hàng ô số định danh nằm trong khung nổi, bị lệch và che chữ khi mục trước dài thêm một dòng.
    Đưa hàng ô về cùng dòng với tên mục, mỗi chữ số một ô, khung còn lại để trống và nằm sau chữ."""
    frame, = [r for r in source.findall(W + 'r') if r.find('.//' + WP + 'anchor') is not None]
    table, old = frame.iter(W + 'tbl')
    for node in (table, old):
        node.getparent().remove(node)
    frame.find('.//' + WP + 'anchor').set('behindDoc', '1')
    for size in [frame.find('.//' + WP + 'extent'), *frame.iter(A + 'ext')]:
        size.set('cx', '12700')
        size.set('cy', '12700')
    # Bản dành cho phần mềm cũ.
    shape = frame.find('.//{urn:schemas-microsoft-com:vml}shape')
    rules = dict(rule.split(':', 1) for rule in shape.get('style').split(';'))
    rules.update({'width': '1pt', 'height': '1pt', 'z-index': '-1'})
    shape.set('style', ';'.join(':'.join(rule) for rule in rules.items()))

    cells = list(table.iter(W + 'tc'))
    if len(cells) != 12:
        raise ValueError('Số ô đã thay đổi')
    for i, cell in enumerate(cells):
        # Bỏ lệnh dàn chữ đầy ô để chữ số giữ nguyên dáng.
        fit = cell.find(W + 'tcPr/' + W + 'tcFitText')
        fit.getparent().remove(fit)
        p = cell.find(W + 'p')
        props = p.find(W + 'pPr')
        props[:] = []
        xml.SubElement(props, W + 'spacing', {W + 'before': '0', W + 'after': '0', W + 'line': '240', W + 'lineRule': 'auto'})
        xml.SubElement(props, W + 'jc', {W + 'val': 'center'})
        run = xml.SubElement(p, W + 'r')
        style(run, size=24)
        xml.SubElement(run, W + 't').text = token(key + str(i))
    label.addprevious(table)
    first = xml.Element(W + 'tc')
    cells[0].addprevious(first)
    props = xml.SubElement(first, W + 'tcPr')
    xml.SubElement(props, W + 'tcW', {W + 'w': str(width), W + 'type': 'dxa'})
    borders = xml.SubElement(props, W + 'tcBorders')
    for side in ('top', 'left', 'bottom'):
        xml.SubElement(borders, W + side, {W + 'val': 'nil'})
    xml.SubElement(props, W + 'noWrap')
    first.append(label)
    gap = label.find(W + 'pPr/' + W + 'spacing')
    gap.set(W + 'before', '0')
    gap.set(W + 'after', '0')
    column = table.find(W + 'tblGrid/' + W + 'gridCol')
    column.addprevious(xml.Element(W + 'gridCol', {W + 'w': str(width)}))
    props = table.find(W + 'tblPr')
    total = props.find(W + 'tblW')
    total.set(W + 'w', str(int(total.get(W + 'w')) + width))
    look = props.find(W + 'tblLook')
    look.addprevious(xml.Element(W + 'tblLayout', {W + 'type': 'fixed'}))
    margins = xml.Element(W + 'tblCellMar')
    look.addprevious(margins)
    for side in ('left', 'right'):
        xml.SubElement(margins, W + side, {W + 'w': '0', W + 'type': 'dxa'})


def lost(mark, at):
    gather(*[at(i) for i in (287, 289, 290, 292, 296, 298, 304)])
    continued(at(292), at(293))
    for index, keys in [(287, ['agency']), (289, ['family', 'given']), (290, [*date('birth'), 'birthPlace']),
                        (292, ['home']), (294, ['phone']), (296, ['passNumber', *date('pass')]), (297, ['passPlace']),
                        (298, ['lostHour', 'lostMinute', *date('lost')]), (300, ['reason']), (304, ['signPlace', *date('sign')])]:
        mark.dots(at(index), *keys)
    mark.boxes(at(289), 'male', 'female')
    digits(at(290), at(291), 'id', 2811)
    at(290).find(W + 'pPr/' + W + 'spacing').set(W + 'after', '160')
    at(292).find(W + 'pPr/' + W + 'spacing').set(W + 'before', '80')
    # Ghi "không nhớ" trước hàng ngày cấp theo chú thích (4).
    for t in texts(at(296)):
        t.text = t.text.replace('ngày cấp', 'ngày cấp' + token('passForgot'))
    signer = at(304).findall('.//' + W + 'p')[-1]
    # Dòng trống sau chỗ ký chuyển thành khoảng cách trước họ tên.
    signer.remove(signer.findall(W + 'r')[-1])
    signer.find(W + 'pPr/' + W + 'spacing').set(W + 'after', '0')
    added(added(signer, 'signName', 1100), 'signRole')
    # Nới cột ký để nơi lập và ngày nằm trên một dòng, chỗ ký không bị cắt sang trang sau.
    resize(at(304), [3100, 7532])
    keep(at(304))
    follow(at(301), at(303))
    at(306).find(W + 'pPr/' + W + 'spacing').set(W + 'before', '120')
    drop(at(305), at(302), at(293))


def commune(mark, table):
    """Tên Ủy ban nhân dân cấp trên và cấp xã ở đầu tờ khai."""
    upper, office = list(table.iter(W + 'p'))[:2]
    mark.dots(upper, 'province')
    mark.dots(office, 'office')
    space(office)


def tighten(*nodes):
    """Bớt khoảng cách giữa các dòng để phần khai và chỗ ký nằm gọn trên một trang."""
    for node in nodes:
        node.find(W + 'pPr/' + W + 'spacing').set(W + 'before', '60')


def dated(mark, table):
    """Ngày lập và chỗ ký của người đề nghị."""
    line = table.find(W + 'tr')
    cell = line.findall(W + 'tc')[-1]
    gather(cell)
    values = iter([('signPlace', '…'), ('signDay', '…'), ('signMonth', '…'), ('signYear', '……')])

    def put(match):
        key, blank = next(values)
        mark.blanks[key] = blank
        return ' ' + token(key) + ' '

    for t in texts(cell):
        # Chỗ trống có khi chỉ là một dấu ba chấm.
        text = re.sub(r' ?…[.…]* ?', put, t.text).strip().replace('}} ,', '}},')
        if text != t.text.strip():
            t.text = text
    props = xml.Element(W + 'trPr')
    xml.SubElement(props, W + 'cantSplit')
    # Chừa khoảng trống để ký.
    xml.SubElement(props, W + 'trHeight', {W + 'val': '2000', W + 'hRule': 'atLeast'})
    line.find(W + 'tc').addprevious(props)


def parking(mark, at):
    commune(mark, at(807))
    continued(at(829), at(830))
    continued(at(832), at(833))
    gather(*[at(i) for i in range(813, 834)])
    for index, keys in [(813, ['agency']), (816, ['selfName']), (817, date('selfBirth')), (818, ['selfId']), (819, ['selfHome']),
                        (820, ['relation']), (822, ['vehicle']), (823, ['vehicleType']), (824, ['vehicleNumber']), (825, ['plate']),
                        (827, ['ownerName']), (828, [*date('ownerBirth'), 'ownerId']), (829, ['ownerHome']),
                        (831, ['wardAgain']), (832, ['parking'])]:
        mark.dots(at(index), *keys)
    dated(mark, at(836))
    follow(at(834), at(821), at(826), at(831))
    # Phần Ủy ban nhân dân xác nhận nằm trọn trên một trang.
    follow(*[at(i) for i in range(837, 843)])
    tighten(*[at(i) for i in range(815, 835)])
    # Nới cột ký để nơi lập và ngày nằm trên một dòng.
    resize(at(836), [2500, 6356])
    # Bớt đoạn trống cuối mẫu, vẫn chừa chỗ cho Ủy ban nhân dân ký.
    drop(*[at(i) for i in range(862, 849, -1)], at(835), at(833), at(830), at(808))


def dwelling(mark, at):
    # Ngắt trang trước tên mẫu không thuộc mẫu.
    page = at(870).find('.//' + W + 'br')
    page.getparent().remove(page)
    commune(mark, at(871))
    continued(at(885), at(886))
    continued(at(893), at(894))
    continued(at(897), at(898))
    gather(*[at(i) for i in range(877, 899)])
    for index, keys in [(877, ['agency']), (880, ['selfName']), (881, date('selfBirth')), (882, ['selfId']), (883, ['selfHome']),
                        (885, ['house']), (888, ['land', 'built', 'floor']), (889, ['residents']), (890, ['left']),
                        (891, ['wardAgain']), (893, ['status']), (896, ['tenants']), (897, ['tenantArea'])]:
        mark.dots(at(index), *keys)
    dated(mark, at(900))
    follow(at(884), at(887), at(891), at(892), at(895), at(897))
    # Phần Ủy ban nhân dân xác nhận nằm trọn trên một trang.
    follow(*[at(i) for i in range(901, 908)])
    resize(at(900), [2600, 6507])
    tighten(*[at(i) for i in range(879, 898)])
    # Tên mẫu dùng phông "Times New Roman Bold", máy không có phông này sẽ hiện kiểu chữ khác.
    for run in [run for i in (874, 875) for run in at(i).iter(W + 'r')]:
        style(run)
    drop(*[at(i) for i in range(933, 914, -1)], at(899), at(898), at(894), at(886), at(878), at(872))


def lead(node):
    """Hàng chấm bị số chú thích chia đôi thì gộp về trước số đó, nội dung điền liền một chỗ."""
    lines = texts(node)
    first = next(i for i, t in enumerate(lines) if re.search(r'\(\d\)', t.text))
    head, number, tail = re.split(r'(\(\d\))', lines[first].text, maxsplit=1)
    moved = ''
    for t, text in [(None, tail), *[(t, t.text) for t in lines[first + 1:]]]:
        rest = text.lstrip(' .…')
        moved += re.sub(r'\s', '', text[:len(text) - len(rest)])
        rest = ' ' + rest if rest != text and rest[:1].isalpha() else rest
        if t is None:
            tail = rest
        else:
            t.text = rest
            t.set(PRESERVE, 'preserve')
        if rest:
            break
    # Số chú thích luôn đi liền chữ cuối, không rơi một mình xuống dòng sau.
    if head:
        head = head.rstrip() + moved + '\u00a0'
    else:
        lines[first - 1].text += moved + '\u00a0'
        lines[first - 1].set(PRESERVE, 'preserve')
    lines[first].text = head + number + tail
    lines[first].set(PRESERVE, 'preserve')


def security(mark, at):
    head = at(537)
    left, right = head.find(W + 'tr').findall(W + 'tc')
    org, number = left.findall(W + 'p')
    for node in (org, number, *[at(i) for i in (539, 549, 552, 553, 554, 563, 569)]):
        lead(node)
    mark.dots(org, 'orgName')
    mark.dots(number, 'docNumber')
    day = texts(right)[-1]
    day.text, count = re.subn(r'^\.{3}, ngày … tháng … năm …$',
                              '{{signPlace}}, ngày {{signDay}} tháng {{signMonth}} năm {{signYear}}', day.text)
    if not count:
        raise ValueError('Dòng ngày lập đã thay đổi')
    mark.blanks.update(signPlace='...', signDay='…', signMonth='…', signYear='…')
    # Cỡ chữ 13 để địa danh "Thành phố Hồ Chí Minh" và ngày lập nằm trên một dòng.
    style(day.getparent(), size=26)
    continued(at(543), at(544))
    continued(at(545), at(546))
    for index, keys in [(539, ['agency']), (542, ['bizName']), (543, ['office']), (545, ['place']), (547, ['bizId']),
                        (548, ['bizPhone', 'web']), (549, ['paper']), (550, ['paperBy', *date('paper')]), (551, ['term']),
                        (552, ['agencyAgain', 'kind', 'level']), (553, ['trade']), (554, ['reason']), (555, ['holderName']),
                        (556, [*date('holderBirth'), 'holderNation']), (557, ['holderId']), (558, [*date('holderIssued'), 'holderPlace']),
                        (559, ['holderHome']), (560, ['holderCurrent']), (561, ['holderTitle']),
                        *[(562 + i, ['doc%d' % i]) for i in range(1, 6)], (568, ['tradeAgain']), (569, ['agencyThird'])]:
        mark.dots(at(index), *keys)
    for i, pattern, text in [(552, r'\}\}\(', '}} ('), (568, r'\}\} Đồng', '}}. Đồng'), *[(i, r'^-\{', '- {') for i in range(564, 568)]]:
        for t in texts(at(i)):
            t.text = re.sub(pattern, text, t.text)
    # Khoá có thêm dấu cách hai bên nên bớt hàng chấm cho vừa một dòng.
    mark.blanks.update(paperYear='………', web='………..')
    # Dòng trống trong ô bên trái chỉ để chừa chỗ ký, thay bằng chiều cao của dòng bảng.
    line = at(571).find(W + 'tr')
    drop(*line.find(W + 'tc').findall(W + 'p')[1:])
    line.find(W + 'trPr/' + W + 'trHeight').set(W + 'val', '2800')
    keep(at(571))
    follow(at(562), at(568), at(569), at(570))
    for i in range(573, 580):
        together(at(i))
    drop(at(546), at(544))


def main():
    circular = ('69-2026-tt-bca-1.docx', 'fd7ccfdc993815ecec04143961127703e1d557d8f287860012a3c167ac676015', '2026-07-01')
    residence = ('58-2026-nd-cp-1.docx', '29e1926e3c275405d7bb4268449c0b0c504d815a40e61c5b1f796254c44d4872', '2026-03-15')
    for form, (source, digest, version), start, stop, title, mark in [
        ('hc-tk05', circular, 277, 312, 'ĐƠN TRÌNH BÁO MẤT HỘ CHIẾU PHỔ THÔNG', lost),
        ('at-58-3', residence, 535, 580, 'Các tài liệu pháp lý có liên quan:', security),
        ('ct-58-1', residence, 806, 870, 'Đề nghị xác nhận nơi thường xuyên đậu, đỗ;', parking),
        ('ct-58-2', residence, 870, 939, 'để đăng ký thường trú, đăng ký tạm trú', dwelling),
    ]:
        if len(sys.argv) > 1 and form not in sys.argv[1:]:
            continue
        build(form, version, DOWNLOADS / source, digest, start, stop, title,
              lambda marker, at, fill=mark: fill(Sheet(marker.blanks), at))


if __name__ == '__main__':
    main()
