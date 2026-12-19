import assert from 'node:assert/strict';
import test from 'node:test';
import { ConnectorKind } from '@prisma/client';
import { checkRecords } from '../src/datasets';
import type { DatasetColumn } from '../src/formula';
import { fillTemplate, jsonEscape, validateConnectorConfig, xmlEscape } from '../src/connectors/config';
import { ConnectorError } from '../src/connectors/errors';
import { assertSuccess, checkSourceUrl, createTransport, hostAllowed, hostPolicy, retryAfterSeconds, sourceLabel } from '../src/connectors/http';
import { fieldPaths, locateRecords, mapRecords, readPath } from '../src/connectors/mapping';
import { describeCycle, nextRunAt, parseUpdateCycle, plannedRunAt, retryAt } from '../src/connectors/schedule';
import { hasXmlSignature, parseXml, XmlFormatError } from '../src/connectors/xml';

const COLUMNS: DatasetColumn[] = [
  { key: 'ma_ho_so', label: 'Mã hồ sơ', type: 'text', required: true },
  { key: 'linh_vuc', label: 'Lĩnh vực', type: 'text' },
  { key: 'ngay_tiep_nhan', label: 'Ngày tiếp nhận', type: 'date', required: true },
  { key: 'so_ngay_xu_ly', label: 'Số ngày xử lý', type: 'number' },
  { key: 'trang_thai', label: 'Trạng thái', type: 'enum', options: ['Đúng hạn', 'Trễ hạn', 'Đang xử lý'] },
  { key: 'truc_tuyen', label: 'Nộp trực tuyến', type: 'boolean' },
];

const POLICY = hostPolicy({ CONNECTOR_ALLOWED_HOSTS: 'lgsp.tphcm.gov.vn, *.lgsp.local' });

function connectorError(code: string) {
  return (error: unknown) => error instanceof ConnectorError && error.code === code;
}

test('update cycles in Vietnamese become schedules; free-form cycles stay manual', () => {
  assert.deepEqual(parseUpdateCycle('Hằng tháng, trước ngày 20'), { unit: 'month', every: 1, day: 20 });
  assert.deepEqual(parseUpdateCycle('Mỗi quý'), { unit: 'quarter', every: 1 });
  assert.deepEqual(parseUpdateCycle('6 tháng một lần, ngày 15'), { unit: 'half', every: 1, day: 15 });
  assert.deepEqual(parseUpdateCycle('Hằng năm'), { unit: 'year', every: 1 });
  assert.deepEqual(parseUpdateCycle('hang ngay'), { unit: 'day', every: 1 });
  assert.deepEqual(parseUpdateCycle('Mỗi 30 phút'), { unit: 'minute', every: 30 });
  assert.deepEqual(parseUpdateCycle('Mỗi 2 giờ'), { unit: 'hour', every: 2 });
  assert.equal(parseUpdateCycle('Mỗi 5 phút'), null, 'too frequent for a government source');
  assert.equal(parseUpdateCycle('Sau mỗi cuộc họp giao ban'), null);
  assert.equal(parseUpdateCycle(''), null);
  assert.equal(describeCycle({ unit: 'month', every: 1, day: 20 }), 'Mỗi tháng, từ ngày 20');
  assert.equal(plannedRunAt('Khi có văn bản mới', true, new Date()), null);
  assert.equal(plannedRunAt('Hằng tháng', false, new Date()), null);
});

