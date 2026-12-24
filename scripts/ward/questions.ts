import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Everyday, WardScope } from '../../apps/api/src/procedure-ward';
import { catalogue, dir, readData } from './scope';

// Sinh câu hỏi cho thủ tục của phường chưa có cách gọi đời thường. Các câu này chỉ dùng để tìm, không hiển thị.
const server = process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434', model = process.env.OLLAMA_CHAT_MODEL ?? 'qwen3:4b-instruct-2507-q4_K_M';
/** Câu nói về cách nộp thì thủ tục nào cũng giống nhau, giữ lại chỉ làm nhiễu kết quả. */
export const generic = /hồ sơ|bưu chính|bưu điện|trực tuyến|online|một cửa|cổng dịch vụ|vneid|ubnd|uỷ ban|ủy ban|trụ sở|giấy tờ gì|bao lâu|mấy ngày/i;
const local = ['phuong', 'cong-an-phuong', 'quan-su-phuong', 'truc-tuyen', 'cong-chung'];

async function main() {
  const scope = readData<Record<string, WardScope>>('scope'), everyday = readData<Record<string, Everyday>>('everyday');
  const out: Record<string, string[]> = existsSync(join(dir, 'questions.json')) && !process.argv.includes('--all') ? readData('questions') : {};
  const missing = catalogue().filter(({ code }) => !everyday[code] && !out[code] && local.includes(scope[code].place) && !scope[code].border && scope[code].who.some(w => w !== 'to-chuc'));
  const save = () => writeFileSync(join(dir, 'questions.json'), JSON.stringify(Object.fromEntries(Object.entries(out).filter(([c]) => !everyday[c]).sort(([a], [b]) => a < b ? -1 : 1)), null, 1) + '\n');
  for (const [i, { code, name }] of missing.entries()) {
    const content = 'Người dân cần làm việc này: "' + name.replace(/^Thủ tục /, '').slice(0, 320) + '".\nViết 10 câu ngắn họ sẽ gõ vào ô tìm kiếm. Mỗi câu 4 đến 14 từ, nhắc đúng đồ vật, người hoặc sự việc của riêng việc này, '
      + 'nói như nói chuyện hằng ngày: kể hoàn cảnh hoặc hỏi. Không nói về nơi nộp, cách nộp, hồ sơ, thời hạn. Không chép nguyên tên thủ tục, không nêu tên người. Mỗi câu một dòng, không đánh số.';
    const response = await fetch(server + '/api/chat', { method: 'POST', body: JSON.stringify({ model, stream: false, keep_alive: '5m', options: { temperature: .6, seed: 7, num_predict: 300 }, messages: [{ role: 'user', content }] }) });
    if (!response.ok) throw new Error('Ollama trả mã ' + response.status);
    const { message } = await response.json() as { message: { content: string } };
    const lines = message.content.split('\n').map(l => l.replace(/^[\s\-*•"\d.)]+|["\s]+$/g, '')).filter(l => l.length >= 10 && l.length <= 110 && !/\d{6}/.test(l) && !generic.test(l));
    if (lines.length) out[code] = [...new Set(lines)].slice(0, 8);
    if (i % 20 === 19) save();
  }
  save();
  console.log('Có câu hỏi cho %d thủ tục.', Object.keys(out).length);
}
if (require.main === module) void main();
