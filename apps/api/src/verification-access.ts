import { ConflictException } from '@nestjs/common';
import { DepartmentKind, Prisma, Role } from '@prisma/client';
import { type Actor, isGlobalRole } from './access';

// Quyền ký duyệt bảng chỉ tiêu độc lập với cấu hình phân việc liên phòng của IOC.
export function officeManager(actor: Actor) {
  return actor.isActive && actor.role === Role.MANAGER && actor.department?.kind === DepartmentKind.OFFICE
    && actor.department.isActive && actor.department.id === actor.departmentId;
}

export function visibleSheets(actor: Actor): Prisma.VerificationSheetWhereInput {
  if (actor.role === Role.CLERK || officeManager(actor)) return {};
  if (actor.departmentId && actor.department?.isActive) {
    if (actor.role === Role.MANAGER) {
      return { departmentId: actor.departmentId, stage: { not: 'SUBMITTED' }, NOT: { stage: 'RETURNED', assigneeId: null } };
    }
    if (actor.role === Role.STAFF) return { departmentId: actor.departmentId, assigneeId: actor.id };
  }
  return { id: { in: [] } };
}

export function visibleDocuments(actor: Actor): Prisma.SourceDocumentWhereInput {
  if (isGlobalRole(actor.role) || officeManager(actor)) return {};
  return { AND: [{ OR: [
    { verificationRequired: false },
    { verificationSheets: { some: visibleSheets(actor) } },
    { verificationSheets: { some: { stage: 'FINALIZED' } } },
  ] }] };
}

export async function ensureDraftOpen(tx: Prisma.TransactionClient, documentId: string, departments: (string | null | undefined)[]) {
  const ids = [...new Set(departments.filter((id): id is string => !!id))];
  if (!ids.length) return;
  const locked = await tx.verificationSheet.findFirst({
    where: { documentId, departmentId: { in: ids }, stage: { not: 'RETURNED' } },
    select: { department: { select: { name: true } } },
  });
  if (locked) throw new ConflictException(locked.department.name + ' đã có bảng đang xử lý hoặc đã chốt');
}
