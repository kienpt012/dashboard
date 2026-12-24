import { ConflictException } from '@nestjs/common';
import { Prisma, type Role } from '@prisma/client';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { PrismaService } from '../prisma.service';
import { notifyUsers } from '../work';

export type Tx = Prisma.TransactionClient;
export const stale = () => new ConflictException('Dữ liệu đã thay đổi. Vui lòng tải lại rồi thử lại.');

export async function write<T>(db: PrismaService, fn: (tx: Tx) => Promise<T>) {
  try {
    return await db.$transaction(fn, { isolationLevel: 'Serializable', timeout: 30_000 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2025', 'P2034'].includes(error.code)) throw stale();
    throw error;
  }
}

/** Ghi lại khi tranh chấp với giao dịch khác mà phần đã chuẩn bị vẫn dùng được. */
export async function settle<T>(work: () => Promise<T>, attempts = 4): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try { return await work(); }
    catch (error) {
      if (!(error instanceof ConflictException) || attempt >= attempts) throw error;
      await delay(200 * attempt + Math.random() * 300);
    }
  }
}

export function bump(tx: Tx) {
  return tx.procedureRevision.upsert({ where: { id: 'default' }, create: { id: 'default' }, update: { version: { increment: 1 } } });
}

export async function alertRoles(tx: Tx, roles: Role[], title: string, body: string, key: string) {
  const users = await tx.user.findMany({ where: { role: { in: roles }, isActive: true }, select: { id: true } });
  await notifyUsers(tx, users.map(u => u.id), { kind: 'PROCEDURE_REVIEW', title, body, dedupeKey: 'procedure:' + key,
    link: '/admin/ra-soat-thu-tuc' });
}

/** Chữ do người dùng gửi: bỏ ký tự điều khiển, ký tự ẩn và nửa cặp UTF-16 vì cơ sở dữ liệu không nhận hoặc làm sai chữ hiện ra. */
export const plain = (v: string) => v.replace(/\r\n?/g, '\n').replace(/[\t\v\f\u2028\u2029]+/g, ' ').replace(/(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Co}]/gu, '').normalize('NFC').trim();
export const clean = (v: string) => v.normalize('NFC').replace(/\s+/g, ' ').trim();
export function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
export const vietnamTime = (date: Date) => new Date(date.getTime() + 7 * 3600_000);
