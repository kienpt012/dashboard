import type { Department, FeedbackCategory } from '@/types/core';

type Unit = Pick<Department, 'name' | 'id' | 'isActive'>;
const urban = /hạ tầng|kinh tế.*đô thị/iu;
const social = /văn h[oó]a.*xã hội/iu;
const rules = new Map<string, { category?: FeedbackCategory; unit: RegExp }>([
  ['Môi trường', { category: 'ENVIRONMENT', unit: urban }],
  ['Giao thông', { category: 'INFRASTRUCTURE', unit: urban }],
  ['Hạ tầng đô thị', { category: 'INFRASTRUCTURE', unit: urban }],
  ['Điện, nước, viễn thông', { category: 'INFRASTRUCTURE', unit: urban }],
  ['Xây dựng', { category: 'INFRASTRUCTURE', unit: urban }],
  ['Trật tự đô thị', { unit: urban }],
  ['Đất đai', { unit: urban }],
  ['An ninh trật tự', { category: 'SECURITY_ORDER', unit: /^công an( |$)/iu }],
  ['Thủ tục hành chính, cán bộ', { category: 'ADMINISTRATIVE_PROCEDURE', unit: /hành chính công/iu }],
  ['Y tế, an toàn thực phẩm', { unit: social }],
  ['Văn hóa, xã hội, an sinh', { unit: social }],
]);

export function routeFeedback(label: string, departments: Unit[]) {
  const rule = rules.get(label);
  const matches = departments.filter(d => d.isActive && rule?.unit.test(d.name));
  return { category: rule?.category, department: matches.length === 1 ? matches[0] : undefined };
}
