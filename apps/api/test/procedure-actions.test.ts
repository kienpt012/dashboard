import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { ProcedureSearch, type SearchInput } from '../src/procedure-search';
import type { ProcedureCatalog } from '../src/procedures-source';

const catalogue: ProcedureCatalog = JSON.parse(gunzipSync(
  readFileSync(join(__dirname, '../data/procedures/catalog.json.gz')),
).toString('utf8'));
const search = new ProcedureSearch(catalogue.items);
function lookup(q: string, filter: Partial<SearchInput> = {}) {
  return search.search({ q, page: 1, category: '', issuer: '', audience: '', status: '', scope: '', area: '', ...filter });
}
function verify(cases: [string, string, RegExp?][]) {
  for (const [q, code, action] of cases) {
    const result = lookup(q);
    assert.equal(result.items[0]?.code, code, q);
    if (action) assert.match(result.intent, action, q);
  }
}

test('phân biệt hành động nằm trong cùng một thủ tục cư trú', () => {
  verify([
    ['Con tôi mới kết hôn, muốn tách hộ khẩu', '1.116788', /tách hộ/],
    ['muon tach so ho khau sau ly hon', '1.116788', /tách hộ/],
    ['Tôi muốn đổi chủ hộ', '1.116788', /điều chỉnh/],
    ['Tôi muốn sửa thông tin cư trú', '1.116788', /điều chỉnh/],
    ['xóa khẩu do chuyển nhà', '1.116788', /xóa đăng ký thường trú/],
    ['Tôi đang thuê nhà muốn đăng ký thường trú', '1.116788'],
    ['Gia hạn KT 3 khi chuyển nhà', '1.116789', /gia hạn/],
    ['Đăng ký tạm trú của tôi sắp hết hạn', '1.116789', /gia hạn/],
    ['Chủ trọ muốn hủy đăng ký tạm trú', '1.116789', /xóa đăng ký tạm trú/],
    ['Đã có thường trú, muốn xoá tạm trú chỗ cũ', '1.116789', /xóa đăng ký tạm trú/],
    ['Tôi chuyển nhà cần gia hạn tạm trú theo danh sách', '1.116789', /gia hạn/],
    ['Xin xác nhận thường trú tại nơi đang thuê trọ', '1.010041'],
    ['Liên thông khai tử và xóa thường trú', '2.002913'],
  ]);
  assert(!lookup('tách hộ').items.some(item => item.name.includes('hợp tác xã')));
});

test('cơ quan thực hiện khi hỏi về tạm trú, thường trú của người nước ngoài', () => {
  verify([
    ['Gia hạn tạm trú cho người nước ngoài cấp trung ương', '1.003326'],
    ['Gia hạn tạm trú cho người nước ngoài ở tỉnh', '1.001146'],
    ['Xin thẻ tạm trú tại Cục Quản lý xuất nhập cảnh', '1.003358'],
    ['Cấp lại thẻ thường trú cho người nước ngoài tại cục', '1.116248'],
    ['Cấp lại thẻ thường trú người nước ngoài cấp tỉnh', '2.000460'],
    ['Đổi thẻ thường trú người nước ngoài ở Cục', '1.116247'],
    ['Đăng ký tạm trú cho khách nước ngoài', '1.000253'],
  ]);
});

