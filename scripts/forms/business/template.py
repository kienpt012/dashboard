"""Dựng Mẫu số 1 đến 5 Phụ lục II từ bản hợp nhất 28/2026/VBHN-TT-BTC."""
from copy import deepcopy
from pathlib import Path
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from extract import W
from mark import build, check, narrow, row

SOURCE = Path(__file__).resolve().parents[1] / 'downloads/28-2026-vbhn-tt-btc-1.docx'
DIGEST = '1580bed0b29bd7b4f61d29bdde38a6831aef0211d962a4c50df7f76dec2f5979'
VERSION = '2025-07-01'


def people(table, *prefixes):
    narrow(table)
    lines = table.findall(W + 'tr')[-len(prefixes):]
    for line, prefix in zip(lines, prefixes, strict=True):
        row(line, [prefix + k for k in ['Seq', 'Name', 'Date', 'Id', 'Gender', 'Nationality', 'Ethnicity',
                                        'Permanent', 'Current']] + [None], 20)


def another(table):
    """Thêm một dòng trống giống dòng cuối."""
    line = table.findall(W + 'tr')[-1]
    extra = deepcopy(line)
    line.addnext(extra)
    return line, extra


def residence(mark, node, prefix):
    mark.dots(node, *[prefix + k for k in ['Ethnicity', 'Nationality', 'PermanentStreet', 'PermanentWard', 'PermanentCity',
                                           'CurrentStreet', 'CurrentWard', 'CurrentCity']])
    for tab in node.findall('.//' + W + 'r/' + W + 'tab'):
        tab.getparent().remove(tab)


def heading(mark, at, first, agency):
    mark.dots(at(first), None, 'signPlace', 'signDay', 'signMonth', 'signYear')
    mark.dots(at(agency), 'agency')
    mark.tabs(at(agency + 1), 'business')
    mark.tabs(at(agency + 2), 'code')


def register(mark, at):
    mark.dots(at(3099), 'signPlace', 'signDay', 'signMonth', 'signYear')
    mark.dots(at(3101), 'agency')
    mark.tabs(at(3102), 'ownerName')
    mark.date(at(3103), 'birthDay', 'birthMonth', 'birthYear')
    mark.tabs(at(3104), 'ownerGender')
    mark.dots(at(3105), 'ownerId')
    mark.dots(at(3106), 'ownerPhone', 'ownerEmail')
    residence(mark, at(3108), 'owner')
    for index, key in [(3112, 'business'), (3113, 'foreign'), (3114, 'short'), (3116, 'officeStreet'),
                       (3117, 'officeWard'), (3118, 'officeCity'), (3127, 'capital'), (3130, 'taxStreet'),
                       (3131, 'taxWard'), (3132, 'taxCity'), (3135, 'workers')]:
        mark.tabs(at(index), key)
    mark.tabs(at(3120), 'officePhone', 'fax')
    mark.tabs(at(3121), 'officeEmail', 'website')
    check(at(3122), 'mobile')
    line, extra = another(at(3124))
    row(line, ['mainSeq', 'mainIndustry', 'mainCode', 'mainMark'])
    row(extra, ['industry{i}Seq', 'industry{i}Title', 'industry{i}Code', None])
    mark.tabs(at(3133), 'taxPhone', 'taxEmail')
    mark.dots(at(3134), 'startDay', 'startMonth', 'startYear')
    check(at(3136), 'fixedTax')
    check(at(3137), 'declaredTax')
    check(at(3139), 'family', 'individual')
    people(at(3141), 'tableOwner', 'member{i}')


