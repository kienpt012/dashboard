// SQLite is synchronous. Keep decompression, full-text ranking and joins off the HTTP event loop.
const { parentPort, workerData } = require('node:worker_threads');
const { join } = require('node:path');
const { createHash } = require('node:crypto');
const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const { gunzipSync, gzipSync } = require('node:zlib');
const { DatabaseSync } = require('node:sqlite');

const { dir, temp, volume, updates } = workerData;
const file = join(temp, 'laws.sqlite');
const meta = JSON.parse(readFileSync(join(dir, 'source.json'), 'utf8'));
writeFileSync(file, gunzipSync(readFileSync(join(dir, 'catalog.sqlite.gz')), { maxOutputLength: 256 * 1024 ** 2 }), { flag: 'wx' });
// Add only the official source metadata to the private copy. Never overwrite a VBPL record by code.
const bytes = readFileSync(join(dir, 'government.json.gz'));
const government = JSON.parse(gunzipSync(bytes, { maxOutputLength: 16000000 }));
const official = new Map();
const normalize = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/đ/g, 'd');
const classes = { 'NĐ': 'Nghị định', 'TT': 'Thông tư', 'TTLT': 'Thông tư liên tịch',
  'QĐ': 'Quyết định', 'NQ': 'Nghị quyết', 'L': 'Lệnh', 'VBHN': 'Văn bản hợp nhất' };
const staging = new DatabaseSync(file);
staging.exec('BEGIN');
const record = staging.prepare('INSERT INTO laws VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)');
const index = staging.prepare('INSERT INTO titles(rowid,title,code) VALUES (?,?,?)');
for (const row of government.items) {
  if (!/^cp-\d+$/.test(row.id) || !row.url.startsWith('https://vanban.chinhphu.vn/')) continue;
  official.set(row.id, row);
  const prefix = row.code.split('/').at(-1).split('-')[0];
  const kind = classes[prefix] ?? (/^Luật /i.test(row.title) ? 'Luật' : /^Bộ luật /i.test(row.title) ? 'Bộ luật' : 'Văn bản');
  const result = record.run(row.id, row.title, row.code, row.issued, kind, '', '', '', '', 'Trung ương',
    'Chưa xác định', row.issued.split('/').reverse().join(''), normalize(row.code).replace(/[^a-z0-9]/g, ''));
  index.run(result.lastInsertRowid, normalize(kind + ' ' + row.title), normalize(row.code));
}
// A refresh invalidates all extracted text until the matching PDFs have been reprocessed.
staging.exec("CREATE VIRTUAL TABLE supplements USING fts5(id UNINDEXED, body, tokenize='unicode61 remove_diacritics 2')");
let extracted = 0;
const supplement = join(dir, 'government-text.json.gz');
if (existsSync(supplement)) {
  const texts = JSON.parse(gunzipSync(readFileSync(supplement), { maxOutputLength: 64 * 1024 ** 2 }));
  if (texts.sourceHash === createHash('sha256').update(bytes).digest('hex')) {
    const insert = staging.prepare('INSERT INTO supplements(id,body) VALUES(?,?)');
    for (const [id, { text }] of Object.entries(texts.items)) {
      if (!official.has(id) || !text) continue;
      official.get(id).text = text;
      insert.run(id, normalize(text));
      extracted++;
    }
  }
}
if (staging.prepare('SELECT version FROM info').get().version !== meta.version) throw Error('Sai phiên bản danh mục văn bản');
staging.exec('CREATE TABLE added(id TEXT PRIMARY KEY, text BLOB)');
staging.exec('COMMIT');
const corpus = existsSync(volume) ? new DatabaseSync(volume, { readOnly: true }) : null;
const full = !!corpus && corpus.prepare('SELECT version FROM info').get().version === meta.version;
const readableBase = full && corpus.prepare('SELECT 1 FROM bodies WHERE id=?');

// Văn bản lấy thêm sau phần gốc. Trùng với văn bản đã có thì gộp vào, mã cũ vẫn mở được.
const extras = new Map();
const aliases = new Map();
const prefixes = { GAZETTE: 'cb-', CITY: 'tp-', GOVERNMENT: 'cp-' };
const states = { 'Đang hiệu lực': 'Còn hiệu lực', 'Chưa hiệu lực': 'Chưa có hiệu lực', 'Hết hiệu lực': 'Hết hiệu lực toàn bộ',
  'Hết hiệu lực một phần': 'Hết hiệu lực một phần' };
const sentence = s => s && s[0].toUpperCase() + s.slice(1).toLowerCase();
const plainKey = s => normalize(s).replace(/[^a-z0-9]/g, '');
const dateKey = s => (s || '').split('/').reverse().join('');
let issuers, inserted = 0, filled = 0, latest = government.fetchedAt;
const same = staging.prepare("SELECT id, title, issued, kind, issuer, effective FROM laws WHERE key=? AND scope=? AND kind <> 'Bản dịch văn bản'");
const fill = staging.prepare("UPDATE laws SET effective=CASE WHEN effective='' THEN ? ELSE effective END, issuer=CASE WHEN issuer='' THEN ? ELSE issuer END, kind=CASE WHEN kind='Văn bản' THEN ? ELSE kind END WHERE id=?");
const indexAdded = staging.prepare('INSERT INTO titles(rowid,title,code,issuer) VALUES (?,?,?,?)');
const body = staging.prepare('INSERT INTO supplements(id,body) VALUES(?,?)');
const store = staging.prepare('INSERT INTO added VALUES(?,?)');

