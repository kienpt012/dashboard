import { SYSTEM_ACTOR } from '../../../src/access';
import { PrismaService } from '../../../src/prisma.service';
import { noticeReader } from '../../../src/procedure-updates/reader';
import type { NoticeSource } from '../../../src/procedure-updates/sources';
import { ProcedureUpdateWorker } from '../../../src/procedure-updates/worker';

// Một máy chủ đang cập nhật, chạy ở tiến trình riêng. Cách chạy "đọc" và "ghi" dừng giữa chừng để kiểm thử cắt ngang.
const [name, mode] = process.argv.slice(2);
const forever = () => new Promise<never>(() => setInterval(() => undefined, 1000));
const items = [1, 2].map(number => ({ id: 'tt-' + number, code: `99${number}0/2026/NĐ-CP`, title: 'Sửa đổi, bổ sung Nghị định số 18/2026/NĐ-CP', issued: '20/12/2026', url: 'https://congbao.chinhphu.vn/' + number }));
const source: NoticeSource = {
  source: name as NoticeSource['source'],
  latest: async () => ({ items }),
  first: () => '1',
  list: async () => ({ items: [], next: null }),
  detail: async (_, { id, mark: _mark, ...item }) => {
    if (mode === 'đọc' && id === 'tt-2') { process.send!('dừng'); await forever(); }
    return { ...item, sourceId: id, files: [], text: 'Người dân nộp hồ sơ tại phường. '.repeat(30) };
  },
  covers: () => true,
};

async function main() {
  const db = new PrismaService();
  const worker = new ProcedureUpdateWorker(db);
  const reader = noticeReader(db, source);
  worker.readers.set(source.source, async (run, counts) => {
    const apply = await reader(run, counts);
    return async tx => {
      await apply(tx);
      if (mode === 'ghi') { process.send!('dừng'); await forever(); }
    };
  });
  process.send!('sẵn sàng');
  await new Promise(resolve => process.once('message', resolve));
  const run = await worker.start(source.source, { ...SYSTEM_ACTOR, id: 'kiem-thu' }).catch((error: Error) => error);
  await worker.onModuleDestroy();
  await db.$disconnect();
  process.send!(run instanceof Error ? run.message : 'xong', () => process.exit());
}
void main();
