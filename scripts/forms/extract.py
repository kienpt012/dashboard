"""Tách một mẫu DOCX ở ranh giới đoạn, giữ kiểu, bảng, phần trang và chú thích."""
from copy import deepcopy
from hashlib import sha256
from pathlib import Path
import re
from zipfile import ZipFile, ZIP_DEFLATED, ZipInfo

from lxml import etree as xml

W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
R = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'
DOC = 'word/document.xml'


def parse(data):
    if b'<!DOCTYPE' in data:
        raise ValueError('Không hỗ trợ DTD')
    return xml.fromstring(data, xml.XMLParser(resolve_entities=False, no_network=True))


def content(node):
    return ''.join(t.text or '' for t in node.iter(W + 't'))


def save(path, parts):
    # Cố định siêu dữ liệu ZIP để cùng nguồn có cùng dấu kiểm trên mọi hệ điều hành.
    with ZipFile(path, 'w') as out:
        for name, tree in sorted(parts.items()):
            data = xml.tostring(tree, encoding='UTF-8', xml_declaration=True, standalone=True)
            entry = ZipInfo(name)
            entry.create_system = 0
            out.writestr(entry, data, compress_type=ZIP_DEFLATED)


def extract(source: Path, digest: str, start: int, stop: int, title: str, number: int = 1):
    """number là số thứ tự khi tên mẫu do Word tự đánh, để bản trích không bắt đầu lại từ 1."""
    if sha256(source.read_bytes()).hexdigest() != digest:
        raise ValueError('Nguồn đã đổi, cần kiểm tra lại ranh giới mẫu')
    parts = {}
    with ZipFile(source) as archive:
        names = {entry.filename.replace('\\', '/'): entry for entry in archive.infolist()}
        if len(names) != len(archive.infolist()):
            raise ValueError('Tên phần trong tệp ZIP bị trùng')

        def load(name):
            if names[name].file_size > 32 * 1024 * 1024:
                raise ValueError('Phần XML quá lớn')
            parts[name] = parse(archive.read(names[name]))
            return parts[name]

        body = load(DOC).find(W + 'body')
        if not 0 <= start < stop < len(body) or title not in [content(n) for n in body[start:stop]]:
            raise ValueError('Không tìm thấy mẫu tại vị trí đã khai báo')
        # Tính chất trang nằm ở cuối phần, có thể ở đoạn sau bảng ký tên.
        section = next(node for block in body[stop:] for node in block.iter(W + 'sectPr'))
        # Đầu trang và chân trang là của số Công báo, không thuộc mẫu.
        section = deepcopy(section)
        for node in [n for n in section if n.tag in (W + 'headerReference', W + 'footerReference')]:
            section.remove(node)
        body[:] = [*body[start:stop], section]
        ids = {v for n in body.iter() for k, v in n.items() if k.startswith(R)}
        roots = load('_rels/.rels')
        roots[:] = [r for r in roots if r.get('Target') == DOC and not r.get('TargetMode')]
        links = load('word/_rels/document.xml.rels')
        for link in list(links):
            target = link.get('Target')
            if link.get('TargetMode') or not (
                re.fullmatch(r'(styles|settings|webSettings|fontTable|numbering|theme/theme1|footnotes|endnotes)\.xml', target)
                or link.get('Id') in ids and re.fullmatch(r'(header|footer)\d+\.xml', target)
            ):
                links.remove(link)
                continue
            tree = load('word/' + target)
            if target in ('footnotes.xml', 'endnotes.xml'):
                ref = W + target[:-5] + 'Reference'
                used = {r.get(W + 'id') for r in body.iter(ref)}
                tree[:] = [n for n in tree if n.get(W + 'type') in ('separator', 'continuationSeparator')
                           or n.get(W + 'id') in used]
        if ids - {rel.get('Id') for rel in links}:
            raise ValueError('Mẫu có liên kết hoặc đối tượng chưa hỗ trợ')
        if number > 1:
            levels = [n for n in parts['word/numbering.xml'].iter(W + 'lvl') if n.get(W + 'ilvl') == '0'
                      and n.find(W + 'lvlText').get(W + 'val') == 'Mẫu số %1']
            if not levels:
                raise ValueError('Tên mẫu không do Word tự đánh số')
            for level in levels:
                level.find(W + 'start').set(W + 'val', str(number))
        types = load('[Content_Types].xml')
        types[:] = [n for n in types if n.get('Extension') in ('xml', 'rels')
                    or n.get('PartName', '')[1:] in parts]

    unsupported = {W + tag for tag in ('object', 'altChunk', 'fldSimple', 'attachedTemplate', 'updateFields')}
    for name, tree in parts.items():
        for node in tree.iter():
            if node.tag in unsupported:
                raise ValueError('Tệp có đối tượng không hỗ trợ')
            if node.tag == W + 'instrText' and not re.fullmatch(r'\s*PAGE(?:\s+\\\*\s+MERGEFORMAT)?\s*', node.text or ''):
                raise ValueError('Mẫu có trường động ngoài số trang')
            if any(k.startswith(R) for k in node.attrib) and name != DOC:
                raise ValueError('Phần phụ có quan hệ ngoài tài liệu')
            node.attrib.pop('{urn:schemas-microsoft-com:office:office}gfxdata', None)
    return parts
