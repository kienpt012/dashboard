"""Dựng các mẫu xây dựng, giao thông, cư trú và xuất nhập cảnh từ văn bản gốc trên Công báo."""
from copy import deepcopy
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lxml import etree as xml

from extract import W, content
from mark import PRESERVE, WPS, build, check, token
from sheet import Sheet, date, drop, gather, resize, space, style, texts, together

DOWNLOADS = Path(__file__).resolve().parents[1] / 'downloads'


def after(node, words, key):
    """Đặt khoá ngay sau chữ in sẵn, dùng cho mục mẫu không chừa hàng chấm."""
    for t in texts(node):
        if words in t.text:
            head, tail = t.text.split(words, 1)
            t.text = head + words + ' ' + token(key) + ('' if not tail or tail[0] in ' .,:;' else ' ') + tail
            t.set(PRESERVE, 'preserve')
            return
    raise ValueError('Không tìm thấy chỗ ghi: ' + words)


def ellipsis(mark, node, key):
    """Chỗ trống chỉ là một dấu ba chấm ở cuối dòng."""
    t = texts(node)[-1]
    if t.text.rstrip()[-1] != '…':
        raise ValueError('Dòng không kết thúc bằng dấu ba chấm')
    t.text = t.text.rstrip()[:-1].rstrip() + ' ' + token(key)
    t.set(PRESERVE, 'preserve')
    mark.blanks[key] = '…'


def end(node, *keys):
    """Ghi thêm vào cuối dòng, sau phần hướng dẫn in sẵn."""
    t = texts(node)[-1]
    t.text = t.text.rstrip() + ''.join(' ' + token(key) for key in keys)
    t.set(PRESERVE, 'preserve')


def repeated(nodes, width):
    """Đưa các đoạn của một công trình vào một dòng bảng không kẻ để lặp theo số công trình."""
    table = xml.Element(W + 'tbl')
    nodes[0].addprevious(table)
    props = xml.SubElement(table, W + 'tblPr')
    xml.SubElement(props, W + 'tblW', {W + 'w': str(width), W + 'type': 'dxa'})
    xml.SubElement(props, W + 'tblLayout', {W + 'type': 'fixed'})
    margins = xml.SubElement(props, W + 'tblCellMar')
    for side in ('left', 'right'):
        xml.SubElement(margins, W + side, {W + 'w': '0', W + 'type': 'dxa'})
    xml.SubElement(xml.SubElement(table, W + 'tblGrid'), W + 'gridCol', {W + 'w': str(width)})
    line = xml.SubElement(table, W + 'tr')
    xml.SubElement(xml.SubElement(line, W + 'trPr'), W + 'cantSplit')
    cell = xml.SubElement(line, W + 'tc')
    xml.SubElement(xml.SubElement(cell, W + 'tcPr'), W + 'tcW', {W + 'w': str(width), W + 'type': 'dxa'})
    for node in nodes:
        cell.append(node)


def follow(*nodes):
    """Giữ các dòng cuối cùng trang với chỗ ký."""
    for node in nodes:
        props = node.find(W + 'pPr')
        if props.find(W + 'keepNext') is None:
            props.insert(0, xml.Element(W + 'keepNext'))


def sign(mark, table, height=2400):
    # Nới cột ký để dòng chức danh không bị ngắt.
    total = sum(int(c.get(W + 'w')) for c in table.iter(W + 'gridCol'))
    resize(table, [total - 6300, 6300])
    mark.dots(table, 'signPlace', *date('sign'))
    line = table.find(W + 'tr')
    props = xml.Element(W + 'trPr')
    xml.SubElement(props, W + 'cantSplit')
    # Chừa khoảng trống để ký.
    xml.SubElement(props, W + 'trHeight', {W + 'val': str(height), W + 'hRule': 'atLeast'})
    line.find(W + 'tc').addprevious(props)
    # Đoạn cuối rất thấp để Word không tự thêm một trang trắng sau bảng.
    last = xml.Element(W + 'p')
    xml.SubElement(xml.SubElement(last, W + 'pPr'), W + 'spacing',
                   {W + 'before': '0', W + 'after': '0', W + 'line': '20', W + 'lineRule': 'exact'})
    table.addnext(last)


