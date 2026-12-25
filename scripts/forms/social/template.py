"""Dựng các mẫu trợ giúp xã hội từ văn bản gốc trên Công báo."""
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
from mark import build, narrow, row, token
from sheet import Sheet, date, drop, follow, gather, keep, list_rows, resize, signature, space, texts, together

DOWNLOADS = Path(__file__).resolve().parents[1] / 'downloads'


def person(mark, at, first, prefix, gender=True):
    """Họ tên, số định danh và ngày cấp, nơi cấp, ngày sinh, nơi cư trú, nơi ở hiện nay."""
    mark.dots(at(first), prefix + 'Name')
    mark.dots(at(first + 1), prefix + 'Id', *date(prefix + 'Issued'))
    mark.dots(at(first + 2), prefix + 'Place')
    if gender:
        mark.dots(at(first + 3), *date(prefix + 'Birth'), prefix + 'Gender', prefix + 'Ethnic')
        first += 1
    mark.dots(at(first + 3), prefix + 'Home')
    mark.dots(at(first + 4), prefix + 'Current')


def disability(mark, at, first):
    mark.boxes(at(first), 'levelMild', 'levelSevere', 'levelExtreme')
    mark.boxes(at(first + 1), 'typeMotor', 'typeMental')
    mark.boxes(at(first + 2), 'typeHearing', 'typeIntellect')
    mark.boxes(at(first + 3), 'typeVision', 'typeOther')
    mark.dots(at(first + 3), 'typeDetail')
    mark.dots(at(first + 4), 'certNumber', *date('cert'), 'certPlace')


def payment(mark, at, first):
    mark.boxes(at(first), 'payCash')
    mark.boxes(at(first + 1), 'payBank')
    mark.boxes(at(first + 5), 'payWallet')
    for offset, key in [(2, 'bankNumber'), (3, 'bankHolder'), (4, 'bankName'),
                        (6, 'walletNumber'), (7, 'walletHolder'), (8, 'walletType')]:
        mark.dots(at(first + offset), key)


def allowance(mark, at):
    for index, key in enumerate(['groupChild', 'groupStudent', 'groupSingle', 'groupDisabled', 'groupInfant', 'groupHiv',
                                 'groupElder', 'groupPension'], 403):
        mark.boxes(at(index), key)
    mark.dots(at(412), 'agency')
    person(mark, at, 416, 'ben')
    mark.dots(at(422), 'benPhone')
    mark.boxes(at(423), 'insuranceNo', 'insuranceYes')
    mark.dots(at(424), 'insurance')
    for index, key in enumerate(['retire', 'insured', 'social', 'merit', 'other'], 426):
        mark.boxes(at(index), key)
        keys = [key + 'Amount', key + 'Month', key + 'Year']
        if key == 'merit':
            # Hàng chấm của mức hưởng nằm ở hai đoạn chữ, gộp về đoạn đầu.
            texts(at(index))[-3].text = texts(at(index))[-3].text.lstrip('.…')
        mark.dots(at(index), *(['otherTitle'] if key == 'other' else []), *keys)
    person(mark, at, 432, 'guardian')
    mark.dots(at(438), 'guardianPhone')
    mark.dots(at(439), 'guardianRelation')
    mark.boxes(at(443), 'abandoned')
    for prefix, first in [('father', 446), ('mother', 460)]:
        person(mark, at, first, prefix)
        for index, key in enumerate(['Dead', 'Unknown', 'Missing', 'Facility', 'Prison', 'Measure'], first + 7):
            mark.boxes(at(index), prefix + key)
    mark.dots(at(475), 'school')
    mark.dots(at(476), 'schoolClass')
    mark.boxes(at(478), 'singlePoor', 'singleNearPoor')
    for index, key in enumerate(['maritalUnknown', 'maritalNever', 'maritalMarried', 'maritalEnded', 'maritalMissing'], 481):
        mark.boxes(at(index), key)
    mark.dots(at(486), 'children')
    list_rows(at(489), 'young', 'moreYoung', ['Name', 'Id', 'Birth'])
    list_rows(at(495), 'pupil', 'morePupil', ['Name', 'Id', 'Birth', 'School'])
    mark.boxes(at(497), 'elderPoor', 'elderNearPoor')
    mark.boxes(at(499), 'supporterNo')
    mark.boxes(at(500), 'supporterYes', 'supporterAidNo', 'supporterAidYes')
    # Bớt dấu cách giữa các ô chọn để dấu ngoặc và mức độ khuyết tật nằm gọn trên một dòng.
    for index, spaces in [(500, 2), (502, 12)]:
        for t in texts(at(index)):
            t.text = re.sub(' {%d,}' % (spaces + 1), ' ' * spaces, t.text)
    disability(mark, at, 502)
    mark.boxes(at(508), 'infantArea')
    mark.boxes(at(510), 'hivPoor', 'hivNearPoor')
    mark.boxes(at(511), 'hivIncomeNo', 'hivIncomeYes')
    mark.boxes(at(513), 'pension75')
    mark.boxes(at(514), 'pension70')
    person(mark, at, 517, 'receiver')
    payment(mark, at, 524)
    signature(mark, at(535))
    together(at(538))
    # Tiêu đề và lời dẫn của bảng không nằm lại cuối trang trước.
    follow(*[at(i) for i in (487, 493, 512, 515)])
    at(487).find(W + 'pPr/' + W + 'spacing').set(W + 'after', '80')
    drop(*[at(i) for i in (537, 534, 494, 492, 491, 488, 413, 398)])