test('next run follows the period opening in Vietnam time and waits for the next period after a success', () => {
  const cycle = { unit: 'month' as const, every: 1, day: 20 };
  const now = new Date('2026-12-18T03:00:00Z');
  assert.equal(nextRunAt(cycle, now, null).toISOString(), now.toISOString(), 'never fetched: run now');
  assert.equal(nextRunAt(cycle, now, new Date('2026-11-21T02:00:00Z')).toISOString(), '2026-12-19T17:00:00.000Z', '20/12 00:00 (UTC+7)');
  const afterOpen = new Date('2026-12-21T03:00:00Z');
  assert.equal(nextRunAt(cycle, afterOpen, new Date('2026-11-21T02:00:00Z')).toISOString(), afterOpen.toISOString(), 'period open, not fetched yet');
  assert.equal(nextRunAt(cycle, afterOpen, new Date('2026-12-20T01:00:00Z')).toISOString(), '2027-01-19T17:00:00.000Z');
  const quarter = { unit: 'quarter' as const, every: 1, day: 20 };
  assert.equal(nextRunAt(quarter, new Date('2026-12-25T00:00:00Z'), new Date('2026-12-21T00:00:00Z')).toISOString(), '2027-03-19T17:00:00.000Z');
  assert.equal(nextRunAt({ unit: 'hour', every: 6 }, now, new Date('2026-12-18T01:00:00Z')).toISOString(), '2026-12-18T07:00:00.000Z');
  assert.equal(nextRunAt({ unit: 'day', every: 1 }, now, new Date('2026-12-17T18:00:00Z')).toISOString(), '2026-12-18T17:00:00.000Z');
});

test('failed runs back off 15 minutes doubling up to 6 hours and honour Retry-After', () => {
  const now = new Date('2026-12-18T03:00:00Z');
  const after = (date: Date) => (date.getTime() - now.getTime()) / 60_000;
  assert.equal(after(retryAt(now, 1)), 15);
  assert.equal(after(retryAt(now, 3)), 60);
  assert.equal(after(retryAt(now, 12)), 360);
  assert.equal(after(retryAt(now, 1, 7200)), 120);
  assert.equal(after(retryAt(now, 1, 60)), 15);
  assert.equal(retryAfterSeconds({ 'retry-after': '120' }), 120);
  assert.equal(retryAfterSeconds({ 'retry-after': new Date(Date.parse('2026-12-18T03:10:00Z')).toUTCString() }, Date.parse('2026-12-18T03:00:00Z')), 600);
  assert.equal(retryAfterSeconds({}), undefined);
});

test('XML from source systems: namespaces stripped, attributes, repeated elements, nil and signature', () => {
  const tree = parseXml(`\uFEFF<?xml version="1.0" encoding="UTF-8"?>
<ns2:KetQua xmlns:ns2="urn:lgsp:hoso" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:ds="http://www.w3.org/2000/09/xmldsig#">
  <ns2:HoSo ns2:MaHoSo="A1"><ns2:LinhVuc>Hộ tịch</ns2:LinhVuc><ns2:GhiChu><![CDATA[a < b & c]]></ns2:GhiChu></ns2:HoSo>
  <ns2:HoSo ns2:MaHoSo="A2"><ns2:LinhVuc xsi:nil="true"/><ns2:SoTien don_vi="VND">1500000</ns2:SoTien></ns2:HoSo>
  <ds:Signature><ds:SignatureValue>c2ln</ds:SignatureValue></ds:Signature>
</ns2:KetQua>`);
  const records = locateRecords(tree, 'KetQua.HoSo');
  assert.equal(records.length, 2);
  assert.deepEqual({ ...(records[0].value as object) }, { '@MaHoSo': 'A1', LinhVuc: 'Hộ tịch', GhiChu: 'a < b & c' });
  const second = records[1].value as Record<string, unknown>;
  assert.equal(second.LinhVuc, null);
  assert.equal(readPath(second, 'SoTien.#text'), '1500000');
  assert.equal(readPath(second, 'SoTien/@don_vi'), 'VND');
  assert.equal(hasXmlSignature(tree), true);
  assert.equal(hasXmlSignature(parseXml('<a><b>1</b></a>')), false);
  assert.deepEqual(locateRecords(parseXml('<KetQua><HoSo><Ma>1</Ma></HoSo></KetQua>'), 'KetQua.HoSo').map(item => item.line), [1], 'single element becomes one record');
});

