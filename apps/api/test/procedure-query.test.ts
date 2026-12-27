import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { ProcedureSearch, type SearchInput } from '../src/procedure-search';
import type { ProcedureCatalog } from '../src/procedures-source';

const catalog: ProcedureCatalog = JSON.parse(gunzipSync(
  readFileSync(join(__dirname, '../data/procedures/catalog.json.gz')),
).toString('utf8'));
const index = new ProcedureSearch(catalog.items);
function search(q: string, filters: Partial<SearchInput> = {}) {
  return index.search({ q, page: 1, category: '', issuer: '', audience: '', status: '', scope: '', area: '', ...filters });
}
function check(cases: [string, string][]) {
  for (const [q, code] of cases) {
    const result = search(q);
    assert.equal(result.items[0]?.code, code, q);
    assert(!('detail' in result.items[0]));
  }
}

test('ưu tiên đúng việc khi chuyển chỗ ở và xin xác nhận cư trú', () => {
  check([
    ['Tôi mới chuyển đến thuê trọ, đăng ký tạm trú thế nào?', '1.116789'],
    ['chuyen nha xong toi can gia han tam tru', '1.116789'],
    ['mới chuyển đến ở ký túc xá', '1.116789'],
    ['Tôi thuê phòng trọ cần giấy xác nhận thông tin về cư trú', '1.010041'],
    ['Tôi đang thuê trọ, muốn nhập hộ khẩu về nhà vợ', '1.116788'],
    ['Chủ nhà trọ cần thông báo khách ở qua đêm', '2.001159'],
    ['thẻ tạm trú cho người nước ngoài', '1.003460'],
    ['Gia hạn tạm trú cho người nước ngoài', '1.001146'],
    ['Chưa đủ điều kiện đăng ký thường trú', '1.010040'],
  ]);
});

test('phân biệt báo mất, khôi phục và cấp hộ chiếu', () => {
  check([
    ['Cấp hộ chiếu ở cấp trung ương', '1.001471'],
    ['Tôi vừa chuyển nhà, hộ chiếu bị mất phải làm sao', '1.010386'],
    ['Hộ chiếu báo mất rồi tìm lại được', '1.010384'],
    ['Hộ chiếu hết hạn cấp lại mất bao lâu?', '1.001456'],
    ['hộ chiếu bị mất ở cấp tỉnh', '1.001445'],
  ]);
});

test('nhận biết hộ tịch, liên thông, định danh và giấy phép lái xe', () => {
  check([
    ['Muốn xin trích lục giấy đăng ký kết hôn', '2.000635'],
    ['Kết hôn với người nước ngoài', '2.000806'],
    ['Bố là người nước ngoài, muốn khai sinh cho con', '2.000528'],
    ['Bé mới sinh cần làm khai sinh và bảo hiểm y tế', '3.000722'],
    ['Liên thông khai tử và xóa đăng ký thường trú', '2.002913'],
    ['Giấy khai sinh của tôi bị sai ngày sinh', '1.004859'],
    ['Tài khoản VNeID của tôi bị khóa', '3.000284'],
    ['xin cấp định danh điện tử mức 1', '1.011410'],
    ['Cấp bằng lái xe quốc tế', '3.000353'],
    ['thi bằng lái xe lần đầu', '3.000346'],
    ['Đổi bằng lái xe nước ngoài', '3.000351'],
    ['mất bằng lái xe máy cần làm lại', '1.115978'],
    ['thu hồi biển số xe máy', '1.115971'],
  ]);
});

test('phân biệt quyền sử dụng đất, xây dựng và vòng đời hộ kinh doanh', () => {
  check([
    ['Tôi thừa kế sổ đỏ từ bố mẹ', '1.013831'],
    ['sổ hồng bị rách muốn đổi', '1.012783'],
    ['Sổ đỏ ghi sai tên', '1.012790'],
    ['đăng ký đất đai lần đầu cho công ty', '1.012753'],
    ['Gia hạn giấy phép xây dựng nhà ở', '1.013227'],
    ['Hộ kinh doanh của tôi muốn đổi địa chỉ', '2.000720'],
    ['Tôi muốn đóng hộ kinh doanh', '1.001266'],
    ['Hộ kinh doanh tạm nghỉ một thời gian', '1.001570'],
    ['Khai thuế cho hộ kinh doanh', '1.011022'],
    ['xin cấp lại giấy chứng nhận đăng ký hộ kinh doanh', '2.000575'],
    ['Hộ kinh doanh chuyển đổi thành doanh nghiệp', '2.001999'],
  ]);
});

