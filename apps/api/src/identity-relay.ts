import {
  BadRequestException, Body, Controller, GoneException, Header, HttpCode,
  OnModuleDestroy, Post, Req, ServiceUnavailableException,
} from '@nestjs/common';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { getClientIp, RateLimitService } from './rate-limit';

interface Ticket { id: string; token: string }
interface SealedCard { key: string; iv: string; data: string }
interface Session {
  upload: string;
  receive: string;
  expiresAt: number;
  timer: NodeJS.Timeout;
  card?: SealedCard;
}

const TTL_MS = 180_000;
const MAX_SESSIONS = 500;
const invalid = () => new BadRequestException('Yêu cầu ghép thiết bị không hợp lệ.');
const expired = () => new GoneException('Phiên quét đã kết thúc. Vui lòng tạo mã mới.');
const opaque = (length: number) => randomBytes(length).toString('base64url');

function encoded(value: unknown, min: number, max = min): value is string {
  return typeof value === 'string' && value.length >= min && value.length <= max
    && /^[A-Za-z0-9_-]+$/.test(value) && Buffer.from(value, 'base64url').toString('base64url') === value;
}

/**
 * Chỉ chuyển gói đã mã hoá giữa hai trình duyệt. Không ghi vào DB, cache dùng chung
 * hay nhật ký. Mọi yêu cầu của một phiên phải đi tới cùng tiến trình API.
 * Không đưa mã phiên, quyền gửi/nhận hoặc dữ liệu vào đường dẫn.
 */
@Controller('public/identity-relay')
export class IdentityRelayController implements OnModuleDestroy {
  private readonly sessions = new Map<string, Session>();

  constructor(private readonly rate: RateLimitService) {}

  @Post('start')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  start(@Req() req: Request, @Body() body?: unknown) {
    this.limit(req, 'start', 12);
    if (body !== undefined && (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length)) throw invalid();
    if (this.sessions.size >= MAX_SESSIONS) throw new ServiceUnavailableException('Đang có nhiều phiên quét. Vui lòng thử lại sau.');
    const id = opaque(16);
    const upload = opaque(32);
    const receive = opaque(32);
    const timer = setTimeout(() => this.sessions.delete(id), TTL_MS);
    timer.unref();
    this.sessions.set(id, { upload, receive, expiresAt: Date.now() + TTL_MS, timer });
    return { id, upload, receive, ttlMs: TTL_MS };
  }

  @Post('check')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  check(@Req() req: Request, @Body() body: Ticket) {
    this.limit(req, 'check', 60);
    const session = this.session(body, 'upload');
    return { ttlMs: session.expiresAt - Date.now() };
  }

  @Post('send')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  send(@Req() req: Request, @Body() body: Ticket & SealedCard) {
    this.limit(req, 'send', 60);
    const session = this.session(body, 'upload', 5);
    const { key, iv, data } = body;
    if (!encoded(key, 87) || Buffer.from(key, 'base64url')[0] !== 4
      || !encoded(iv, 16) || !encoded(data, 48, 4096)) throw invalid();
    session.card = { key, iv, data };
    return { sent: true };
  }

  @Post('take')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  take(@Req() req: Request, @Body() body: Ticket) {
    this.limit(req, 'take', 600);
    const { card } = this.session(body, 'receive');
    if (card) this.remove(body.id);
    return { card: card ?? null };
  }

  @Post('cancel')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  cancel(@Req() req: Request, @Body() body: Ticket) {
    this.limit(req, 'cancel', 60);
    this.session(body, 'receive');
    this.remove(body.id);
    return { cancelled: true };
  }

  onModuleDestroy() {
    for (const id of this.sessions.keys()) this.remove(id);
  }

  private session(body: Ticket, permission: 'upload' | 'receive', size = 2) {
    if (!body || !encoded(body.id, 22) || !encoded(body.token, 43) || Object.keys(body).length !== size) throw invalid();
    const record = this.sessions.get(body.id);
    if (!record || !timingSafeEqual(Buffer.from(record[permission]), Buffer.from(body.token))) throw expired();
    if (record.expiresAt <= Date.now()) {
      this.remove(body.id);
      throw expired();
    }
    if (permission === 'upload' && record.card) throw expired();
    return record;
  }

  private remove(id: string) {
    clearTimeout(this.sessions.get(id)?.timer);
    this.sessions.delete(id);
  }

  private limit(req: Request, operation: string, limit: number) {
    this.rate.consume('identity-' + operation, getClientIp(req), { limit, windowMs: 60_000 });
  }
}
