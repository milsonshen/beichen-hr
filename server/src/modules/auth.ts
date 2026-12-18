import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/driver.js';
import { hashPassword, hashToken, newToken, verifyPassword } from '../lib/password.js';
import { DATA_SCOPE_RANK, type DataScope } from '../lib/permissions.js';
import { AppError, audit, forbidden, parseJson, unauthorized, type AuthContext } from '../lib/util.js';
import { parse } from '../lib/validation.js';

export interface Profile {
  id: string;
  tenant_id: string;
  tenant_name: string;
  tenant_code: string;
  email: string;
  name: string;
  title: string | null;
  phone: string | null;
  status: string;
  last_login_at: string | null;
  roles: Array<{ code: string; name: string; data_scope: DataScope }>;
  permissions: string[];
  dataScope: DataScope;
  employeeId: string | null;
}

export async function loadProfile(db: Db, userId: string): Promise<Profile> {
  const user = await db.one(
    `SELECT u.id, u.tenant_id, u.email, u.name, u.title, u.phone, u.status, u.last_login_at, t.name AS tenant_name, t.code AS tenant_code
     FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE u.id=$1`, [userId]);
  if (!user) throw unauthorized();
  const roles = (await db.query(
    `SELECT r.code, r.name, r.data_scope, r.permissions FROM roles r JOIN user_roles ur ON ur.role_id = r.id WHERE ur.user_id=$1 ORDER BY r.created_at`, [userId])).rows;
  const perms = new Set<string>();
  let scope: DataScope = 'self';
  for (const r of roles) {
    for (const p of parseJson<string[]>(r.permissions, [])) perms.add(p);
    if (DATA_SCOPE_RANK[r.data_scope as DataScope] > DATA_SCOPE_RANK[scope]) scope = r.data_scope as DataScope;
  }
  const emp = await db.one(`SELECT e.id FROM employees e WHERE e.user_id=$1 AND e.tenant_id=$2`, [userId, user.tenant_id]);
  return {
    ...user,
    roles: roles.map((r) => ({ code: r.code, name: r.name, data_scope: r.data_scope })),
    permissions: Array.from(perms),
    dataScope: scope,
    employeeId: emp?.id ?? null,
  };
}

export async function buildContext(db: Db, userId: string, tokenHash: string): Promise<AuthContext> {
  const p = await loadProfile(db, userId);
  const emp = p.employeeId
    ? await db.one(`SELECT e.id, e.current_org_unit_id, o.path AS org_path FROM employees e LEFT JOIN org_units o ON o.id = e.current_org_unit_id WHERE e.id=$1`, [p.employeeId])
    : null;
  return {
    userId: p.id, tenantId: p.tenant_id, userName: p.name, email: p.email,
    roleCodes: p.roles.map((r) => r.code), roleNames: p.roles.map((r) => r.name),
    permissions: new Set(p.permissions), dataScope: p.dataScope,
    employeeId: emp?.id ?? null, orgUnitId: emp?.current_org_unit_id ?? null, orgPath: emp?.org_path ?? null,
    tokenHash,
  };
}

export async function authenticate(db: Db, req: FastifyRequest): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) throw unauthorized();
  const token = header.slice(7).trim();
  if (!token) throw unauthorized();
  const th = hashToken(token);
  const s = await db.one(`SELECT s.user_id, s.expires_at, u.status FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash=$1`, [th]);
  if (!s) throw unauthorized();
  if (new Date(s.expires_at).getTime() < Date.now()) {
    await db.query(`DELETE FROM sessions WHERE token_hash=$1`, [th]);
    throw unauthorized('登录已过期，请重新登录');
  }
  if (s.status !== 'active') throw new AppError(403, 'ACCOUNT_DISABLED', '账号已停用，请联系管理员');
  req.ctx = await buildContext(db, s.user_id, th);
}

