/** Local preview of the public procedures module, isolated from the IOC database. */
require('reflect-metadata');
const { existsSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { IdentityRelayController } = require('../../apps/api/dist/identity-relay');
const { ProceduresController } = require('../../apps/api/dist/procedures');
const { ProcedureFormsController } = require('../../apps/api/dist/procedure-forms');
const { RateLimitService } = require('../../apps/api/dist/rate-limit');
const { OllamaService } = require('../../apps/api/dist/ollama');
const { ConfigService } = require('@nestjs/config');
class PreviewModule {}
Module({ controllers: [ProcedureFormsController, ProceduresController, IdentityRelayController], providers: [RateLimitService, ConfigService, OllamaService] })(PreviewModule);

async function start() {
  const web = join(__dirname, '../../apps/web/dist');
  if (!existsSync(join(web, 'index.html'))) throw Error('Cần dựng giao diện với VITE_API_URL=/api trước khi chạy.');
  const app = await NestFactory.create(PreviewModule, { logger: ['error', 'warn'] });
  app.enableShutdownHooks();
  app.setGlobalPrefix('api');
  const server = app.getHttpAdapter().getInstance();
  server.disable('x-powered-by');
  server.use((req, res, next) => {
    if (!/^(127\.0\.0\.1|localhost):4179$/.test(req.headers.host || '')) return res.sendStatus(403);
    res.set('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('X-Frame-Options', 'DENY');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'");
    next();
  });
  server.get('/api/public/locality', (_req, res) => res.json({ configured: false, brandName: 'IOC' }));
  const preview = () => readFileSync(join(web, 'index.html'), 'utf8').replace('</head>',
    '<style>.pub-header .pub-nav,.pub-header .pub-login,.pub-header .pub-actions button:nth-child(2){display:none}</style></head>');
  server.get(['/thu-tuc', '/quet-can-cuoc'], (_req, res) => res.set('Cache-Control', 'no-store').type('html').send(preview()));
  server.get('/', (_req, res) => res.redirect('/thu-tuc'));
  app.useStaticAssets(web, { index: false });
  await app.listen(4179, '127.0.0.1');
  console.log('Bản xem thử cục bộ http://127.0.0.1:4179/thu-tuc');
  if (process.argv.includes('--temporary')) {
    setTimeout(() => void app.close(), 2 * 3600000).unref();
  }
}
start().catch(error => { console.error(error.message); process.exitCode = 1; });