test('XML with DOCTYPE, external entities or broken syntax is rejected', () => {
  const xxe = '<?xml version="1.0"?><!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]><r>&x;</r>';
  assert.throws(() => parseXml(xxe), (error: unknown) => error instanceof XmlFormatError && /DOCTYPE/.test(error.message));
  const bomb = '<!DOCTYPE l [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;&a;">]><l>&b;</l>';
  assert.throws(() => parseXml(bomb), XmlFormatError);
  assert.throws(() => parseXml('<a><b></a>'), XmlFormatError);
  assert.throws(() => parseXml('không phải xml'), XmlFormatError);
  assert.throws(() => parseXml(`${'<a>'.repeat(120)}${'</a>'.repeat(120)}`), /lồng quá sâu/);
});

test('mapping reads nested paths, code tables, constants and machine formats', () => {
  const records = [
    { line: 1, value: { hoSo: { ma: 'A1', linhVuc: { ten: 'Hộ tịch' } }, ngay: '2026-11-30T20:00:00Z', soNgay: '1.5', tt: 1, online: 'true' } },
    { line: 2, value: { hoSo: { ma: 'A2', linhVuc: { ten: 'Đất đai' } }, ngay: 20261202, soNgay: 12, tt: '2', online: 0 } },
    { line: 3, value: { hoSo: { ma: 'A3', linhVuc: { ten: 'Chứng thực' } }, ngay: Date.UTC(2026, 11, 2, 18, 0), soNgay: '2,5', tt: '9', online: 1 } },
  ];
  const mapped = mapRecords(COLUMNS, records, {
    mode: 'replace',
    fields: [
      { column: 'ma_ho_so', source: 'hoSo.ma' },
      { column: 'linh_vuc', source: 'hoSo/linhVuc/ten' },
      { column: 'ngay_tiep_nhan', source: 'ngay' },
      { column: 'so_ngay_xu_ly', source: 'soNgay' },
      { column: 'trang_thai', source: 'tt', map: { 1: 'Đúng hạn', 2: 'Trễ hạn', 3: 'Đang xử lý' } },
      { column: 'truc_tuyen', source: 'online' },
    ],
  });
  const check = checkRecords(COLUMNS, mapped);
  assert.deepEqual(check.rows[0].row, { ma_ho_so: 'A1', linh_vuc: 'Hộ tịch', ngay_tiep_nhan: '2026-12-01', so_ngay_xu_ly: 1.5, trang_thai: 'Đúng hạn', truc_tuyen: true });
  assert.deepEqual(check.rows[1].row, { ma_ho_so: 'A2', linh_vuc: 'Đất đai', ngay_tiep_nhan: '2026-12-02', so_ngay_xu_ly: 12, trang_thai: 'Trễ hạn', truc_tuyen: false });
  assert.equal(check.invalid, 1, 'unknown status code is reported, not guessed');
  assert.deepEqual(check.preview.errors, [{ line: 3, errors: ['Giá trị cột «Trạng thái» không hợp lệ.'] }]);
  const constant = mapRecords(COLUMNS, [{ line: 1, value: { ma: 'B1', ngay: '01/12/2026' } }], {
    mode: 'replace',
    fields: [{ column: 'ma_ho_so', source: 'ma' }, { column: 'ngay_tiep_nhan', source: 'ngay' }, { column: 'linh_vuc', value: 'Hộ tịch' }],
  });
  assert.deepEqual(constant[0].values, { ma_ho_so: 'B1', ngay_tiep_nhan: '2026-12-01', linh_vuc: 'Hộ tịch' });
});

