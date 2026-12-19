import { SaxesParser } from 'saxes';

// Đọc XML của hệ thống nguồn thành cây đối tượng để ánh xạ giống JSON:
//  • tên phần tử, thuộc tính bỏ tiền tố không gian tên (ns2:HoSo → HoSo); thuộc tính ghi khoá '@tên';
//  • phần tử chỉ có chữ thành chuỗi; phần tử lặp lại thành mảng; chữ lẫn với phần tử con ghi ở '#text';
//  • xsi:nil="true" thành null.
// Không xử lý DTD: tài liệu có DOCTYPE bị từ chối, nên không có thực thể ngoài hay thực thể lồng nhau.

const MAX_DEPTH = 100;
const MAX_ELEMENTS = 500_000;

export class XmlFormatError extends Error {}

type Frame = { name: string; attributes: [string, string][]; children: [string, unknown][]; text: string[] };

function localName(name: string): string {
  const index = name.indexOf(':');
  return index >= 0 ? name.slice(index + 1) : name;
}

function build(frame: Frame): unknown {
  const text = frame.text.join('').trim();
  const nil = frame.attributes.some(([name, value]) => name === 'nil' && value === 'true');
  if (nil && !frame.children.length) return null;
  const attributes = frame.attributes.filter(([name]) => name !== 'nil');
  if (!attributes.length && !frame.children.length) return text;
  const node: Record<string, unknown> = Object.create(null);
  for (const [name, value] of attributes) node[`@${name}`] = value;
  for (const [name, value] of frame.children) {
    if (!Object.prototype.hasOwnProperty.call(node, name)) node[name] = value;
    else if (Array.isArray(node[name])) (node[name] as unknown[]).push(value);
    else node[name] = [node[name], value];
  }
  if (text) node['#text'] = text;
  return node;
}

export function parseXml(source: string): Record<string, unknown> {
  const parser = new SaxesParser({ xmlns: false, position: false });
  const stack: Frame[] = [];
  let root: Record<string, unknown> | null = null;
  let elements = 0;
  parser.on('doctype', () => {
    throw new XmlFormatError('Tài liệu XML có khai báo DOCTYPE; hệ thống không nhận DTD');
  });
  parser.on('opentag', tag => {
    if (stack.length >= MAX_DEPTH) throw new XmlFormatError('Tài liệu XML lồng quá sâu');
    elements += 1;
    if (elements > MAX_ELEMENTS) throw new XmlFormatError('Tài liệu XML có quá nhiều phần tử');
    const attributes: [string, string][] = [];
    for (const [name, value] of Object.entries(tag.attributes as Record<string, string>)) {
      if (name === 'xmlns' || name.startsWith('xmlns:')) continue;
      attributes.push([localName(name), value]);
    }
    stack.push({ name: localName(tag.name), attributes, children: [], text: [] });
  });
  parser.on('text', text => {
    if (stack.length) stack[stack.length - 1].text.push(text);
  });
  parser.on('cdata', text => {
    if (stack.length) stack[stack.length - 1].text.push(text);
  });
  parser.on('closetag', () => {
    const frame = stack.pop();
    if (!frame) return;
    const value = build(frame);
    if (stack.length) stack[stack.length - 1].children.push([frame.name, value]);
    else {
      root = Object.create(null) as Record<string, unknown>;
      root[frame.name] = value;
    }
  });
  try {
    parser.write(source.replace(/^\uFEFF/, '')).close();
  } catch (error) {
    if (error instanceof XmlFormatError) throw error;
    throw new XmlFormatError('Dữ liệu XML không đúng cú pháp');
  }
  const result = root as Record<string, unknown> | null;
  if (!result) throw new XmlFormatError('Tài liệu XML không có phần tử gốc');
  return result;
}

/** Có khối chữ ký số XML (ds:Signature) ở bất kỳ cấp nào không. */
export function hasXmlSignature(tree: unknown, depth = 0): boolean {
  if (!tree || typeof tree !== 'object' || depth > 20) return false;
  if (Array.isArray(tree)) return tree.some(item => hasXmlSignature(item, depth + 1));
  return Object.entries(tree).some(([key, value]) => key === 'Signature' || hasXmlSignature(value, depth + 1));
}