def investor(mark, at, first):
    """Chủ đầu tư, người đại diện, số điện thoại và địa điểm xây dựng."""
    mark.dots(at(first), 'ownerTitle', 'ownerNumber')
    mark.dots(at(first + 1), 'repName', 'repTitle', 'repNumber')
    mark.dots(at(first + 2), 'phone')
    mark.dots(at(first + 4), 'lot', 'lotArea')
    mark.dots(at(first + 5), 'site', 'siteStreet', 'siteWard', 'siteProvince')


def permit(mark, at):
    end(at(1785), 'limited')
    mark.dots(at(1790), 'agency')
    investor(mark, at, 1792)
    mark.dots(at(1800), 'designName', 'designCode')
    ellipsis(mark, at(1801), 'designLeads')
    mark.dots(at(1803), 'reviewName', 'reviewCode')
    mark.dots(at(1804), 'reviewLeads')
    for index, keys in [(1807, ['blockType', 'blockGrade']), (1808, ['blockBase']), (1809, ['blockGround']),
                        (1810, ['blockSetback']), (1811, ['blockFloor']), (1812, ['blockHeight']),
                        (1813, ['blockStoreys']),
                        (1815, ['lineType', 'lineGrade']), (1816, ['lineLength']), (1817, ['lineGround']),
                        (1818, ['lineClearance']), (1819, ['lineDepth']),
                        (1821, ['statueType', 'statueGrade']), (1822, ['statueBase']), (1823, ['statueGround']),
                        (1824, ['statueSetback']), (1825, ['statueHeight']),
                        (1827, ['houseGrade']), (1828, ['houseGround']), (1829, ['houseSetback']), (1830, ['houseBase']),
                        (1831, ['houseFloor']), (1832, ['houseHeight']),
                        (1835, ['repairType', 'repairGrade']), (1839, ['phaseType', 'phaseGrade']),
                        (1845, ['projectName']), (1846, ['projectApprover', 'projectNumber', 'projectDate']),
                        (1850, ['work{i}Type', 'work{i}Grade']), (1851, ['work{i}Ground']),
                        (1852, ['work{i}Setback']), (1853, ['work{i}Info']),
                        (1856, ['moveType', 'moveGrade']), (1857, ['moveBase']), (1858, ['moveFloor']),
                        (1859, ['moveHeight']), (1861, ['moveLot', 'moveLotArea']),
                        (1862, ['movePlace', 'moveStreet', 'moveWard', 'moveProvince']), (1863, ['moveStoreys']),
                        (1864, ['moveGround']), (1865, ['moveSetback']), (1866, ['months'])]:
        mark.dots(at(index), *keys)
    t = texts(at(1813))[0]
    t.text = t.text.replace('}}(', '}} (')
    after(at(1833), '- Số tầng:', 'houseStoreys')
    for index, key in [(1811, 'blockFloorDetail'), (1812, 'blockHeightDetail'), (1816, 'lineLengthDetail'),
                       (1817, 'lineGroundDetail'), (1818, 'lineClearanceDetail'), (1819, 'lineDepthDetail'),
                       (1831, 'houseFloorDetail'), (1832, 'houseHeightDetail'), (1836, 'repairDetail'),
                       (1840, 'phaseFirst'), (1842, 'phaseSecond'), (1869, 'attachFirst'), (1870, 'attachSecond')]:
        end(at(index), key)
    ellipsis(mark, at(1843), 'phaseMore')
    after(at(1847), '(n)', 'workCount')
    after(at(1849), '(1-n)', 'work{i}Seq')
    end(at(1849), 'work{i}Name')
    follow(*[at(i) for i in range(1868, 1872)])
    together(at(1867))
    # Tên mục đi liền với dòng đầu của mục.
    follow(*[at(i) for i in (1798, 1799, 1802, 1805, 1806, 1814, 1820, 1826, 1834, 1837, 1838, 1841, 1844, 1854, 1855, 1860)])
    works = [at(i) for i in range(1849, 1854)]
    signing = at(1872)
    drop(*[at(i) for i in (1874, 1873, 1871)])
    sign(mark, signing)
    repeated(works, 9072)