function matches(row, kind, local) {
  return ({ id, title, issued, kind: other, issuer }) => {
    if (local && issuer !== local) return false;
    if (id === row.id) return true;
    if (kind && other !== 'Văn bản' && kind !== 'Văn bản' && other !== kind) return false;
    if (/\/\d{4}\/(?:NĐ-CP|TT-|QĐ-)/i.test(row.code)) return true;
    // Luật và nghị quyết của Quốc hội có thể trùng số trong cùng một ngày.
    const [a, b] = [plainKey(title), plainKey(row.title)];
    return issued === row.issued && (!/\/(?:QH|UBTVQH)\d+$/i.test(row.code) || a.includes(b) || b.includes(a));
  };
}

function add(rows) {
  issuers ??= new Map(staging.prepare("SELECT issuer FROM laws WHERE issuer <> '' GROUP BY issuer ORDER BY COUNT(*)").all().map(x => [x.issuer.toLowerCase(), x.issuer]));
  staging.exec('BEGIN');
  for (const source of rows) {
    const row = { ...source, id: prefixes[source.source] + source.sourceId };
    const kind = sentence(row.kind) || classes[row.code.split('/').at(-1).split('-')[0]] || 'Văn bản';
    const issuer = issuers.get(row.issuer.toLowerCase()) || issuers.get(row.issuer.toLowerCase().replace(/^(?:ủy|uỷ) ban nhân dân/, 'ubnd').replace(/^hội đồng nhân dân/, 'hđnd')) || row.issuer;
    // Cổng văn bản có cả quyết định của tỉnh khác; số hiệu địa phương chỉ trùng khi cùng cơ quan.
    const local = source.source === 'CITY' || /^(?:UBND|HĐND)/i.test(issuer);
    const scope = local ? 'Địa phương' : 'Trung ương';
    let status = states[row.status] || 'Chưa xác định';
    if (status === 'Chưa có hiệu lực' && dateKey(row.effective) <= row.today) status = 'Chưa xác định';
    const found = same.all(plainKey(row.code), scope).filter(matches(row, kind, local && issuer)).sort((a, b) => /^(?:cp|cb|tp)-/.test(a.id) - /^(?:cp|cb|tp)-/.test(b.id))[0];
    const id = found ? found.id : row.id;
    if (found) {
      if (id !== row.id) aliases.set(row.id, id);
      fill.run(row.effective || '', issuer, kind, id);
    } else {
      const result = record.run(id, row.title, row.code, row.issued, kind, row.effective || '', '', '', issuer, scope, status, dateKey(row.issued), plainKey(row.code));
      indexAdded.run(result.lastInsertRowid, normalize(kind + ' ' + row.title), normalize(row.code), normalize(issuer));
      inserted++;
    }
    if (row.fetchedAt > latest) latest = row.fetchedAt;
    const prior = extras.get(id);
    const readable = prior?.readable || !!official.get(id)?.text || !!(readableBase && readableBase.get(id));
    if (row.text && !readable) {
      store.run(id, gzipSync(row.text, { level: 2 }));
      body.run(id, normalize(row.text));
      filled++;
    }
    // Nguồn và ngày lấy đi cùng bản cung cấp phần chữ.
    if (!prior || row.text && !readable) extras.set(id, { url: row.url, fetchedAt: row.fetchedAt, files: [...new Set([...(prior?.files || []), ...row.files])], text: !!row.text && !readable, readable: readable || !!row.text });
    else prior.files = [...new Set([...prior.files, ...row.files])];
  }
  staging.exec('COMMIT');
}

const fields = 'l.id, l.title, l.code, l.kind, l.issued, l.effective, l.expires, l.issuer, l.scope, l.status, l.field';
const preferred = "CASE l.status WHEN 'Còn hiệu lực' THEN 0 WHEN 'Hết hiệu lực một phần' THEN 1 WHEN 'Chưa có hiệu lực' THEN 2 ELSE 3 END";
let db, stats;
function open() {
  staging.close();
  corpus?.close();
  db = new DatabaseSync(file, { readOnly: true });
  if (full) db.prepare('ATTACH DATABASE ? AS corpus').run(volume);
  db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY');
  stats = {
    source: meta.source, snapshot: meta.snapshot, total: meta.records + official.size + inserted,
    readable: (full ? meta.readable : 0) + extracted + filled, corpusAvailable: full,
    official: { url: government.source, fetchedAt: latest, count: official.size + inserted, extracted: extracted + filled },
    statuses: db.prepare('SELECT DISTINCT status FROM laws ORDER BY status').all().map(x => x.status).filter(Boolean),
  };
}