const loginSchema = z.object({
  email: z.string().min(3).max(200),
  password: z.string().min(1).max(200),
  tenantCode: z.string().optional(),
});
const changePwdSchema = z.object({ oldPassword: z.string().min(1), newPassword: z.string().min(8, '新密码至少 8 位').max(100) });

export async function authRoutes(app: FastifyInstance, db: Db): Promise<void> {
  app.post('/api/auth/login', { config: { public: true } }, async (req) => {
    const body = parse(loginSchema, req.body);
    const email = body.email.trim().toLowerCase();
    const rows = (await db.query(
      `SELECT u.*, t.name AS tenant_name, t.code AS tenant_code, t.status AS tenant_status
       FROM users u JOIN tenants t ON t.id = u.tenant_id
       WHERE lower(u.email)=$1 ORDER BY u.created_at`, [email])).rows;
    let candidates = rows;
    if (body.tenantCode) candidates = candidates.filter((r) => r.tenant_code === body.tenantCode);
    if (candidates.length === 0) throw new AppError(401, 'INVALID_CREDENTIALS', '邮箱或密码不正确');
    if (candidates.length > 1) throw new AppError(400, 'MULTI_TENANT', '该邮箱关联多个企业，请填写企业编码');
    const user = candidates[0];
    if (!verifyPassword(body.password, user.password_hash)) throw new AppError(401, 'INVALID_CREDENTIALS', '邮箱或密码不正确');
    if (user.status !== 'active') throw new AppError(403, 'ACCOUNT_DISABLED', '账号已停用，请联系管理员');
    if (user.tenant_status !== 'active') throw new AppError(403, 'TENANT_DISABLED', '企业已停用，请联系服务商');
    const token = newToken();
    const th = hashToken(token);
    const expiresAt = new Date(Date.now() + 7 * 86400_000);
    await db.query(`INSERT INTO sessions (token_hash, user_id, tenant_id, expires_at) VALUES ($1,$2,$3,$4)`, [th, user.id, user.tenant_id, expiresAt.toISOString()]);
    await db.query(`UPDATE users SET last_login_at=now() WHERE id=$1`, [user.id]);
    await audit(db, { tenantId: user.tenant_id, userId: user.id, userName: user.name }, { action: 'auth.login', entityType: 'user', entityId: user.id, summary: `${user.name} 登录系统` });
    const profile = await loadProfile(db, user.id);
    return { token, expires_at: expiresAt.toISOString(), user: profile };
  });

  app.post('/api/auth/logout', async (req) => {
    await db.query(`DELETE FROM sessions WHERE token_hash=$1`, [req.ctx.tokenHash]);
    return { ok: true };
  });

  app.get('/api/auth/me', async (req) => {
    const profile = await loadProfile(db, req.ctx.userId);
    const unread = await db.one(`SELECT count(*)::int AS c FROM notifications WHERE tenant_id=$1 AND user_id=$2 AND read_at IS NULL`, [req.ctx.tenantId, req.ctx.userId]);
    return { user: profile, unread_notifications: unread?.c ?? 0 };
  });

  app.post('/api/auth/change-password', async (req) => {
    const body = parse(changePwdSchema, req.body);
    const user = await db.one(`SELECT id, password_hash, name, tenant_id FROM users WHERE id=$1`, [req.ctx.userId]);
    if (!user || !verifyPassword(body.oldPassword, user.password_hash)) throw forbidden('原密码不正确');
    await db.query(`UPDATE users SET password_hash=$2, updated_at=now() WHERE id=$1`, [user.id, hashPassword(body.newPassword)]);
    await db.query(`DELETE FROM sessions WHERE user_id=$1 AND token_hash <> $2`, [user.id, req.ctx.tokenHash]);
    await audit(db, req.ctx, { action: 'auth.change_password', entityType: 'user', entityId: user.id, summary: `${user.name} 修改了登录密码` });
    return { ok: true };
  });
}