def care(mark, at):
    for index, key in enumerate(['groupHome', 'groupFoster', 'groupDisabled'], 548):
        mark.boxes(at(index), key)
    mark.dots(at(552), 'agency')
    person(mark, at, 554, 'self')
    mark.dots(at(560), 'selfPhone')
    mark.boxes(at(561), 'poor', 'nearPoor')
    for index, key in enumerate(['maritalUnknown', 'maritalNever', 'maritalMarried', 'maritalEnded', 'maritalMissing',
                                 'maritalOther'], 563):
        mark.boxes(at(index), key)
    mark.dots(at(568), 'maritalDetail')
    person(mark, at, 570, 'spouse')
    mark.dots(at(576), 'spousePhone')
    # Bớt dấu cách giữa các ô chọn để mức độ khuyết tật nằm gọn trên một dòng.
    for t in texts(at(579)):
        t.text = re.sub(' {16,}', ' ' * 16, t.text)
    disability(mark, at, 579)
    mark.boxes(at(585), 'aidNo')
    mark.boxes(at(586), 'aidYes')
    mark.dots(at(586), 'aidNumber', *date('aid'))
    mark.dots(at(587), 'aidPlace')
    mark.boxes(at(588), 'pregnantNo', 'pregnantYes')
    mark.dots(at(589), 'pregnantMonth', 'pregnantYear')
    list_rows(at(592), 'baby', 'moreBaby', ['Name', 'Id', 'Birth'])
    mark.dots(at(595), 'careTotal')
    table = at(596)
    resize(table, [620, 1350, 1280, 1100, 1850, 1650, 850, 1053])
    list_rows(table, 'care', 'moreCare', ['Name', 'Id', 'Birth', 'Home', 'Decision', 'Member', 'Received'], 20)
    person(mark, at, 599, 'receiver', gender=False)
    payment(mark, at, 605)
    mark.dots(at(614), 'agencyAgain', 'careTotalAgain')
    signature(mark, at(617))
    together(at(654))
    follow(at(594), at(595))
    # Bản Công báo chèn hơn ba mươi đoạn trống trước ghi chú.
    drop(*[at(i) for i in [*range(621, 654), 541]])


def funeral(mark, at):
    mark.dots(at(661), 'agency')
    gather(*[at(i) for i in (676, 679, 680)])
    for index, keys in [(665, ['selfId', *date('selfIssued')]), (672, ['deadGender', 'deadEthnic']),
                        (674, ['deadId', *date('deadIssued')]), (676, ['deathHour', 'deathMinute', 'deathDay', 'deathMonth']),
                        (679, ['paperNumber']), (680, ['paperRest', 'paperDay', 'paperMonth']),
                        (687, ['decisionNumber', *date('decision'), 'decisionPlace']), (691, ['organizerBirth']),
                        (692, ['organizerId', *date('organizerIssued')]), (700, ['orgLeader']),
                        (708, ['walletNumber']), (709, ['walletHolder']), (710, ['walletType'])]:
        mark.dots(at(index), *keys)
    for index, key in [(664, 'selfName'), (666, 'selfPlace'), (667, 'selfHome'), (668, 'request'), (670, 'deadName'),
                       (671, 'deadBirth'), (672, 'deadNation'), (673, 'deadHome'), (675, 'deadPlace'), (676, 'deathYear'),
                       (677, 'deathPlace'), (678, 'cause'), (679, 'paperPlace'), (680, 'paperYear'),
                       (690, 'organizerName'), (691, 'organizerGender'), (693, 'organizerPlace'), (694, 'organizerHome'),
                       (695, 'relation'), (696, 'organizerPhone'), (698, 'orgName'), (699, 'orgAddress'),
                       (700, 'orgTitle'), (701, 'orgPhone'), (704, 'bankHolder'), (705, 'bankNumber'), (706, 'bankName')]:
        mark.tabs(at(index), key)
    for index, key in enumerate(['groupAllowance', 'groupChild', 'group75', 'group70', 'groupUrgent'], 682):
        mark.boxes(at(index), key)
    mark.symbols(at(703), 'payBank')
    mark.boxes(at(707), 'payWallet')
    mark.symbols(at(711), 'payCash')
    for key in ('selfId', 'deadId', 'organizerId'):
        mark.blanks[key] = '………'
    space(at(661))
    # Lời dẫn đi liền với ô chọn đầu tiên, thông tin ví điện tử nằm cùng một trang.
    follow(*[at(i) for i in (681, 707, 708, 709)])
    signature(mark, at(714))
    for t in texts(at(714)):
        t.text = t.text.replace('}} ,', '}},')
    together(at(751))
    # Bản Công báo chèn hơn ba mươi đoạn trống trước ghi chú.
    drop(*[at(i) for i in range(716, 751)])