def change(mark, at):
    mark.dots(at(1882), 'agency')
    investor(mark, at, 1883)
    end(at(1889), 'permit')
    mark.dots(at(1891), 'permitContent')
    mark.dots(at(1893), 'request')
    mark.dots(at(1894), 'months')
    end(at(1897), 'attachFirst')
    end(at(1898), 'attachSecond')
    follow(*[at(i) for i in range(1896, 1899)])
    together(at(1895))
    signing = at(1899)
    drop(*[at(i) for i in (1903, 1902, 1901, 1900, 1878)])
    sign(mark, signing, 1500)


def gaps(mark, node, *keys):
    """Chỗ trống chỉ là một dấu ba chấm nằm giữa dòng."""
    values = iter(keys)

    def put(match):
        key = next(values)
        mark.blanks[key] = '…'
        return ' ' + token(key) + ' '

    for t in texts(node):
        text = re.sub(r' ?(?<![.…])…(?![.…]) ?', put, t.text)
        if text != t.text:
            t.text = text
            t.set(PRESERVE, 'preserve')
    if next(values, None) is not None:
        raise ValueError('Thiếu chỗ trống')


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


def decree(mark, node):
    """Số và ngày của nghị định sửa đổi, mẫu để trống bằng dấu cách."""
    for key in ('decreeNumber', 'decreeDay', 'decreeMonth'):
        for t in texts(node):
            text = re.sub(' {3,}', ' ' + token(key) + ' ', t.text, count=1)
            if text != t.text:
                # Bản in trống giữ đúng số dấu cách.
                mark.blanks[key] = '\u00a0\u00a0'
                t.text = text.replace('}} /', '}}/')
                break


def closing(mark, table):
    """Nơi nhận, chức vụ và họ tên người ký."""
    line = table.find(W + 'tr')
    left, right = line.findall(W + 'tc')
    lines = left.findall(W + 'p')
    mark.dots(lines[2], 'copyFirst')
    mark.dots(lines[3], 'copySecond')
    gaps(mark, lines[4], 'archive', 'copies')
    title, _, gap, *_, signer = right.findall(W + 'p')
    texts(title)[-1].text += token('signerTitle')
    texts(signer)[-1].text += token('signerName')
    # Chừa khoảng trống để ký.
    gap.find(W + 'pPr/' + W + 'spacing').set(W + 'before', '700')
    props = xml.Element(W + 'trPr')
    xml.SubElement(props, W + 'cantSplit')
    line.find(W + 'tc').addprevious(props)