test('xử lý lỗi gõ và cách viết tắt', () => {
  check([
    ['muon dk tam truu', '1.116789'],
    ['lam pasport', '1.001456'],
    ['trich luc khai sihn', '2.000635'],
    ['đăng kí HKD', '1.001612'],
  ]);
});

test('khớp mã và cả mã ngoại lệ của nguồn', () => {
  check([
    ['mã TTHC 1.116789 hộ chiếu', '1.116789'],
    ['2.009182739', '2.009182739'],
    ['1.014955-Xoa', '1.014955-Xoa'],
    ['1.0133611', '1.0133611'],
    ['1001193', '1.001193'],
  ]);
});

test('không bỏ qua bộ lọc hoặc diễn giải mã chính xác thành gợi ý khác', () => {
  const q = 'mã TTHC 1.116789 hộ chiếu';
  assert.equal(search(q).total, 1);
  assert.equal(search(q).intent, '');
  assert.equal(search(q, { category: 'Hộ tịch' }).total, 0);
  assert.equal(search('9.999999').total, 0);
  assert.equal(search('1.116788', { audience: 'local' }).items[0]?.code, '1.116788');
  assert.equal(search('tạm trú', { issuer: 'Bộ Tư pháp' }).items.some(row => row.issuer !== 'Bộ Tư pháp'), false);
  assert.notEqual(search('nhập khẩu máy móc').items[0]?.code, '1.116788');
  check([
    ['Đăng ký kết hôn tại nơi tạm trú', '1.000894'],
    ['Lý lịch tư pháp khi đang tạm trú', '3.000333'],
    ['đăng ký thường trú vào nhà thuê', '1.116788'],
    ['Tôi thuê trọ bị mất CCCD', '1.116410'],
    ['cấp thẻ căn cước cho con lần đầu tại cấp tỉnh', '1.116407'],
    ['đăng ký khai sinhh cho bé', '1.001193'],
    ['thuê phòng cần xin CT07', '1.010041'],
    ['đăng ký xe tại nơi tạm trú', '1.115970'],
    ['Tôi đang ở trọ có đăng ký hộ kinh doanh được không', '1.001612'],
    ['Giấy độc thân tại nơi tạm trú', '1.004873'],
    ['Định danh điện tử mức 2 tại nơi tạm trú', '3.000228'],
    ['Tôi không bị mất hộ chiếu mà cần làm lại vì hết hạn', '1.001456'],
    ['Cấp lại giấy khai sinh mất mấy ngày', '2.000635'],
    ['Tôi muốn tách khẩu', '1.116788'],
    ['Tôi vừa chuyển nhà cần cấp lại căn cước', '1.116410'],
  ]);
});

test('mã lỗi không xuất hiện khi tra theo tên, vẫn đối chiếu được bằng mã và tự trở lại nếu có danh sách thật', () => {
  for (const code of ['1.116139', '1.116216', '1.117185']) {
    const item = catalog.items.find(i => i.code === code)!;
    assert.equal(search(code).items[0]?.id, item.id);
    assert(!search(item.name).items.some(i => i.id === item.id));
    const updated = structuredClone(item);
    updated.detail!.dossiers = [{ name: 'Đã cập nhật', documents: [{ name: 'Văn bản mới', original: 1, copy: null }] }];
    const fresh = new ProcedureSearch([updated]);
    assert.equal(fresh.search({ q: item.name, page: 1, category: '', issuer: '', audience: '',
      status: '', scope: '', area: '' }).items[0]?.code, code);
  }
  assert.equal(search('Xét tặng giải thưởng khoa học, công nghệ và đổi mới sáng tạo tỉnh Sơn La').items[0]?.code, '1.117105');
});
