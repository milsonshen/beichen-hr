import type { Db } from '../db/driver.js';
import { AppError, badRequest, notFound, forbidden, conflict, unauthorized } from './errors.js';
import type { DataScope } from './permissions.js';

export interface AuthContext {
  userId: string;
  tenantId: string;
  userName: string;
  email: string;
  roleCodes: string[];
  roleNames: string[];
  permissions: Set<string>;
  dataScope: DataScope;
  employeeId: string | null;
  orgUnitId: string | null;
  orgPath: string | null;
  tokenHash: string;
}

export function requirePerm(ctx: AuthContext, perm: string): void {
  if (!ctx.permissions.has('*') && !ctx.permissions.has(perm)) {
    throw forbidden(`当前账号没有「${perm}」权限，请联系管理员`);
  }
}

export function parseJson<T = any>(v: any, fallback: T): T {
  if (v === null || v === undefined) return fallback;
  if (typeof v === 'string') {
    try {
      return JSON.parse(v) as T;
    } catch {
      return fallback;
    }
  }
  return v as T;
}

export async function audit(
  db: Db,
  ctx: { tenantId: string; userId?: string | null; userName?: string | null } | null,
  entry: { action: string; entityType: string; entityId?: string | null; summary: string; detail?: any },
): Promise<void> {
  if (!ctx) return;
  await db.query(
    `INSERT INTO audit_logs (tenant_id, actor_id, actor_name, action, entity_type, entity_id, summary, detail)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`,
    [ctx.tenantId, ctx.userId ?? null, ctx.userName ?? 'system', entry.action, entry.entityType, entry.entityId ?? null, entry.summary, JSON.stringify(entry.detail ?? {})],
  );
}

export async function notify(
  db: Db,
  tenantId: string,
  userId: string,
  n: { type?: string; title: string; body?: string; link?: string },
): Promise<void> {
  await db.query(
    `INSERT INTO notifications (tenant_id, user_id, type, title, body, link) VALUES ($1,$2,$3,$4,$5,$6)`,
    [tenantId, userId, n.type ?? 'info', n.title, n.body ?? null, n.link ?? null],
  );
}

export async function nextSeq(db: Db, tenantId: string, name: string, prefix: string, width = 4): Promise<string> {
  const row = await db.one<{ value: number }>(
    `INSERT INTO sequences (tenant_id, name, value) VALUES ($1,$2,1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = sequences.value + 1
     RETURNING value`,
    [tenantId, name],
  );
  return `${prefix}-${String(row!.value).padStart(width, '0')}`;
}

/** 生成业务单据号（REQ-2026-0007 等）：按租户内现有最大序号 +1，避免与种子/历史数据冲突。table/column 仅接受内部常量。 */
export async function nextDocNo(db: Db, tenantId: string, table: string, column: string, prefix: string, width = 4): Promise<string> {
  const rows = (await db.query(`SELECT ${column} AS no FROM ${table} WHERE tenant_id=$1 AND ${column} LIKE $2`, [tenantId, `${prefix}-%`])).rows;
  let max = 0;
  for (const r of rows) {
    const n = parseInt(String(r.no).slice(prefix.length + 1), 10);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return `${prefix}-${String(max + 1).padStart(width, '0')}`;
}

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** 将 PGlite 返回的 Date / ISO 字符串统一转为 YYYY-MM-DD（date-only 字段展示与比较用） */
export function toDateOnly(v: any): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

export function isDateStr(v: any): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
}

export function addDays(dateStr: any, days: number): string {
  // PGlite 的 date 列返回 Date 对象，这里先统一成 YYYY-MM-DD 再计算，避免字符串拼接产生 Invalid Date
  const base = toDateOnly(dateStr);
  if (!base) throw new Error(`addDays: 无效日期 ${String(dateStr)}`);
  const d = new Date(`${base}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * 员工数据范围过滤：返回可直接拼接到 WHERE 的片段与参数。
 * alias 为 employees 表别名；params 为已有参数数组（会被 push 新参数）。
 */
export function employeeScope(ctx: AuthContext, alias: string, params: any[]): string {
  if (ctx.dataScope === 'all') return 'TRUE';
  if (ctx.dataScope === 'org' && ctx.employeeId) {
    if (ctx.orgPath) {
      params.push(ctx.tenantId, `${ctx.orgPath}%`, ctx.employeeId);
      const i = params.length - 2;
      return `(${alias}.current_org_unit_id IN (SELECT id FROM org_units WHERE tenant_id = $${i} AND path LIKE $${i + 1}) OR ${alias}.id = $${i + 2})`;
    }
    params.push(ctx.employeeId);
    return `${alias}.id = $${params.length}`;
  }
  if (ctx.employeeId) {
    params.push(ctx.employeeId);
    return `${alias}.id = $${params.length}`;
  }
  return 'FALSE';
}

export function assertFound<T>(row: T | null | undefined, what = '资源'): T {
  if (!row) throw notFound(what);
  return row as T;
}

export { AppError, badRequest, notFound, forbidden, conflict, unauthorized };
