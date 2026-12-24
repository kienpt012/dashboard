import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { DepartmentKind, Prisma, Role } from '@prisma/client';

export interface ActorDepartment {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  kind?: DepartmentKind;
}

export interface Actor {
  id: string;
  username: string;
  fullName: string;
  position?: string | null;
  email?: string | null;
  role: Role;
  isActive: boolean;
  departmentId: string | null;
  department?: ActorDepartment | null;
  lastLoginAt?: Date | null;
}

interface RequestWithActor {
  user?: Actor;
}

interface AuditClient {
  auditLog: {
    create(args: {
      data: {
        actorId: string;
        actorUsername: string;
        actorRole: Role;
        action: string;
        entityType: string;
        entityId?: string | null;
        departmentId?: string | null;
        metadata?: Prisma.InputJsonValue;
      };
    }): Promise<unknown>;
  };
}

export interface AuditEvent {
  action: string;
  entityType: string;
  entityId?: string | null;
  departmentId?: string | null;
  metadata?: Prisma.InputJsonValue;
}

export function getActor(request: RequestWithActor): Actor {
  if (!request.user) {
    throw new UnauthorizedException('Phiên đăng nhập không hợp lệ');
  }
  return request.user;
}

// Vai trò có phạm vi toàn địa phương: quản trị hệ thống, lãnh đạo UBND và văn thư (đầu mối tiếp nhận).
// Các vai trò còn lại chỉ thấy dữ liệu phòng ban của mình.
export const GLOBAL_ROLES: readonly Role[] = [Role.ADMIN, Role.LEADER, Role.CLERK];
// Thẩm quyền nghiệp vụ "giao và đánh giá": lãnh đạo UBND (ADMIN giữ toàn quyền để tương thích bản 1).
export const LEADERSHIP_ROLES: readonly Role[] = [Role.ADMIN, Role.LEADER];
// Mọi vai trò được làm việc (khác chỉ xem) — dùng cho đề xuất chỉ tiêu, báo lỗi, minh chứng.
export const WORKING_ROLES: readonly Role[] = [Role.ADMIN, Role.LEADER, Role.CLERK, Role.MANAGER, Role.STAFF];
// Rà soát thủ tục hành chính: người làm việc đều xem được, chỉ người có thẩm quyền duyệt mới kết luận và khoá, mở mẫu.
export const PROCEDURE_ROLES = {
  'procedures:read': WORKING_ROLES,
  'procedures:review': [Role.ADMIN, Role.LEADER, Role.MANAGER],
} satisfies Record<string, readonly Role[]>;

export function isGlobalRole(role: Role): boolean {
  return GLOBAL_ROLES.includes(role);
}

export function isLeadership(actor: Pick<Actor, 'role'>): boolean {
  return LEADERSHIP_ROLES.includes(actor.role);
}

/** Người có quyền duyệt/đánh giá trong phạm vi một phòng: lãnh đạo UBND, hoặc trưởng phòng của chính phòng đó. */
export function canSuperviseDepartment(actor: Actor, departmentId: string): boolean {
  if (isLeadership(actor)) return true;
  return actor.role === Role.MANAGER && actor.departmentId === departmentId && Boolean(actor.department?.isActive);
}

/** Tác nhân hệ thống cho các thao tác tự động theo quy tắc thời hạn (tự thông qua, nhắc việc). */
export const SYSTEM_ACTOR: Actor = {
  id: 'system',
  username: 'he-thong',
  fullName: 'Hệ thống IOC',
  role: Role.ADMIN,
  isActive: true,
  departmentId: null,
  department: null,
};

export function resolveDepartmentScope(
  actor: Actor,
  requestedDepartmentId?: string | null,
): string | undefined {
  const requested = requestedDepartmentId?.trim() || undefined;
  if (isGlobalRole(actor.role)) {
    return requested;
  }
  if (!actor.departmentId || !actor.department?.isActive) {
    throw new ForbiddenException('Tài khoản chưa được gắn với phòng ban đang hoạt động');
  }
  if (requested && requested !== actor.departmentId) {
    throw new ForbiddenException('Bạn chỉ được truy cập dữ liệu của phòng ban mình');
  }
  return actor.departmentId;
}

export function assertDepartmentAccess(actor: Actor, departmentId: string): void {
  const scopedDepartmentId = resolveDepartmentScope(actor, departmentId);
  if (!isGlobalRole(actor.role) && scopedDepartmentId !== departmentId) {
    throw new ForbiddenException('Bạn không có quyền thao tác dữ liệu của phòng ban này');
  }
}

/** Phạm vi đọc độc lập với quyền ghi. Không dùng hàm này cho thao tác đổi dữ liệu. */
export async function resolveReadDepartmentScope(
  prisma: { systemSetting: { findUnique: (args: any) => Promise<any> } },
  actor: Actor,
  requestedDepartmentId?: string | null,
  scope?: string,
): Promise<string | undefined> {
  if (isGlobalRole(actor.role)) return requestedDepartmentId?.trim() || (scope === 'mine' && actor.department?.isActive ? actor.departmentId ?? undefined : undefined);
  const own = resolveDepartmentScope(actor);
  const setting = await prisma.systemSetting.findUnique({ where: { id: 'default' }, select: { crossDepartmentView: true } });
  if (setting?.crossDepartmentView !== false && ([Role.MANAGER, Role.STAFF, Role.VIEWER] as Role[]).includes(actor.role)) {
    return requestedDepartmentId?.trim() || (scope === 'all' ? undefined : own);
  }
  return resolveDepartmentScope(actor, requestedDepartmentId);
}

/** Lãnh đạo chỉ duyệt; quản trị được ghi nhận số liệu ban đầu. */
export function assertCanEnterProgress(actor: Pick<Actor, 'role'>): void {
  if (!([Role.ADMIN, Role.MANAGER, Role.STAFF] as Role[]).includes(actor.role)) {
    throw new ForbiddenException('Chỉ quản trị, trưởng phòng và chuyên viên được gửi hoặc ghi nhận số liệu');
  }
}

export async function audit(
  prisma: AuditClient,
  actor: Actor,
  event: AuditEvent,
): Promise<void> {
  await prisma.auditLog.create({
    data: {
      actorId: actor.id,
      actorUsername: actor.username,
      actorRole: actor.role,
      action: event.action,
      entityType: event.entityType,
      entityId: event.entityId,
      departmentId: event.departmentId === undefined ? actor.departmentId : event.departmentId,
      ...(event.metadata === undefined ? {} : { metadata: event.metadata }),
    },
  });
}