test('mapping without explicit fields matches labels or column codes, and reports non-scalar values', () => {
  const mapped = mapRecords(COLUMNS, [
    { line: 1, value: { 'Mã hồ sơ': 'C1', ngay_tiep_nhan: '2026-12-05', '@trang_thai': 'Đúng hạn', khac: 'bỏ qua' } },
    { line: 2, value: { 'Mã hồ sơ': ['C2', 'C3'], ngay_tiep_nhan: { nam: 2026 } } },
    { line: 3, value: 'không phải bản ghi' },
  ], { mode: 'replace', fields: [] });
  assert.deepEqual(mapped[0], { line: 1, values: { ma_ho_so: 'C1', ngay_tiep_nhan: '2026-12-05', trang_thai: 'Đúng hạn' } });
  assert.deepEqual(mapped[1].errors, ['Trường «Mã hồ sơ» có nhiều giá trị.', 'Trường «ngay_tiep_nhan» không phải giá trị đơn.']);
  assert.deepEqual(mapped[2].errors, ['Bản ghi không phải một đối tượng.']);
  assert.equal(readPath({ MaHoSo: 'x' }, 'mahoso'), 'x', 'single-level names ignore case');
  assert.equal(readPath({ 'a.b': 1, a: { b: 2 } }, 'a.b'), 1, 'exact dotted name first');
  assert.equal(readPath({ list: [{ v: 7 }] }, 'list.0.v'), 7);
  assert.equal(readPath({}, '__proto__.polluted'), undefined);
  assert.deepEqual(fieldPaths({ a: 1, b: { c: 2, d: { '#text': 'x', '@k': 'y' } }, e: [1] }), ['a', 'b.c', 'b.d', 'b.d.@k', 'e']);
});

test('records path errors are explicit', () => {
  assert.throws(() => locateRecords({ data: {} }, 'data.items'), connectorError('MAPPING'));
  assert.throws(() => locateRecords({ data: 'x' }, 'data'), connectorError('MAPPING'));
  assert.throws(() => locateRecords({ data: [] }), connectorError('MAPPING'));
  assert.deepEqual(locateRecords({ data: { items: null } }, 'data.items'), []);
  assert.deepEqual(locateRecords([{ a: 1 }, { a: 2 }]).map(item => item.line), [1, 2]);
});

test('template variables use Vietnam dates and are escaped for each context', () => {
  const context = { now: new Date('2026-12-31T18:30:00Z'), lastSuccessAt: new Date('2026-12-15T02:00:00Z') };
  assert.equal(fillTemplate('{{nam}}-{{thang}}|{{hom_nay}}|{{dau_thang:vn}}|{{dau_nam:so}}|{{lan_truoc}}', context), '2027-01|2027-01-01|01/01/2027|20270101|2026-12-15');
  assert.equal(fillTemplate('?tu={{dau_thang:vn}}', { now: new Date('2026-12-18T03:00:00Z') }, encodeURIComponent), '?tu=01%2F12%2F2026');
  assert.equal(fillTemplate('{{lan_truoc}}', { now: new Date('2026-12-18T03:00:00Z') }), '2026-01-01', 'first run starts at the beginning of the year');
  assert.throws(() => fillTemplate('{{mat_khau}}', context), connectorError('CONFIG'));
  assert.equal(xmlEscape('<a & "b">'), '&lt;a &amp; &quot;b&quot;&gt;');
  assert.equal(jsonEscape('a"b\\c'), 'a\\"b\\\\c');
});

test('host policy: allow-listed hosts may be private or http; other hosts must be public HTTPS', () => {
  assert.equal(hostAllowed(POLICY, 'LGSP.tphcm.gov.vn'), true);
  assert.equal(hostAllowed(POLICY, 'api.lgsp.local'), true);
  assert.equal(hostAllowed(POLICY, 'lgsp.local'), false, 'wildcard covers sub-domains only');
  assert.equal(hostAllowed(POLICY, 'evil-lgsp.tphcm.gov.vn'), false);
  assert.equal(checkSourceUrl('http://api.lgsp.local:8280/ApiDaiDien', POLICY).port, '8280');
  assert.throws(() => checkSourceUrl('http://dichvucong.gov.vn/api', POLICY), connectorError('HOST_NOT_ALLOWED'));
  assert.throws(() => checkSourceUrl('https://dichvucong.gov.vn:8443/api', POLICY), connectorError('HOST_NOT_ALLOWED'));
  for (const url of ['https://127.0.0.1/x', 'https://10.1.2.3/x', 'https://[::1]/x', 'https://localhost/x', 'https://intranet/x', 'https://169.254.169.254/latest']) {
    assert.throws(() => checkSourceUrl(url, POLICY), connectorError('HOST_NOT_ALLOWED'), url);
  }
  assert.throws(() => checkSourceUrl('https://user:pass@dichvucong.gov.vn/api', POLICY), connectorError('CONFIG'));
  assert.throws(() => checkSourceUrl('file:///etc/passwd', POLICY), connectorError('CONFIG'));
  assert.throws(() => checkSourceUrl('https://dichvucong.gov.vn/api#x', POLICY), connectorError('CONFIG'));
  assert.equal(checkSourceUrl('https://dichvucong.gov.vn/api/v1?x=1', POLICY).hostname, 'dichvucong.gov.vn');
  assert.equal(sourceLabel(new URL('https://dichvucong.gov.vn/api/v1?apikey=bi-mat')), 'https://dichvucong.gov.vn/api/v1');
});

