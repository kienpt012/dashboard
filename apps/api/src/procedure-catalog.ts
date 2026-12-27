import { readFileSync, statSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { ProcedureCatalog } from './procedures-source';

let last: { path: string; modified: number; catalog: ProcedureCatalog } | undefined;

/** Danh mục giải nén gần 70 MB nên cả tiến trình dùng chung một bản, chỉ đọc; tệp đổi thì đọc lại. */
export function readCatalog(path: string) {
  const modified = statSync(path).mtimeMs;
  if (last?.path !== path || last.modified !== modified) {
    last = { path, modified, catalog: JSON.parse(gunzipSync(readFileSync(path)).toString('utf8')) };
  }
  return last.catalog;
}