def change(mark, at):
    heading(mark, at, 3150, 3153)
    # Mục A, mỗi nội dung thay đổi một trang.
    for index, key in [(3164, 'newBusiness'), (3165, 'newForeign'), (3166, 'newShort'), (3170, 'officeStreet'),
                       (3171, 'officeWard'), (3172, 'officeCity'), (3203, 'newCapital'), (3204, 'capitalDate'),
                       (3205, 'capitalForm')]:
        mark.tabs(at(index), key)
    mark.tabs(at(3173), 'officePhone', 'fax')
    mark.tabs(at(3174), 'officeEmail', 'website')
    check(at(3175), 'mobile')
    check(at(3180), 'ownerGone', 'ownerDelegated')
    for prefix, first in [('old', 3182), ('new', 3191)]:
        mark.tabs(at(first), prefix + 'Name')
        mark.date(at(first + 1), prefix + 'Day', prefix + 'Month', prefix + 'Year')
        mark.dots(at(first + 2), prefix + 'Gender')
        mark.dots(at(first + 3), prefix + 'Id')
        mark.dots(at(first + 4), prefix + 'Phone', prefix + 'Email')
        residence(mark, at(first + 6), prefix)
    people(at(3200), 'head', 'member{i}')
    row(at(3208).findall(W + 'tr')[-1], ['add{i}Seq', 'add{i}Title', 'add{i}Code', 'add{i}Main'])
    row(at(3210).findall(W + 'tr')[-1], ['drop{i}Seq', 'drop{i}Title', 'drop{i}Code', 'drop{i}Main'])
    row(at(3212).findall(W + 'tr')[-1], ['mainSeq', 'mainIndustry', 'mainCode'])
    # Hai chỉ tiêu nằm chung một ô, tách thành hai dòng để giá trị cũ và mới thẳng hàng.
    line, extra = another(at(3216))
    for item, keep in [(line, 0), (extra, 1)]:
        cell = item.find(W + 'tc')
        cell.remove(cell.findall(W + 'p')[1 - keep])
        for height in item.iter(W + 'trHeight'):
            height.set(W + 'val', str(int(height.get(W + 'val')) // 2))
    row(line, [None, 'taxOld', 'taxNew'])
    mark.dots(extra, 'taxItem')
    row(extra, [None, 'taxItemOld', 'taxItemNew'])
    # Mục B có sáu tab liền nhau tạo thành dòng chấm.
    corrections = at(3221)
    for tab in corrections.findall('.//' + W + 'r/' + W + 'tab')[1:]:
        tab.getparent().remove(tab)
    mark.tabs(corrections, 'corrections')
    # Mục C, nội dung trên giấy đã được cấp trước Nghị định số 168/2025/NĐ-CP.
    for index, key in [(3226, 'certName'), (3228, 'certStreet'), (3229, 'certWard'), (3230, 'certCity'),
                       (3236, 'certCapital')]:
        mark.tabs(at(index), key)
    mark.tabs(at(3231), 'certPhone', 'certFax')
    mark.tabs(at(3232), 'certEmail', 'certWebsite')
    line, extra = another(at(3234))
    row(line, ['certMainSeq', 'certMain', 'certMainCode', 'certMainMark'])
    row(extra, ['trade{i}Seq', 'trade{i}Title', 'trade{i}Code', None])
    mark.dots(at(3239), 'certTaxStreet', 'certTaxWard', 'certTaxCity', 'certTaxPhone', 'certTaxFax', 'certTaxEmail',
              'certWorkers')
    for tab in at(3239).findall('.//' + W + 'r/' + W + 'tab'):
        tab.getparent().remove(tab)
    check(at(3242), 'certFamily', 'certIndividual')
    another(at(3244))
    people(at(3244), 'certOwner', 'relative{i}')


def pause(mark, at):
    heading(mark, at, 3253, 3255)
    mark.dots(at(3261), 'fromDay', 'fromMonth', 'fromYear', 'toDay', 'toMonth', 'toYear')
    mark.tabs(at(3262), 'pauseReason')
    mark.dots(at(3264), 'resumeDay', 'resumeMonth', 'resumeYear')
    mark.dots(at(3265), 'resumeReason')


def close(mark, at):
    heading(mark, at, 3270, 3272)


def reissue(mark, at):
    heading(mark, at, 3281, 3283)
    mark.tabs(at(3287), 'reason')


def main():
    for form, start, stop, title, mark, number in [
        ('hkd-1', 3095, 3148, 'GIẤY ĐỀ NGHỊ ĐĂNG KÝ HỘ KINH DOANH', register, 1),
        ('hkd-2', 3149, 3250, 'GIẤY ĐỀ NGHỊĐăng ký thay đổi nội dung đăng ký hộ kinh doanh', change, 2),
        ('hkd-3', 3252, 3268, 'GIẤY ĐỀ NGHỊ Đăng ký tạm ngừng kinh doanh/tiếp tục kinh doanh trước thời hạn '
                              'đã đăng ký của hộ kinh doanh', pause, 1),
        ('hkd-4', 3269, 3279, 'THÔNG BÁOVề việc chấm dứt hoạt động hộ kinh doanh', close, 1),
        ('hkd-5', 3280, 3290, 'GIẤY ĐỀ NGHỊCấp lại Giấy chứng nhận đăng ký hộ kinh doanh', reissue, 1),
    ]:
        build(form, VERSION, SOURCE, DIGEST, start, stop, title, mark, number)


if __name__ == '__main__':
    main()