test('public host names that resolve to private addresses are refused before connecting', async () => {
  const transport = createTransport(hostPolicy({}), async () => [{ address: '10.0.0.5', family: 4 }]);
  await assert.rejects(
    transport({ url: new URL('https://du-lieu.example.vn/api'), method: 'GET', headers: {}, timeoutMs: 1000 }),
    connectorError('HOST_NOT_ALLOWED'),
  );
  const mixed = createTransport(hostPolicy({}), async () => [{ address: '203.113.1.1', family: 4 }, { address: '192.168.1.10', family: 4 }]);
  await assert.rejects(mixed({ url: new URL('https://du-lieu.example.vn/api'), method: 'GET', headers: {}, timeoutMs: 1000 }), connectorError('HOST_NOT_ALLOWED'));
});

test('HTTP status codes map to run error codes', () => {
  const response = (status: number, headers = {}) => ({ status, headers, body: Buffer.alloc(0) });
  assert.doesNotThrow(() => assertSuccess(response(204)));
  const cases: [number, string][] = [[302, 'REDIRECT'], [400, 'REQUEST_REJECTED'], [401, 'UNAUTHORIZED'], [403, 'FORBIDDEN'], [404, 'NOT_FOUND'], [429, 'RATE_LIMITED'], [500, 'SOURCE_ERROR'], [503, 'SOURCE_ERROR']];
  for (const [status, code] of cases) assert.throws(() => assertSuccess(response(status)), connectorError(code), String(status));
  assert.throws(() => assertSuccess(response(429, { 'retry-after': '300' })), (error: unknown) => error instanceof ConnectorError && error.retryAfterSeconds === 300);
});

test('connector configuration: LGSP defaults and secrets kept out of the stored configuration', () => {
  const result = validateConnectorConfig({
    kind: 'LGSP',
    endpoint: 'https://lgsp.tphcm.gov.vn/ApiDaiDien/HoSoMotCua?tuNgay={{dau_thang:vn}}',
    auth: { tokenUrl: 'https://lgsp.tphcm.gov.vn/oauth2/token' },
    credentialKey: 'lgsp_hcm',
    mapping: { recordsPath: 'data.items', fields: [{ column: 'ma_ho_so', source: 'MaHoSo' }, { column: 'ngay_tiep_nhan', source: 'NgayTiepNhan' }] },
  }, COLUMNS, POLICY);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.config.credentialKey, 'LGSP_HCM');
  assert.deepEqual(result.config.auth, {
    type: 'lgsp', tokenUrl: 'https://lgsp.tphcm.gov.vn/oauth2/token', grant: 'client_credentials', clientAuth: 'basic',
    usernameField: 'username', passwordField: 'password', tokenPath: 'access_token', expiresPath: 'expires_in', header: 'Authorization', prefix: 'Bearer ',
  });
  assert.deepEqual(result.config.request, { method: 'GET', headers: {}, timeoutSeconds: 30 });
  assert.equal(result.config.mapping.mode, 'replace');
});