function detail(requested) {
  const id = aliases.get(requested) || requested;
  const item = stored(id);
  const extra = extras.get(id);
  if (!item || !extra || item.text) return item;
  const compressed = extra.text && db.prepare('SELECT text FROM added WHERE id=?').get(id)?.text;
  const text = compressed ? gunzipSync(compressed, { maxOutputLength: 32 * 1024 ** 2 }).toString('utf8') : '';
  const files = [...new Set([...(item.files || []), ...extra.files])];
  return { ...item, text, files, ...(text || !official.has(id) ? { source: extra.url, snapshot: extra.fetchedAt } : {}) };
}

function stored(id) {
  const doc = db.prepare('SELECT ' + fields + ' FROM laws l WHERE l.id=?').get(id);
  if (!doc) return null;
  const primary = official.get(id);
  const ambiguous = db.prepare("SELECT COUNT(*) AS n FROM laws WHERE key=? AND kind <> 'Bản dịch văn bản'").get(normalize(doc.code).replace(/[^a-z0-9]/g, '')).n > 1;
  if (primary) return {
    ...doc, ambiguous, text: primary.text || '', related: [], snapshot: government.fetchedAt, source: primary.url,
    files: primary.files.filter(url => /^https:\/\/datafiles\.chinhphu\.vn\//.test(url)),
  };
  const compressed = full && db.prepare('SELECT text FROM corpus.bodies WHERE id=?').get(id)?.text;
  const text = compressed ? gunzipSync(compressed, { maxOutputLength: 32 * 1024 ** 2 }).toString('utf8') : '';
  const related = full ? db.prepare('SELECT ' + fields + ', r.relation FROM corpus.links r JOIN laws l ON l.id=r.dst WHERE r.src=? ORDER BY l.issuedSort DESC LIMIT 40').all(id) : [];
  return { ...doc, ambiguous, text, related, snapshot: meta.snapshot, source: meta.source };
}

function search({ text, key, scope, status, area, page, intent }) {
  const args = [];
  const where = [];
  const order = [];
  const rankArgs = [];
  let from = 'laws l';
  if (scope) { where.push('l.scope=?'); args.push(scope); }
  if (status) { where.push('l.status=?'); args.push(status); }
  if (key) {
    where.push('l.key=?');
    args.push(key);
  } else if (text) {
    const tokens = [...new Set(text.match(/[a-z0-9]+/g) || [])].slice(0, 16);
    if (!tokens.length) return { items: [], total: 0, page, intent };
    if (area === 'body') {
      const matches = ['SELECT id FROM supplements WHERE supplements MATCH ?'];
      if (full) {
        matches.push('SELECT b.id FROM corpus.bodyIndex JOIN corpus.bodies b ON b.rowid=bodyIndex.rowid WHERE bodyIndex MATCH ?');
        args.push('"' + text + '"');
      }
      where.push('l.id IN (' + matches.join(' UNION ALL ') + ')');
    } else {
      from = 'titles JOIN laws l ON l.rowid=titles.rowid';
      where.push('titles MATCH ?');
      order.push('bm25(titles, 8, 15, 2, 1)');
    }
    args.push(area === 'body' ? '"' + text + '"' : tokens.map(t => '"' + t + '"').join(' AND '));
  }
  if (text) {
    // Don't let a local decision that merely mentions a law outrank the law itself.
    order.unshift("CASE l.kind WHEN 'Bản dịch văn bản' THEN 1 ELSE 0 END",
      "CASE WHEN l.status IN ('Còn hiệu lực', 'Hết hiệu lực một phần') THEN 0 ELSE 1 END",
      "CASE WHEN l.kind IN ('Luật','Bộ luật','Hiến pháp') THEN 0 ELSE 1 END", preferred);
  }
  if (area === 'body' && text && !key) {
    // A document about this phrase is normally more useful than an incidental citation.
    order.unshift('CASE WHEN l.rowid IN (SELECT rowid FROM titles WHERE titles MATCH ?) THEN 0 ELSE 1 END');
    rankArgs.push('title : "' + text + '"');
  }
  order.push('l.issuedSort DESC', 'l.id');
  const sql = ' FROM ' + from + (where.length ? ' WHERE ' + where.join(' AND ') : '');
  const total = db.prepare('SELECT COUNT(*) AS n' + sql).get(...args).n;
  const items = db.prepare('SELECT ' + fields + sql + ' ORDER BY ' + order.join(',') + ' LIMIT 10 OFFSET ?')
    .all(...args, ...rankArgs, (page - 1) * 10);
  return { items, total, page, intent };
}

if (!updates) open();

parentPort.on('message', ({ id, method, input }) => {
  if (method === 'close') { (db || staging).close(); parentPort.close(); return; }
  try {
    if (method === 'add' || method === 'open') {
      if (method === 'add') add(input);
      else open();
      parentPort.postMessage({ id });
      return;
    }
    const result = method === 'stats' ? stats : method === 'search' ? search(input) : detail(input);
    parentPort.postMessage({ id, result });
  } catch {
    parentPort.postMessage({ id, error: true });
  }
});