def pavement(mark, at):
    # Ngắt trang trước tên mẫu không thuộc mẫu.
    page = at(792).find('.//' + W + 'br')
    page.getparent().remove(page)
    head = at(794)
    gather(head, *[at(i) for i in (796, 804)])
    left, right = head.findall(W + 'tr')[0].findall(W + 'tc')[0], head.findall(W + 'tr')[1].findall(W + 'tc')[1]
    name, _, number, subject = left.findall(W + 'p')
    texts(name)[-1].text += token('orgName')
    mark.dots(number, 'docNumber')
    gaps(mark, subject, 'subject')
    mark.dots(right, 'signPlace', 'signDay', 'signMonth')
    texts(right)[0].text = texts(right)[0].text.replace('}}(', '}} (')
    end(right, 'signYear')
    mark.dots(at(796), 'agency')
    decree(mark, at(802))
    gaps(mark, at(803), 'basis')
    gaps(mark, at(804), 'place')
    mark.dots(at(804), 'applicant', 'agencyAgain', 'purpose', *date('from'), 'toTime', *date('to'))
    mark.dots(at(805), 'applicantAgain')
    mark.dots(at(807), 'address')
    mark.dots(at(808), 'phone', 'email')
    mark.dots(at(809), 'code')
    # Ô vuông của dòng sau được neo vào dòng trước.
    for index, key in [(810, 'direct'), (811, 'online'), (813, 'post')]:
        check(at(index), key)
    end(at(814), 'postAddress')
    closing(mark, at(816))
    follow(at(814))
    together(at(814))
    drop(*[at(i) for i in (817, 815, 797)])


def request(mark, at, first, subject):
    """Đơn gửi cơ quan quản lý đường bộ: phần đầu văn bản và tên mẫu."""
    page = at(first).find('.//' + W + 'br')
    page.getparent().remove(page)
    head = next(at(first + i) for i in (1, 2) if at(first + i).tag == W + 'tbl')
    left, right = (head.findall(W + 'tr')[i].findall(W + 'tc')[i] for i in (0, 1))
    number = head.findall(W + 'tr')[1].findall(W + 'tc')[0]
    name = left.find(W + 'p')
    texts(name)[0 if subject else -1].text += token('orgName')
    lines = number.findall(W + 'p')
    if subject:
        mark.dots(lines[0], 'docNumber')
        mark.dots(lines[1], 'subject')
    else:
        gaps(mark, lines[0], 'docNumber')
    for t in texts(right):
        text = re.sub(r'^… ?(\(\d\), ngày) ?…\.? (tháng) …\. (năm) …\.? ?$',
                      r'{{signPlace}} \1 {{signDay}} \2 {{signMonth}} \3 {{signYear}}', t.text)
        if text == t.text:
            raise ValueError('Dòng ngày lập đã thay đổi')
        t.text = text
    mark.blanks.update(signPlace='…', signDay='….', signMonth='….', signYear='…')


def reply(mark, at, address, contact, code, boxes, post, table):
    """Thông tin liên hệ, cách nhận kết quả và chỗ ký."""
    mark.dots(at(address), 'address')
    mark.dots(at(contact), 'phone', 'email')
    mark.dots(at(code), 'code')
    # Ô vuông của dòng sau được neo vào dòng trước.
    for index, key in zip(boxes, ('direct', 'online', 'post'), strict=True):
        check(at(index), key)
    end(at(post), 'postAddress')
    closing(mark, at(table))
    # Ô vuông đặt theo vị trí của đoạn, cả nhóm nằm trên một trang.
    follow(*[at(i) for i in range(code + 1, post + 1)])
    together(at(post))


def tidy(*nodes):
    """Khoá đầu dòng không thụt thêm, khoá cách số chú thích đúng một dấu cách."""
    for node in nodes:
        for p in node.iter(W + 'p'):
            for i, t in enumerate(texts(p)):
                t.text = re.sub(r'\}\} *(?=\()', '}} ', t.text if i else t.text.lstrip())


def infrastructure(mark, at, first, stop):
    """Mẫu số 01 và Mẫu số 02 Phụ lục III có cùng các dòng."""
    gather(*[at(first + i) for i in range(5, 21)])
    request(mark, at, first, False)
    mark.dots(at(first + 5), 'subject')
    mark.dots(at(first + 8), 'agency')
    decree(mark, at(first + 13))
    gaps(mark, at(first + 14), 'basis')
    mark.dots(at(first + 15), 'applicant', 'agencyAgain', 'content')
    if first == 557:
        # Mẫu số 01 in dấu hai chấm sau chỗ trống.
        last = texts(at(first + 16))[-1]
        last.text = re.sub(' *…:', ': …', last.text)
    gaps(mark, at(first + 16), 'docs')
    gaps(mark, at(first + 17), 'applicantAgain')
    shapes = [first + i for i in range(20, 26) if at(first + i).find('.//' + WPS + 'wsp') is not None]
    reply(mark, at, first + 18, first + 19, first + 20, shapes, first + 25, first + 27)
    tidy(at(first + 15), at(first + 17))
    blank = [i for i in range(first + 28, stop) if not content(at(i)).strip()]
    drop(*[at(i) for i in [*reversed(blank), first + 26, first + 9]])


