import { z } from 'zod';
import { AppError, badRequest } from './errors.js';
import type { Db } from '../db/driver.js';

export function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data ?? {});
  if (!r.success) {
    const msg = r.error.issues.map((i: any) => `${i.path?.length ? i.path.join('.') + ': ' : ''}${i.message}`).join('；');
    throw new AppError(400, 'VALIDATION_ERROR', `参数校验失败：${msg}`);
  }
  return r.data;
}

export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD');
export const zUuid = z.string().uuid('应为合法的 UUID');

/**
 * 自定义字段校验与合并。input 为本次提交的增量；existing 为已有值。
 * 返回合并后的完整 custom 对象。
 */
export async function mergeCustomFields(
  db: Db,
  tenantId: string,
  entityType: 'employee' | 'candidate' | 'job_requisition',
  input: Record<string, any> | undefined | null,
  existing: Record<string, any> = {},
  mode: 'create' | 'update' = 'create',
): Promise<Record<string, any>> {
  const defs = (await db.query(`SELECT * FROM custom_fields WHERE tenant_id=$1 AND entity_type=$2 AND is_active=true ORDER BY sort_order, created_at`, [tenantId, entityType])).rows;
  const out: Record<string, any> = { ...(existing || {}) };
  if (input !== undefined && input !== null) {
    if (typeof input !== 'object' || Array.isArray(input)) throw badRequest('VALIDATION_ERROR', 'custom 字段应为对象');
    for (const [k, v] of Object.entries(input)) {
      if (!defs.find((d) => d.key === k)) throw badRequest('UNKNOWN_CUSTOM_FIELD', `未知的自定义字段：${k}`);
      if (v === '' || v === undefined) delete out[k];
      else out[k] = v;
    }
  }
  for (const d of defs) {
    const v = out[d.key];
    const empty = v === undefined || v === null || v === '';
    if (empty) {
      if (d.required && mode === 'create') throw badRequest('CUSTOM_FIELD_REQUIRED', `自定义字段「${d.label}」为必填项`);
      if (d.required && mode === 'update') throw badRequest('CUSTOM_FIELD_REQUIRED', `自定义字段「${d.label}」为必填项`);
      continue;
    }
    if (d.field_type === 'number' && (typeof v !== 'number' || Number.isNaN(v))) throw badRequest('CUSTOM_FIELD_INVALID', `自定义字段「${d.label}」应为数字`);
    if (d.field_type === 'boolean' && typeof v !== 'boolean') throw badRequest('CUSTOM_FIELD_INVALID', `自定义字段「${d.label}」应为布尔值`);
    if (d.field_type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw badRequest('CUSTOM_FIELD_INVALID', `自定义字段「${d.label}」应为 YYYY-MM-DD 日期`);
    if (d.field_type === 'select') {
      const options = Array.isArray(d.options) ? d.options : [];
      if (!options.includes(v)) throw badRequest('CUSTOM_FIELD_INVALID', `自定义字段「${d.label}」的值不在可选项范围内`);
    }
    if ((d.field_type === 'text' || d.field_type === 'textarea') && typeof v !== 'string') throw badRequest('CUSTOM_FIELD_INVALID', `自定义字段「${d.label}」应为文本`);
  }
  return out;
}

export function paging(q: any, defaults = { page: 1, pageSize: 20, max: 200 }) {
  const page = Math.max(1, parseInt(String(q?.page ?? defaults.page), 10) || defaults.page);
  const pageSize = Math.min(defaults.max, Math.max(1, parseInt(String(q?.pageSize ?? defaults.pageSize), 10) || defaults.pageSize));
  return { page, pageSize, offset: (page - 1) * pageSize };
}
