import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { WardContent } from './procedure-ward';
import type { Procedure } from './procedures-source';

export type LawRecord = { id: string; code: string; title: string; kind: string; status: string; effective: string; expires: string; text: string };
export type StoredProcedure = {
  item: Procedure;
  /** Dấu của bản công bố đang dùng. */
  hash: string;
  base: WardContent;
  /** Khác mã của thủ tục khi Thành phố đã công bố bản thay thế. */
  current: string;
};
type Source = { find: (code: string) => StoredProcedure | undefined; law: (id: string) => Promise<LawRecord | null>; refresh: () => Promise<void> };

/** Danh mục thủ tục và kho luật do phần tra cứu công khai nạp, dùng chung cho màn hình nội bộ để không nạp hai lần. */
@Injectable()
export class ProcedureStore {
  private source?: Source;

  attach(source: Source) { this.source = source; }

  private get open() {
    if (!this.source) throw new ServiceUnavailableException('Kho thủ tục chưa sẵn sàng. Vui lòng thử lại sau.');
    return this.source;
  }

  find(code: string) { return this.open.find(code); }
  law(id: string) { return this.open.law(id); }
  /** Nạp lại lớp của phường ngay sau khi công bố; tiến trình khác tự nạp theo bộ đếm. */
  refresh() { return this.open.refresh(); }
}
