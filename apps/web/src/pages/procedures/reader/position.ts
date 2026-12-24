// Keep the position independent of the dossier, search query, and URL history.
export function headingKey(label: string, seen: Map<string, number>): string {
  const match = /^(Điều|Chương)\s+(\d+[a-z]?|[ivxlcdm]+)(?=[.:\s]|$)/iu.exec(label);
  if (!match) return '';
  const key = (match[1].toLowerCase() === 'điều' ? 'dieu-' : 'chuong-') + match[2].toLowerCase();
  const index = (seen.get(key) ?? 0) + 1;
  seen.set(key, index);
  return index > 1 ? key + '-' + index : key;
}

export function clearLocation(params: URLSearchParams) {
  params.delete('tep');
  params.delete('trang-pdf');
  params.delete('muc');
}

export function shareParams(id: string, file: number, at: number | string, hasFiles: boolean) {
  const params = new URLSearchParams({ luat: '1', 'van-ban': id });
  if (hasFiles) params.set('tep', file < 0 ? 'chu' : String(file + 1));
  if (file >= 0 && Number.isSafeInteger(at) && Number(at) > 1) params.set('trang-pdf', String(at));
  if (file < 0 && typeof at === 'string' && /^(dieu-\d+[a-z]?|chuong-[ivxlcdm0-9]+)(-\d+)?$/.test(at)) params.set('muc', at);
  return params;
}
