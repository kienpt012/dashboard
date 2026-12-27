import { Select } from 'antd';
import { fold, type Query } from './query';
import type { Catalogue } from './types';

const opts = (labels: string[]) => labels.map(value => ({ value, label: value }));
const filter = { filterOption: (value: string, option?: { label: string }) => fold(option?.label ?? '').includes(fold(value)) };

export default function Filters({ mode, query, info, change }: {
  mode: boolean; query: Query; info?: Catalogue; change: (fields: Partial<Query>) => void;
}) {
  return !mode ? <>
    <label>Đối tượng và cấp thực hiện
      <Select aria-label="Đối tượng và cấp thực hiện" value={query.audience}
        options={[
          { value: '', label: 'Thủ tục công khai, trừ nội bộ' },
          { value: 'citizen', label: 'Công dân Việt Nam' },
          { value: 'local', label: 'Cơ quan cấp xã, phường' },
          { value: 'all', label: 'Tất cả, kể cả nội bộ' },
        ]} onChange={audience => change({ audience })}/>
    </label>
    <label>Lĩnh vực
      <Select aria-label="Lĩnh vực" showSearch={filter} allowClear placeholder="Tất cả lĩnh vực"
        value={query.category || undefined} options={opts(info?.categories ?? [])}
        onChange={value => change({ category: value || '' })} />
    </label>
    <label>Cơ quan công bố
      <Select aria-label="Cơ quan công bố" showSearch={filter} allowClear placeholder="Tất cả cơ quan"
        value={query.issuer || undefined} options={opts(info?.issuers ?? [])} onChange={value => change({ issuer: value || '' })}/>
    </label>
  </> : <>
    <label>Tìm trong
      <Select aria-label="Tìm trong" value={query.area}
        options={[{ value: '', label: 'Tên, số hiệu và cơ quan' }, { value: 'body', label: 'Nội dung văn bản', disabled: !info?.laws?.readable }]}
        onChange={area => change({ area })} />
    </label>
    <label>Phạm vi áp dụng
      <Select aria-label="Phạm vi áp dụng" allowClear placeholder="Tất cả phạm vi" value={query.scope || undefined}
        options={opts(['Trung ương', 'Địa phương'])} onChange={value => change({ scope: value || '' })}/>
    </label>
    <label>Hiệu lực tại ngày lấy dữ liệu
      <Select aria-label="Hiệu lực" allowClear placeholder="Tất cả trạng thái" value={query.status || undefined}
        options={opts(info?.laws?.statuses ?? [])} onChange={value => change({ status: value || '' })}/>
    </label>
  </>;
}