def residence(mark, at):
    gather(at(759), at(792), at(797))
    mark.dots(at(759), 'agency', 'facility')
    person(mark, at, 762, 'ben')
    mark.dots(at(768), 'benPhone')
    for index, key in enumerate(['retire', 'pension', 'insured', 'social', 'merit', 'other'], 770):
        mark.boxes(at(index), key)
    mark.dots(at(773), 'socialNumber', *date('social'), 'socialPlace')
    mark.dots(at(775), 'otherTitle')
    mark.boxes(at(776), 'poor', 'nearPoor')
    for index, key in enumerate(['groupChild', 'groupStudent', 'groupDisabled', 'groupHiv', 'groupElder', 'groupUrgent'], 778):
        mark.boxes(at(index), key)
    # Bớt dấu cách giữa các ô chọn để mức độ khuyết tật nằm gọn trên một dòng.
    for t in texts(at(785)):
        t.text = re.sub(' {16,}', ' ' * 16, t.text)
    mark.boxes(at(785), 'levelMild', 'levelSevere', 'levelExtreme')
    mark.boxes(at(786), 'typeMotor', 'typeMental')
    mark.boxes(at(787), 'typeHearing', 'typeIntellect')
    mark.boxes(at(788), 'typeVision', 'typeOther')
    mark.dots(at(789), 'certNumber', *date('cert'), 'certPlace')
    mark.dots(at(792), 'guardianName', 'guardianId', *date('guardianIssued'))
    for index, keys in [(793, ['Place']), (794, [*date('Birth'), 'Gender', 'Ethnic']), (795, ['Home']), (796, ['Current']),
                        (797, ['Relation']), (798, ['Phone'])]:
        mark.dots(at(index), *['guardian' + key for key in keys])
    mark.dots(at(800), 'benAgain', 'facilityAgain')
    for t in texts(at(794)):
        t.text = re.sub(r'\s*/\s*', '/', t.text)
    # Dòng còn hàng chấm mà dàn đều hai lề thì chữ bị kéo giãn.
    for i in (789, 800):
        at(i).find(W + 'pPr/' + W + 'jc').set(W + 'val', 'left')
    signature(mark, at(803))
    for t in texts(at(803)):
        t.text = t.text.replace('}} ,', '}},')
    # Thu khoảng cách giữa các dòng để có chỗ ký mà ghi chú không bị đẩy sang trang ba.
    for i in range(762, 802):
        space = at(i).find(W + 'pPr/' + W + 'spacing')
        for side in ('before', 'after'):
            if int(space.get(W + side) or 0) > 60:
                space.set(W + side, '60')
    line = at(803).find(W + 'tr')
    props = xml.Element(W + 'trPr')
    xml.SubElement(props, W + 'cantSplit')
    xml.SubElement(props, W + 'trHeight', {W + 'val': '1700', W + 'hRule': 'atLeast'})
    line.find(W + 'tc').addprevious(props)
    follow(at(801), at(802))
    together(at(805))


SIGNS = [6, 6, 7, 5, 4, 3]


