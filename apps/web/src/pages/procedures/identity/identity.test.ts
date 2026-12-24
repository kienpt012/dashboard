import assert from 'node:assert/strict';
import test from 'node:test';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import { cardPayload, forForm, parseCard, readLocalCard } from './card';
import { comparisonCode, deviceKeys, fragment, openCard, parseInvitation, sealCard } from './pairing';

const sample = '000000000001||Đỗ Thị Mẫu|29022000|Nữ|Số 1, phường Thử Nghiệm|01022024';
const person = {
  idNumber: '000000000001', oldIdNumber: '', fullName: 'Đỗ Thị Mẫu', gender: 'Nữ',
  dateOfBirth: '2000-02-29', address: 'Số 1, phường Thử Nghiệm', issueDate: '2024-02-01',
};

test('đọc chuỗi QR giữ số 0 đầu, Unicode và đúng ngày, loại bỏ trường phụ', () => {
  assert.deepEqual(parseCard(sample.normalize('NFD') + '\r\n'), person);
  assert.deepEqual(parseCard(sample + '||Tên cha|Tên mẹ'), person);
  assert.deepEqual(parseCard(sample.replace('||', '|000000001|')), { ...person, oldIdNumber: '000000001' });
  assert.equal(cardPayload(person), sample);
});

test('không dùng QR lạ, dữ liệu sai định dạng, ngày không hợp lệ, ký tự điều khiển', () => {
  for (const text of ['', 'https://example.org/', sample.slice(1), sample.replace('||', '|123|'), sample.replace('Nữ', '?'),
    sample.replace('2000', '2001'), sample.replace('2024', '1999'), sample.replace('2024', '2999'),
    sample.replace('Mẫu', '\u202E'), sample.replace('Số', '<img>'), 'x'.repeat(2049)]) assert.equal(parseCard(text), null);
});

test('không lệch ô cư trú nếu đầu đọc bỏ ô số cũ trống hoặc đặt số cũ cuối chuỗi', () => {
  const compact = sample.replace('||', '|');
  assert.deepEqual(readLocalCard(compact), person);
  assert.deepEqual(readLocalCard(compact + '|000000001'), { ...person, oldIdNumber: '000000001' });
  assert.deepEqual(readLocalCard(compact + '|000000001|Mục phụ'), {
    ...person, oldIdNumber: '000000001', additional: ['Mục phụ'],
  });
  assert.equal(readLocalCard(compact.replace('|Nữ|', '|')), null);
  assert.equal(readLocalCard(compact.replace('01022024', '31022024')), null);
  assert.equal(readLocalCard(sample.replace(person.address, ''))?.address, '');
  assert.equal(readLocalCard(sample.replace('||', '|000000000003|'))?.oldIdNumber, '000000000003');
});

test('đọc ảnh mã QR tiếng Việt bằng bộ giải mã của camera', () => {
  const { size, data } = QRCode.create(sample).modules;
  const sizePx = (size + 8) * 5;
  const pixels = new Uint8ClampedArray(sizePx * sizePx * 4).fill(255);
  for (let y = 0; y < size * 5; y++) for (let x = 0; x < size * 5; x++) {
    if (!data[Math.floor(y / 5) * size + Math.floor(x / 5)]) continue;
    const start = ((y + 20) * sizePx + x + 20) * 4;
    pixels.fill(0, start, start + 3);
  }
  assert.deepEqual(parseCard(jsQR(pixels, sizePx, sizePx)!.data), person);
});

test('mã QR ghép không có khoá riêng, chỉ đúng thiết bị và phiên mới mở được dữ liệu nguyên vẹn', async () => {
  const desktop = await deviceKeys();
  assert.equal(desktop.privateKey.extractable, false);
  const invitation = { id: 'A'.repeat(22), token: 'B'.repeat(42) + 'A', key: desktop.key, scope: 'all' } as const;
  const qr = fragment(invitation);
  assert.deepEqual(parseInvitation(qr), invitation);
  assert.equal(parseInvitation(qr + 'x'), null);
  assert.match(await comparisonCode(invitation), /^\d{6}$/);
  const card = await sealCard(invitation, person);
  assert.ok(!JSON.stringify(card).includes(person.fullName));
  assert.deepEqual(await openCard(invitation, desktop.privateKey, card), person);
  await assert.rejects(openCard(invitation, (await deviceKeys()).privateKey, card));
  await assert.rejects(openCard({ ...invitation, id: 'B'.repeat(21) + 'A' }, desktop.privateKey, card));
  await assert.rejects(openCard({ ...invitation, scope: 'civil' }, desktop.privateKey, card));
  const data = (card.data[0] === 'A' ? 'B' : 'A') + card.data.slice(1);
  await assert.rejects(openCard(invitation, desktop.privateKey, { ...card, data }));
});

test('đối chiếu đầy đủ nơi cư trú trước và sau khi gửi từ điện thoại, giữ phần mở rộng tại máy đọc', async () => {
  const local = readLocalCard(sample.replace('||', '|000000001|') + '||Trường mở rộng')!;
  assert.deepEqual(local.additional, ['Trường mở rộng']);
  assert.equal(local.address, person.address);
  const desktop = await deviceKeys();
  const invite = { id: 'A'.repeat(22), token: 'B'.repeat(42) + 'A', key: desktop.key, scope: 'resident' } as const;
  const encrypted = await sealCard(invite, local, true);
  const result = await openCard(invite, desktop.privateKey, encrypted);
  assert.deepEqual(result, { ...person, oldIdNumber: '000000001' });
  assert.equal(result.additional, undefined);
  assert.equal(parseCard(sample.replace('01022024', '01/02/2024'))?.issueDate, '2024-02-01');
});

test('chỉ chuyển trường cần cho từng vai trò, không gửi CMND cũ hoặc thông tin bổ sung', async () => {
  const desktop = await deviceKeys();
  const original = { ...person, oldIdNumber: '000000001' };
  const fields = {
    owner: ['idNumber', 'fullName'],
    resident: ['idNumber', 'fullName', 'gender', 'dateOfBirth'],
    passport: ['idNumber', 'fullName', 'gender', 'dateOfBirth', 'address'],
    civil: ['idNumber', 'fullName', 'dateOfBirth', 'issueDate'],
    civilGender: ['idNumber', 'fullName', 'gender', 'dateOfBirth', 'issueDate'],
    birth: ['idNumber', 'fullName', 'dateOfBirth'],
    address: ['idNumber', 'fullName', 'address'],
    issued: ['idNumber', 'fullName', 'issueDate', 'address'],
    parent: ['idNumber', 'fullName', 'dateOfBirth', 'issueDate', 'address'],
    all: ['idNumber', 'fullName', 'gender', 'dateOfBirth', 'issueDate', 'address'],
  };
  for (const scope of Object.keys(fields) as (keyof typeof fields)[]) {
    const invite = { id: 'A'.repeat(22), token: 'B'.repeat(42) + 'A', key: desktop.key, scope };
    const selected = forForm(original, scope);
    assert.deepEqual(Object.entries(selected).filter(([, v]) => v).map(([k]) => k).sort(), fields[scope].sort());
    const card = await sealCard(invite, original);
    assert.deepEqual(await openCard(invite, desktop.privateKey, card), selected);
  }
});
