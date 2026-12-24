"""Dựng các mẫu cư trú và xuất nhập cảnh từ văn bản gốc trên Công báo."""
from copy import deepcopy
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lxml import etree as xml

from extract import W
from mark import build, token
from sheet import Sheet, date, drop, follow, gather, resize, space, style, texts

DOWNLOADS = Path(__file__).resolve().parents[1] / 'downloads'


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


def digits(node, key, count=12):
    """Mỗi chữ số một ô. Khung chữ có hai bản, bản sau dành cho phần mềm cũ."""
    cells = list(node.iter(W + 'tc'))
    if len(cells) != 2 * count:
        raise ValueError('Số ô đã thay đổi')
    for i, cell in enumerate(cells):
        margins = xml.Element(W + 'tcMar')
        for side in ('left', 'right'):
            xml.SubElement(margins, W + side, {W + 'w': '0', W + 'type': 'dxa'})
        # Bỏ lệnh dàn chữ đầy ô để chữ số giữ nguyên dáng.
        fit = cell.find(W + 'tcPr/' + W + 'tcFitText')
        fit.addprevious(margins)
        fit.getparent().remove(fit)
        p = cell.find(W + 'p')
        props = p.find(W + 'pPr')
        props[:] = []
        xml.SubElement(props, W + 'spacing', {W + 'before': '0', W + 'after': '0', W + 'line': '240', W + 'lineRule': 'auto'})
        xml.SubElement(props, W + 'jc', {W + 'val': 'center'})
        run = xml.SubElement(p, W + 'r')
        style(run, size=24)
        xml.SubElement(run, W + 't').text = token(key + str(i % count))


def lost(mark, at):
    gather(*[at(i) for i in (287, 289, 290, 292, 296, 298, 304)])
    continued(at(292), at(293))
    for index, keys in [(287, ['agency']), (289, ['family', 'given']), (290, [*date('birth'), 'birthPlace']),
                        (292, ['home']), (294, ['phone']), (296, ['passNumber', *date('pass')]), (297, ['passPlace']),
                        (298, ['lostHour', 'lostMinute', *date('lost')]), (300, ['reason']), (304, ['signPlace', *date('sign')])]:
        mark.dots(at(index), *keys)
    mark.boxes(at(289), 'male', 'female')
    digits(at(290), 'id')
    # Ghi "không nhớ" trước hàng ngày cấp theo chú thích (4).
    for t in texts(at(296)):
        t.text = t.text.replace('ngày cấp', 'ngày cấp' + token('passForgot'))
    signer = at(304).findall('.//' + W + 'p')[-1]
    # Dòng trống sau chỗ ký chuyển thành khoảng cách trước họ tên.
    signer.remove(signer.findall(W + 'r')[-1])
    signer.find(W + 'pPr/' + W + 'spacing').set(W + 'after', '0')
    added(added(signer, 'signName', 1100), 'signRole')
    # Nới cột ký để nơi lập và ngày nằm trên một dòng.
    resize(at(304), [4600, 6032])
    at(306).find(W + 'pPr/' + W + 'spacing').set(W + 'before', '120')
    drop(at(305), at(302), at(293))


def commune(mark, table):
    """Tên Ủy ban nhân dân cấp trên và cấp xã ở đầu tờ khai."""
    upper, office = list(table.iter(W + 'p'))[:2]
    mark.dots(upper, 'province')
    mark.dots(office, 'office')
    space(office)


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
    xml.SubElement(props, W + 'trHeight', {W + 'val': '2300', W + 'hRule': 'atLeast'})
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
    # Nới cột ký để nơi lập và ngày nằm trên một dòng.
    resize(at(836), [3656, 5200])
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
    follow(at(884), at(887), at(891), at(892), at(895))
    drop(*[at(i) for i in range(933, 914, -1)], at(899), at(898), at(894), at(886), at(878))


def main():
    circular = ('69-2026-tt-bca-1.docx', 'fd7ccfdc993815ecec04143961127703e1d557d8f287860012a3c167ac676015', '2026-07-01')
    residence = ('58-2026-nd-cp-1.docx', '29e1926e3c275405d7bb4268449c0b0c504d815a40e61c5b1f796254c44d4872', '2026-03-15')
    for form, (source, digest, version), start, stop, title, mark in [
        ('hc-tk05', circular, 277, 312, 'ĐƠN TRÌNH BÁO MẤT HỘ CHIẾU PHỔ THÔNG', lost),
        ('ct-58-1', residence, 806, 870, 'Đề nghị xác nhận nơi thường xuyên đậu, đỗ;', parking),
        ('ct-58-2', residence, 870, 939, 'để đăng ký thường trú, đăng ký tạm trú', dwelling),
    ]:
        if len(sys.argv) > 1 and form not in sys.argv[1:]:
            continue
        build(form, version, DOWNLOADS / source, digest, start, stop, title,
              lambda marker, at, fill=mark: fill(Sheet(marker.blanks), at))


if __name__ == '__main__':
    main()
