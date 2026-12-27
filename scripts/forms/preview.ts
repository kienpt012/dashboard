import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Express } from 'express';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { ViteDevServer } from 'vite';
import { IdentityRelayController } from '../../apps/api/src/identity-relay';
import { ProcedureFormsController } from '../../apps/api/src/procedure-forms';
import { ProceduresController } from '../../apps/api/src/procedures';
import type { ProcedureCatalog } from '../../apps/api/src/procedures-source';
import { RateLimitService } from '../../apps/api/src/rate-limit';

// Chỉ đọc thông tin danh mục, không mở kho văn bản khi thử tờ khai.
function catalogue() {
  const file = join(__dirname, '../../apps/api/data/procedures/catalog.json.gz');
  const { fetchedAt, source, items }: ProcedureCatalog = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8'));
  const ordered = (list: string[]) => [...new Set(list.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'));
  return {
    fetchedAt, source, total: items.length, detailed: items.filter(i => i.detail).length, laws: null,
    categories: ordered(items.flatMap(i => i.categories)), issuers: ordered(items.map(i => i.issuer)),
  };
}

/** Kiểm thử gọi liên tục từ một địa chỉ, không tính vào giới hạn lượt gọi của người dùng. */
class Unlimited extends RateLimitService {
  override consume() {}
}

/** Khởi chạy riêng cho kiểm thử, chung một cổng cục bộ cho Nest và Vite. */
export async function preview(port = 0): Promise<{ url: string; close: () => Promise<void> }> {
  const { createServer } = await import('vite');
  const root = realpathSync(__dirname);
  // Giữ thư viện đã đóng gói giữa các lần chạy, Vite tự làm lại khi package-lock đổi.
  const cacheDir = join(root, '../../node_modules/.cache/to-khai');
  const controllers = [ProceduresController, IdentityRelayController, ProcedureFormsController];
  // tsx không sinh thông tin kiểu cho hàm tạo.
  for (const controller of [ProceduresController, IdentityRelayController]) {
    Reflect.defineMetadata('design:paramtypes', [RateLimitService], controller);
  }
  class PreviewModule {}
  Module({ controllers, providers: [{ provide: RateLimitService, useClass: Unlimited }] })(PreviewModule);
  const app = await NestFactory.create(PreviewModule, { logger: false, abortOnError: false });
  let vite: ViteDevServer | undefined;
  const close = async () => { await Promise.all([app.close(), vite?.close()]); };
  try {
    const web = await createServer({
      root: join(root, '../../apps/web'), configLoader: 'runner', cacheDir, envFile: false, logLevel: 'error',
      define: { 'import.meta.env.VITE_API_URL': JSON.stringify('/api') },
      server: { middlewareMode: true, host: '127.0.0.1', watch: null, hmr: false, ws: false, cors: false },
    });
    vite = web;
    app.setGlobalPrefix('api');
    const server: Express = app.getHttpAdapter().getInstance();
    const info = catalogue();
    server.get('/api/public/locality', (_req, res) => res.json({ configured: false, brandName: 'IOC' }));
    server.get('/api/public/procedures/catalogue', (_req, res) => res.json(info));
    server.use((req, res, next) => req.path.startsWith('/api/') ? next() : web.middlewares(req, res, next));
    await app.listen(port, '127.0.0.1');
    return { url: await app.getUrl(), close };
  } catch (error) {
    await close();
    throw error;
  }
}