test('connector configuration rejects secrets, unsafe paths and incomplete mappings', () => {
  const errorsOf = (input: Record<string, unknown>) => {
    const result = validateConnectorConfig({ mapping: { fields: [] }, ...input }, COLUMNS, POLICY);
    return result.ok ? [] : result.errors;
  };
  const api = { kind: 'API', endpoint: 'https://dichvucong.gov.vn/api/hoso' };
  assert.match(errorsOf({ ...api, request: { headers: { Authorization: 'Bearer abc' } } }).join(' '), /dùng mã tài khoản kết nối/);
  assert.match(errorsOf({ ...api, request: { headers: { 'X-API-Key': 'abc' } } }).join(' '), /dùng mã tài khoản kết nối/);
  assert.match(errorsOf({ ...api, request: { headers: { Host: 'x' } } }).join(' '), /hệ thống tự đặt/);
  assert.match(errorsOf({ ...api, auth: { type: 'bearer' } }).join(' '), /Mã tài khoản kết nối/);
  assert.match(errorsOf({ ...api, credentialKey: 'X_KEY' }).join(' '), /không khai báo mã tài khoản/);
  assert.match(errorsOf({ ...api, request: { body: '{"a":1}' } }).join(' '), /phương thức POST/);
  assert.match(errorsOf({ ...api, request: { method: 'POST', body: '{"a":' } }).join(' '), /JSON hợp lệ/);
  assert.match(errorsOf({ ...api, request: { method: 'POST', bodyType: 'xml', body: '<a>{{thang}}</b>' } }).join(' '), /XML hợp lệ/);
  assert.match(errorsOf({ ...api, endpoint: 'https://dichvucong.gov.vn/api?k={{mat_khau}}' }).join(' '), /biến không hỗ trợ/);
  assert.match(errorsOf({ ...api, endpoint: 'http://10.0.0.8/api' }).join(' '), /CONNECTOR_ALLOWED_HOSTS/);
  assert.match(errorsOf({ ...api, request: { pagination: { param: 'page', sizeParam: 'size' } } }).join(' '), /cỡ trang/);
  assert.match(errorsOf({ kind: 'FILE', endpoint: '../bi-mat.json' }).join(' '), /tương đối/);
  assert.match(errorsOf({ kind: 'FILE', endpoint: 'C:/du-lieu/a.json' }).join(' '), /tương đối/);
  assert.match(errorsOf({ kind: 'FILE', endpoint: 'du-lieu/a.csv' }).join(' '), /\.json, \.xml hoặc \.xlsx/);
  assert.match(errorsOf({ kind: 'FILE', endpoint: 'a.json', auth: { type: 'bearer' }, credentialKey: 'X_KEY' }).join(' '), /không dùng xác thực/);
  assert.match(errorsOf({ kind: 'LGSP', endpoint: 'https://lgsp.tphcm.gov.vn/api', credentialKey: 'LGSP_HCM' }).join(' '), /địa chỉ cấp token/);
  assert.match(errorsOf({ ...api, mapping: { mode: 'upsert', fields: [] } }).join(' '), /cần chọn cột khoá/);
  assert.match(errorsOf({ ...api, mapping: { fields: [{ column: 'ma_ho_so', source: 'Ma' }] } }).join(' '), /Chưa ánh xạ cột bắt buộc: Ngày tiếp nhận/);
  assert.match(errorsOf({ ...api, mapping: { fields: [{ column: 'khong_co', source: 'x' }] } }).join(' '), /không có trong bảng/);
  assert.match(errorsOf({ ...api, mapping: { fields: [{ column: 'ma_ho_so', source: 'a', value: 'b' }] } }).join(' '), /đúng một trong hai/);
  assert.match(errorsOf({ ...api, mapping: { recordsPath: 'data.__proto__', fields: [] } }).join(' '), /không được phép/);
  assert.match(errorsOf({ kind: 'FILE', endpoint: 'a.xlsx', format: 'xlsx', mapping: { recordsPath: 'x', fields: [] } }).join(' '), /không dùng đường dẫn/);
  assert.deepEqual(errorsOf({ kind: ConnectorKind.FILE, endpoint: 'mot-cua/ho-so-{{nam}}-{{thang}}.xlsx' }), []);
});