def assessment(mark, at):
    gather(*[at(i) for i in (155, 164, 165, 166, 167, 169, 170, 171, 172, 173, 182)])
    # Dòng cấp huyện giữ nguyên hàng chấm vì không còn cấp này.
    mark.dots(at(155), 'agency', None, 'province')
    space(at(155))
    for index, key in enumerate(['askFirst', 'askAgain', 'askReissue', 'askReplace'], 157):
        mark.symbols(at(index), key)
    for index, keys in [(164, ['personName']), (165, [*date('birth'), 'personGender']), (166, ['personId']),
                        (167, ['personHome']), (169, ['repName']), (170, ['relation']), (171, ['repId']),
                        (172, ['repHome']), (173, ['repPhone'])]:
        mark.dots(at(index), *keys)
    lines = iter(at(176).findall(W + 'tr')[1:])
    for group, count in enumerate(SIGNS, 1):
        for name in ['kind' + str(group)] + ['sign%d_%d' % (group, i) for i in range(1, count + 1)]:
            row(next(lines), [None, None, name + 'Yes', name + 'No'])
    if next(lines, None) is not None:
        raise ValueError('Bảng dạng khuyết tật đã thay đổi')
    for i, line in enumerate(at(180).findall(W + 'tr')[1:], 1):
        row(line, [None] + ['act%d%s' % (i, level) for level in 'ABCD'])
    for table in (at(176), at(180)):
        lines = table.findall(W + 'tr')
        for line in lines:
            props = line.find(W + 'trPr')
            if props is None:
                props = xml.Element(W + 'trPr')
                line.find(W + 'tc').addprevious(props)
            props.insert(0, xml.Element(W + 'cantSplit'))
            for p in line.iter(W + 'p'):
                if content(p).startswith('{{') and p.find(W + 'pPr/' + W + 'jc') is None:
                    p.find(W + 'pPr/' + W + 'rPr').addprevious(xml.Element(W + 'jc', {W + 'val': 'center'}))
        # Tiêu đề bảng lặp lại ở trang sau.
        lines[0].find(W + 'trPr').append(xml.Element(W + 'tblHeader'))
    # Tên mục đi liền với bảng, không nằm riêng cuối trang.
    for node in [at(174), at(175), at(178), at(179), *at(176)[2].iter(W + 'p'), *at(180)[2].iter(W + 'p')]:
        node.find(W + 'pPr').insert(0, xml.Element(W + 'keepNext'))
    mark.dots(at(182), 'signPlace', *date('sign'))


def amended(source, digest, target):
    """Khoản 5 Điều 2 Thông tư số 08/2023/TT-BLĐTBXH bãi bỏ nội dung "Hộ khẩu thường trú" tại Mẫu số 01."""
    if sha256(source.read_bytes()).hexdigest() != digest:
        raise ValueError('Nguồn đã đổi, cần kiểm tra lại')
    with ZipFile(source) as archive:
        parts = {name: parse(archive.read(name)) for name in archive.namelist()
                 if name.endswith(('.xml', '.rels')) and name != 'word/_rels/numbering.xml.rels'}
    body = parts[DOC].find(W + 'body')
    for index in (173, 167):
        node = body[index]
        if re.sub(r'[.\s]', '', content(node)) != '-Hộkhẩuthườngtrú:':
            raise ValueError('Không tìm thấy nội dung bị bãi bỏ')
        body.remove(node)
    # Ngắt trang trước mẫu và hình đánh dấu đầu dòng không thuộc mẫu.
    page = body[149].find('.//' + W + 'br')
    page.getparent().remove(page)
    for tag in ('numPicBullet', 'lvlPicBulletId'):
        for node in list(parts['word/numbering.xml'].iter(W + tag)):
            node.getparent().remove(node)
    save(target, parts)
    return sha256(target.read_bytes()).hexdigest()


