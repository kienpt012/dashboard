import { Injectable } from '@nestjs/common';

type Input = { id: string; title: string; content: string };
export type Suggestion =
  | { state: 'pending' | 'unavailable' }
  | { state: 'ready'; label: string; confidence: number; reason: string; review: boolean; fallback: boolean };

@Injectable()
export class FeedbackAi {
  private readonly cache = new Map<string, { result: Suggestion; expires: number }>();
  private running = 0;
  private readonly queue: Array<() => void> = [];

  // Chỉ giữ gợi ý tạm thời. Sau khi khởi động lại, tính lại khi cán bộ mở hồ sơ.
  suggest(row: Input, retry = false): Suggestion {
    const now = Date.now();
    const hit = this.cache.get(row.id);
    if (hit && hit.expires > now && !(retry && hit.result.state === 'unavailable')) return hit.result;
    if (this.queue.length >= 10) return { state: 'unavailable' };
    for (const [id, entry] of this.cache) {
      if (entry.expires <= now || (this.cache.size >= 500 && entry.result.state !== 'pending')) this.cache.delete(id);
    }
    const entry = { result: { state: 'pending' } as Suggestion, expires: Infinity };
    this.cache.set(row.id, entry);
    const input = { id: row.id, title: row.title, content: row.content };
    const run = async () => {
      this.running++;
      try {
        entry.result = await this.analyze(input);
        entry.expires = Date.now() + 3_600_000;
      } catch {
        entry.result = { state: 'unavailable' };
        entry.expires = Date.now() + 30_000;
      } finally {
        this.running--;
        this.queue.shift()?.();
      }
    };
    if (this.running < 2) void run();
    else this.queue.push(run);
    return entry.result;
  }

  private async analyze(row: Input): Promise<Suggestion> {
    const base = (process.env.CHATBOT_API_URL || 'http://127.0.0.1:8001').replace(/\/+$/, '');
    const response = await fetch(base + '/classify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: (row.title + '\n' + row.content).slice(0, 5000) }),
      signal: AbortSignal.timeout(150_000),
      redirect: 'error',
    });
    if (!response.ok) throw new Error();
    const data = await response.json();
    const score = data.do_tin_cay;
    if (typeof data.linh_vuc !== 'string' || !data.linh_vuc.trim() ||
        !Number.isFinite(score) || score < 0 || score > 1) throw new Error();
    return {
      state: 'ready', label: data.linh_vuc.trim().slice(0, 100), confidence: score,
      reason: typeof data.ly_do === 'string' ? data.ly_do.slice(0, 500) : '',
      review: data.can_duyet !== false || score < 0.6 || data.nguon !== 'llm',
      fallback: data.nguon === 'knn',
    };
  }
}