def junction(mark, at):
    gather(*[at(i) for i in range(1068, 1079)])
    request(mark, at, 1065, True)
    mark.dots(at(1068), 'agency')
    decree(mark, at(1072))
    mark.dots(at(1073), 'applicant', 'agencyAgain', 'junction', 'aim', 'period')
    gaps(mark, at(1074), 'applicantAgain', 'agencyThird')
    mark.dots(at(1075), 'docs')
    tidy(*[at(i) for i in (1066, 1073, 1074, 1075)])
    reply(mark, at, 1076, 1077, 1078, [1080, 1081, 1082], 1083, 1085)
    drop(*[at(i) for i in [1114, 1113, *range(1100, 1085, -1), 1084]])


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
    decree = ('217-2026-nd-cp-1.docx', '9642e9bf0175d6e905f2decade0ab17b60fdec8896000cf7a9df116c722947f8', '2026-07-01')
    circular = ('69-2026-tt-bca-1.docx', 'fd7ccfdc993815ecec04143961127703e1d557d8f287860012a3c167ac676015', '2026-07-01')
    traffic = ('241-2026-nd-cp-1.docx', '31d5395a451a3f2fd5cadccd61bd561ed8092e02d8463c6ed729cbd4dce6b94f', '2026-07-01')
    residence = ('58-2026-nd-cp-1.docx', '29e1926e3c275405d7bb4268449c0b0c504d815a40e61c5b1f796254c44d4872', '2026-03-15')
    # Bản Công báo gõ dấu của hai chữ "ĐỀ NGHỊ" ở dạng tách rời.
    for form, (source, digest, version), start, stop, title, mark in [
        ('xd-1', decree, 1782, 1875, 'ĐƠN ĐÊ\u0300 NGHI\u0323 CẤP GIẤY PHÉP XÂY DỰNG MỚI', permit),
        ('xd-2', decree, 1876, 1904, 'CẤP LẠI GIẤY PHÉP XÂY DỰNG', change),
        ('hc-tk05', circular, 277, 312, 'ĐƠN TRÌNH BÁO MẤT HỘ CHIẾU PHỔ THÔNG', lost),
        ('gt-viahe', traffic, 792, 833, 'Kính gửi …… (5)', pavement),
        ('gt-quangcao', traffic, 557, 609, 'ĐƠN ĐỀ NGHỊ', lambda mark, at: infrastructure(mark, at, 557, 609)),
        ('gt-congtrinh', traffic, 609, 651, 'ĐƠN ĐỀ NGHỊ', lambda mark, at: infrastructure(mark, at, 609, 651)),
        ('gt-daunoi', traffic, 1065, 1115, 'Kính gửi: …… (5)', junction),
        ('ct-58-1', residence, 806, 870, 'Đề nghị xác nhận nơi thường xuyên đậu, đỗ;', parking),
        ('ct-58-2', residence, 870, 939, 'để đăng ký thường trú, đăng ký tạm trú', dwelling),
    ]:
        if len(sys.argv) > 1 and form not in sys.argv[1:]:
            continue
        build(form, version, DOWNLOADS / source, digest, start, stop, title,
              lambda marker, at, fill=mark: fill(Sheet(marker.blanks), at))


if __name__ == '__main__':
    main()