def poverty(mark, at):
    gather(*[at(i) for i in (152, 153, 154, 158, 160)])
    for index, keys in [(146, ['kind']), (148, ['agency']), (150, ['selfName', 'selfGender']),
                        (151, [*date('selfBirth'), 'selfEthnic']), (152, ['selfId', *date('selfIssued')]),
                        (153, ['selfHome']), (154, ['selfCurrent']), (157, ['reason']), (158, ['reasonRest'])]:
        mark.dots(at(index), *keys)
    table = at(156)
    resize(table, [590, 2200, 1150, 1400, 1850, 2166])
    # Bảng rộng hơn vùng chữ, đặt giữa trang để không lệch hẳn sang phải.
    indent = table.find(W + 'tblPr/' + W + 'tblInd')
    indent.addprevious(xml.Element(W + 'jc', {W + 'val': 'center'}))
    indent.getparent().remove(indent)
    narrow(table)
    keep(table)
    lines = table.findall(W + 'tr')[1:]
    for line, name in zip(lines, ['member1', 'member2', 'member3', 'more{i}'], strict=True):
        cells = line.findall(W + 'tc')
        for cell in cells[1:]:
            # Dấu cách in sẵn làm lệch chữ trong ô.
            for t in texts(cell):
                t.getparent().getparent().remove(t.getparent())
        row(line, [None] + [name + c for c in ('Name', 'Gender', 'Birth', 'Relation', 'State')])
    dots, = texts(lines[-1].find(W + 'tc'))
    dots.text = token('more{i}Seq')
    resize(at(160), [3980, 5000])
    mark.dots(at(160), 'signPlace', *date('sign'))
    # Lý do và chỗ ký nằm cùng trang, chừa khoảng trống để ký.
    for i in (157, 158):
        together(at(i))
        at(i).find(W + 'pPr').insert(0, xml.Element(W + 'keepNext'))
        # Giãn dòng vừa phải để hộ sáu, bảy người vẫn nằm gọn một trang.
        spacing = at(i).find(W + 'pPr/' + W + 'spacing')
        spacing.set(W + 'line', '252')
        spacing.set(W + 'before', '80' if i == 157 else '0')
    for i in (148, 150):
        at(i).find(W + 'pPr/' + W + 'spacing').set(W + 'before', '120')
    line = at(160).find(W + 'tr')
    props = xml.Element(W + 'trPr')
    xml.SubElement(props, W + 'cantSplit')
    xml.SubElement(props, W + 'trHeight', {W + 'val': '1560', W + 'hRule': 'atLeast'})
    line.find(W + 'tc').addprevious(props)
    # Đoạn cuối rất thấp để Word không tự thêm một trang trắng sau bảng.
    end = xml.Element(W + 'p')
    xml.SubElement(xml.SubElement(end, W + 'pPr'), W + 'spacing',
                   {W + 'before': '0', W + 'after': '0', W + 'line': '20', W + 'lineRule': 'exact'})
    at(160).addnext(end)
    drop(*[at(i) for i in (159, 149, 147, 145, 142)])


def main():
    decree = ('335-2026-nd-cp-1.docx', 'e7b9e8614ce874b7d2382af4ca40595a7acade697777cc1b4646ed5f0cd01694', '2026-10-05')
    circular = ('25-2026-tt-bnnmt-1.docx', '6b157d5014033cee56eeab04dd4f25f1436937a287ad5636d1e1c1e1573c3a79', '2026-09-01')
    for form, (source, digest, version), start, stop, title, mark in [
        ('tgxh-1', decree, 396, 539, 'TỜ KHAI ĐỀ NGHỊ TRỢ CẤP XÃ HỘI, TRỢ CẤP HƯU TRÍ XÃ HỘI', allowance),
        ('tgxh-2', decree, 540, 655, 'ĐỀ NGHỊ NHẬN HỖ TRỢ KINH PHÍ CHĂM SÓC, NUÔI DƯỠNG ', care),
        ('tgxh-3', decree, 656, 752, 'TỜ KHAI ĐỀ NGHỊ HỖ TRỢ CHI PHÍ MAI TÁNG', funeral),
        ('tgxh-4', decree, 753, 806, 'TỜ KHAI ĐỀ NGHỊ CHĂM SÓC, NUÔI DƯỠNG ', residence),
        ('hn-1', circular, 141, 161, 'GIẤY ĐỀ NGHỊ RÀ SOÁT, CÔNG NHẬN ……………….', poverty),
    ]:
        if len(sys.argv) > 1 and form not in sys.argv[1:]:
            continue
        build(form, version, DOWNLOADS / source, digest, start, stop, title,
              lambda marker, at, fill=mark: fill(Sheet(marker.blanks), at))
    if len(sys.argv) < 2 or 'kt-1' in sys.argv[1:]:
        # Công báo chỉ có tệp .doc, bản .docx do Word lưu lại từ tệp đó.
        source = Path(__file__).with_name('01-2019-tt-bldtbxh-1.docx')
        with TemporaryDirectory() as folder:
            target = Path(folder) / source.name
            digest = amended(source, 'e14c3962ceacb96861bf04614e91a07639111c4517ae71c70f8fc752136bc90f', target)
            build('kt-1', '2023-10-12', target, digest, 149, 183, 'ĐƠN ĐỀ NGHỊ XÁC ĐỊNH, XÁC ĐỊNH LẠI MỨC ĐỘ KHUYẾT TẬT',
                  lambda marker, at: assessment(Sheet(marker.blanks), at))


if __name__ == '__main__':
    main()