test('tìm theo việc cần làm về BHYT, BHXH, kể cả khi có bối cảnh cư trú', () => {
  verify([
    ['Thẻ bảo hiểm y tế của mẹ bị mất', '1.002759', /cấp lại/],
    ['đang ở trọ cần làm lại thẻ BH YT', '1.002759', /cấp lại/],
    ['Thẻ bảo hiểm y tế bị hỏng', '1.002759', /điều chỉnh/],
    ['đổi nơi đăng ký KCB BHYT', '1.002759', /khám chữa bệnh/],
    ['Muốn thay đổi nơi khám ban đầu trên thẻ bảo hiểm y tế', '1.002759'],
    ['Thẻ BHYT cho trẻ sơ sinh bị mất', '1.002759'],
    ['Mới sinh con cần làm thẻ BHYT', '3.000722'],
    ['Tôi vừa sinh con muốn hưởng chế độ thai sản', '2.000693'],
    ['Dưỡng sức sau sinh', '1.001667'],
    ['Mua BHYT cho cả nhà', '1.001939'],
    ['gia hạn bảo hiểm y tế hộ gia đình', '1.001939'],
    ['Cấp thẻ bảo hiểm y tế', '1.014137'],
    ['Sổ bảo hiểm xã hội bị mất cần xin cấp lại', '1.002759'],
    ['Tôi có 2 sổ BHXH muốn gộp sổ', '1.002759', /gộp sổ/],
    ['Sổ BHXH sai tên cần sửa', '1.002759'],
    ['Đăng ký BHXH tự nguyện', '1.002179'],
    ['Đóng một lần BHXH tự nguyện', '1.002179'],
    ['Đang ở trọ muốn rút BH XH một lần', '1.001613'],
    ['Hộ kinh doanh đóng bhxh bắt buộc', '1.002051'],
    ['báo tăng bảo hiểm cho nhân viên mới', '1.002051'],
    ['báo giảm BHXH cho người lao động nghỉ việc', '1.002051'],
  ]);
});

test('chỉ ưu tiên hồ sơ BHYT chuyên biệt khi người hỏi nêu rõ đối tượng', () => {
  verify([
    ['Công an phường có làm lại BHYT không', '1.002759'],
    ['Cấp lại thẻ BHYT cho thân nhân chiến sĩ công an cấp tỉnh', '1.001294'],
    ['Cấp lại thẻ BHYT cho thân nhân chiến sĩ công an trung ương', '1.001327'],
    ['Cấp đổi thẻ BHYT trong Công an nhân dân cấp trung ương', '1.001321'],
  ]);
  assert(!lookup('mất thẻ BHYT', { issuer: 'Bộ Tài chính' }).items.some(row => row.issuer !== 'Bộ Tài chính'));
});

test('đăng ký, cấp lại, sang tên và thu hồi giấy tờ xe', () => {
  verify([
    ['Xe máy sang tên đổi chủ cần giấy tờ gì', '1.115970', /sang tên/],
    ['mua oto cu', '1.115970', /sang tên/],
    ['chuyển tên xe máy cho con', '1.115970', /sang tên/],
    ['Đổi cà vẹt xe máy', '1.115970', /đổi/],
    ['thất lạc cavet xe', '1.115970', /cấp lại/],
    ['Bấm biển xe mới ở nơi tạm trú', '1.115970'],
    ['Đăng ký xe tạm thời', '1.115970', /tạm thời/],
    ['Xe tôi bị mất cần thu hồi biển số xe', '1.115971'],
    ['bán xe xong rút hồ sơ gốc', '1.115971'],
  ]);
  assert.notEqual(lookup('đăng kiểm xe đã có đăng ký xe').items[0]?.code, '1.115970');
});

test('phân biệt dừng hồ sơ và thay đổi, tạm nghỉ hoặc đóng hộ kinh doanh', () => {
  verify([
    ['Hủy đơn đăng ký hộ kinh doanh', '1.014035'],
    ['Tôi muốn rút hồ sơ đăng ký HKD', '1.014035'],
    ['Hộ kinh doanh bổ sung ngành nghề', '2.000720'],
    ['Đổi chủ hộ kinh doanh', '2.000720'],
    ['Hộ kinh doanh thay đổi vốn kinh doanh', '2.000720'],
    ['đăng ký cập nhật thông tin hộ KD', '1.014034'],
    ['xin hoạt động lại hộ kinh doanh', '1.001570'],
    ['hộ kinh doanh ngừng hẳn', '1.001266'],
  ]);
});
