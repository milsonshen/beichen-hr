import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/driver.js';
import { hashPassword } from '../lib/password.js';
import { ALL_PERMISSIONS } from '../lib/permissions.js';
import { addDays, audit, badRequest, conflict, employeeScope, forbidden, nextSeq, notFound, parseJson, requirePerm, toDateOnly, today } from '../lib/util.js';
import { parse, paging } from '../lib/validation.js';

export async function platformRoutes(app: FastifyInstance, db: Db): Promise<void> {
  /* ------------------------------------------------------------------ 仪表盘 */
  app.get('/api/dashboard/summary', async (req) => {
    const ctx = req.ctx;
    requirePerm(ctx, 'dashboard:read');
    const empParams: any[] = [ctx.tenantId];
    const scope = employeeScope(ctx, 'e', empParams);
    const empStats = await db.one(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE e.status='probation')::int AS probation,
              count(*) FILTER (WHERE e.status IN ('active','probation','leave'))::int AS active_total,
              count(*) FILTER (WHERE e.status='terminated')::int AS terminated
       FROM employees e WHERE e.tenant_id=$1 AND ${scope}`, empParams);

    const canRecruit = ctx.permissions.has('*') || ctx.permissions.has('recruiting:read');
    let reqStats = { open: 0, open_headcount: 0, draft: 0, pending: 0, total: 0 };
    let funnelRows: any[] = [];
    let hiredCount = 0, rejectedCount = 0, candidateTotal = 0, upcomingInterviews: any[] = [], pendingOffers = 0, onboardingInProgress = 0;
    if (canRecruit) {
      reqStats = await db.one(
        `SELECT count(*) FILTER (WHERE status='open')::int AS open,
                COALESCE(sum(headcount - filled_count) FILTER (WHERE status='open'),0)::int AS open_headcount,
                count(*) FILTER (WHERE status='draft')::int AS draft,
                count(*) FILTER (WHERE status='pending_approval')::int AS pending,
                count(*)::int AS total
         FROM job_requisitions WHERE tenant_id=$1`, [ctx.tenantId]) as any;
      funnelRows = (await db.query(`SELECT stage, count(*)::int AS c FROM applications WHERE tenant_id=$1 AND status='active' GROUP BY stage`, [ctx.tenantId])).rows;
      const extra = await db.one(
        `SELECT (SELECT count(*)::int FROM applications WHERE tenant_id=$1 AND status='hired') AS hired,
                (SELECT count(*)::int FROM applications WHERE tenant_id=$1 AND status='rejected') AS rejected,
                (SELECT count(*)::int FROM candidates WHERE tenant_id=$1) AS candidates,
                (SELECT count(*)::int FROM offers WHERE tenant_id=$1 AND status='pending_approval') AS pending_offers,
                (SELECT count(*)::int FROM onboarding_cases WHERE tenant_id=$1 AND status IN ('pending','in_progress')) AS onboarding`, [ctx.tenantId]);
      hiredCount = extra.hired; rejectedCount = extra.rejected; candidateTotal = extra.candidates; pendingOffers = extra.pending_offers; onboardingInProgress = extra.onboarding;
      upcomingInterviews = (await db.query(
        `SELECT i.id, i.title, i.round, i.scheduled_at, i.mode, i.location, i.status, c.name AS candidate_name, r.title AS requisition_title
         FROM interviews i JOIN applications a ON a.id=i.application_id JOIN candidates c ON c.id=a.candidate_id JOIN job_requisitions r ON r.id=a.requisition_id
         WHERE i.tenant_id=$1 AND i.status='scheduled' AND i.scheduled_at >= now() - interval '2 hours' ORDER BY i.scheduled_at ASC LIMIT 5`, [ctx.tenantId])).rows;
    }
    const funnelMap: Record<string, number> = {};
    for (const r of funnelRows) funnelMap[r.stage] = r.c;
    const funnel = [
      { stage: 'applied', label: '已投递', count: funnelMap.applied ?? 0 },
      { stage: 'screening', label: '筛选中', count: funnelMap.screening ?? 0 },
      { stage: 'interview', label: '面试中', count: funnelMap.interview ?? 0 },
      { stage: 'offer', label: 'Offer 中', count: funnelMap.offer ?? 0 },
      { stage: 'hired', label: '已录用', count: hiredCount },
    ];

    // 部门人数分布（按一级中心聚合）
    const units = (await db.query(`SELECT id, name, parent_id, depth FROM org_units WHERE tenant_id=$1`, [ctx.tenantId])).rows;
    const unitMap = new Map(units.map((u) => [u.id, u]));
    const empUnits = (await db.query(`SELECT e.current_org_unit_id AS unit_id, count(*)::int AS c FROM employees e WHERE e.tenant_id=$1 AND e.status <> 'terminated' AND ${scope} GROUP BY e.current_org_unit_id`, empParams)).rows;
    const deptMap = new Map<string, number>();
    for (const r of empUnits) {
      let u: any = unitMap.get(r.unit_id);
      while (u && u.depth > 1) u = unitMap.get(u.parent_id);
      const name = u?.name ?? '未分配';
      deptMap.set(name, (deptMap.get(name) ?? 0) + r.c);
    }
    const deptDistribution = Array.from(deptMap.entries()).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);

    // 近 6 个月入职趋势
    const now = new Date();
    const months: Array<{ key: string; label: string }> = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      months.push({ key: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`, label: `${d.getUTCMonth() + 1}月` });
    }
    const trendStart = `${months[0].key}-01`;
    const trendParams = [...empParams, trendStart];
    const trendRows = (await db.query(
      `SELECT to_char(e.hire_date, 'YYYY-MM') AS m, count(*)::int AS c FROM employees e
       WHERE e.tenant_id=$1 AND ${scope} AND e.hire_date >= $${trendParams.length} GROUP BY 1`, trendParams)).rows;
    const trendMap = new Map(trendRows.map((r) => [r.m, r.c]));
    const hireTrend = months.map((m) => ({ month: m.key, label: m.label, count: trendMap.get(m.key) ?? 0 }));

    const recentHires = (await db.query(
      `SELECT e.id, e.name, e.avatar_color, e.hire_date, e.status, o.name AS org_name, p.name AS position_name
       FROM employees e LEFT JOIN org_units o ON o.id=e.current_org_unit_id LEFT JOIN positions p ON p.id=e.current_position_id
       WHERE e.tenant_id=$1 AND ${scope} ORDER BY e.hire_date DESC, e.created_at DESC LIMIT 5`, empParams)).rows;

    const probationRows = (await db.query(
      `SELECT e.id, e.name, e.avatar_color, e.hire_date, o.name AS org_name FROM employees e LEFT JOIN org_units o ON o.id=e.current_org_unit_id
       WHERE e.tenant_id=$1 AND e.status='probation' AND ${scope} ORDER BY e.hire_date ASC`, empParams)).rows;
    const t0 = today();
    const probation = probationRows.map((r) => {
      const due = addDays(toDateOnly(r.hire_date) ?? t0, 90);
      const daysLeft = Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${t0}T00:00:00Z`)) / 86400_000);
      return { ...r, due_date: due, days_left: daysLeft };
    }).sort((a, b) => a.days_left - b.days_left).slice(0, 5);

    const myTodos = (await db.query(
      `SELECT t.id AS task_id, t.step_name, t.created_at, i.id AS instance_id, i.title, i.entity_type, i.entity_id, i.summary, i.definition_code, i.current_step,
              (SELECT count(DISTINCT t2.step_index)::int FROM workflow_tasks t2 WHERE t2.instance_id=i.id) AS steps_total
       FROM workflow_tasks t JOIN workflow_instances i ON i.id=t.instance_id
       WHERE t.assignee_user_id=$1 AND t.status='pending' AND i.status='running' AND t.tenant_id=$2
       ORDER BY t.created_at DESC LIMIT 6`, [ctx.userId, ctx.tenantId])).rows;
    const unread = await db.one(`SELECT count(*)::int AS c FROM notifications WHERE tenant_id=$1 AND user_id=$2 AND read_at IS NULL`, [ctx.tenantId, ctx.userId]);
    const activity = (await db.query(`SELECT id, actor_name, action, entity_type, entity_id, summary, created_at FROM audit_logs WHERE tenant_id=$1 ORDER BY created_at DESC, id DESC LIMIT 8`, [ctx.tenantId])).rows;

    return {
      stats: { employees: empStats, recruiting: reqStats, candidates: candidateTotal, applications_hired: hiredCount, applications_rejected: rejectedCount, pending_offers: pendingOffers, onboarding_in_progress: onboardingInProgress, unread_notifications: unread?.c ?? 0 },
      funnel, dept_distribution: deptDistribution, hire_trend: hireTrend, recent_hires: recentHires, probation, my_todos: myTodos, upcoming_interviews: upcomingInterviews, activity,
    };
  });

  /* ------------------------------------------------------------------ 角色 */
  app.get('/api/roles', async (req) => {
    const ctx = req.ctx;
    if (!ctx.permissions.has('*') && !ctx.permissions.has('role:read') && !ctx.permissions.has('user:write')) requirePerm(ctx, 'role:read');
    const rows = (await db.query(
      `SELECT r.id, r.code, r.name, r.description, r.data_scope, r.permissions, r.is_system, r.created_at,
              (SELECT count(*)::int FROM user_roles ur WHERE ur.role_id=r.id) AS user_count
       FROM roles r WHERE r.tenant_id=$1 ORDER BY r.is_system DESC, r.created_at ASC`, [ctx.tenantId])).rows;
    return { items: rows.map((r) => ({ ...r, permissions: parseJson<string[]>(r.permissions, []) })) };
  });

  app.post('/api/roles', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'role:write');
    const body = parse(z.object({
      name: z.string().min(1).max(40), description: z.string().max(200).optional(),
      data_scope: z.enum(['all', 'org', 'self']),
      permissions: z.array(z.string()).default([]),
    }), req.body);
    const valid = new Set<string>([...ALL_PERMISSIONS, '*']);
    for (const p of body.permissions) if (!valid.has(p)) throw badRequest(`未知权限：${p}`);
    const perms = body.permissions.includes('*') ? ['*'] : Array.from(new Set(body.permissions));
    const code = `custom_${Math.random().toString(36).slice(2, 8)}`;
    const row = await db.one(`INSERT INTO roles (tenant_id, code, name, description, data_scope, permissions, is_system) VALUES ($1,$2,$3,$4,$5,$6::jsonb,false) RETURNING *`,
      [ctx.tenantId, code, body.name, body.description ?? '', body.data_scope, JSON.stringify(perms)]);
    await audit(db, ctx, { action: 'role.create', entityType: 'role', entityId: row.id, summary: `新建角色「${body.name}」`, detail: { permissions: perms, data_scope: body.data_scope } });
    return { ...row, permissions: perms, user_count: 0 };
  });

  app.patch('/api/roles/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'role:write');
    const { id } = req.params as any;
    const role = await db.one(`SELECT * FROM roles WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!role) throw notFound('角色');
    // 系统管理员角色固定拥有全部权限；其余内置角色（如 HR 负责人、招聘专员）允许管理员按需调整权限与数据范围。
    if (role.code === 'super_admin') throw badRequest('系统管理员角色拥有全部权限，不可修改');
    const body = parse(z.object({
      name: z.string().min(1).max(40).optional(), description: z.string().max(200).optional(),
      data_scope: z.enum(['all', 'org', 'self']).optional(), permissions: z.array(z.string()).optional(),
    }), req.body);
    let perms = parseJson<string[]>(role.permissions, []);
    if (body.permissions) {
      const valid = new Set<string>([...ALL_PERMISSIONS, '*']);
      for (const p of body.permissions) if (!valid.has(p)) throw badRequest(`未知权限：${p}`);
      perms = body.permissions.includes('*') ? ['*'] : Array.from(new Set(body.permissions));
    }
    const row = await db.one(`UPDATE roles SET name=$3, description=$4, data_scope=$5, permissions=$6::jsonb WHERE id=$1 AND tenant_id=$2 RETURNING *`,
      [id, ctx.tenantId, body.name ?? role.name, body.description ?? role.description, body.data_scope ?? role.data_scope, JSON.stringify(perms)]);
    await audit(db, ctx, { action: 'role.update', entityType: 'role', entityId: id, summary: `修改角色「${row.name}」`, detail: { permissions: perms, data_scope: row.data_scope } });
    return { ...row, permissions: perms };
  });

  app.delete('/api/roles/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'role:write');
    const { id } = req.params as any;
    const role = await db.one(`SELECT * FROM roles WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!role) throw notFound('角色');
    if (role.is_system) throw badRequest('系统预置角色不可删除');
    const used = await db.one(`SELECT count(*)::int AS c FROM user_roles WHERE role_id=$1`, [id]);
    if (used.c > 0) throw conflict(`该角色仍分配给 ${used.c} 个账号，请先调整后再删除`);
    await db.query(`DELETE FROM roles WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    await audit(db, ctx, { action: 'role.delete', entityType: 'role', entityId: id, summary: `删除角色「${role.name}」` });
    return { ok: true };
  });

  /* ------------------------------------------------------------------ 账号 */
  app.get('/api/users', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'user:read');
    const q = req.query as any; const { page, pageSize, offset } = paging(q);
    const params: any[] = [ctx.tenantId];
    let where = 'u.tenant_id=$1';
    if (q.q) { params.push(`%${q.q}%`); where += ` AND (u.name ILIKE $${params.length} OR u.email ILIKE $${params.length})`; }
    if (q.status) { params.push(q.status); where += ` AND u.status=$${params.length}`; }
    const total = (await db.one(`SELECT count(*)::int AS c FROM users u WHERE ${where}`, params))!.c;
    params.push(pageSize, offset);
    const rows = (await db.query(
      `SELECT u.id, u.name, u.email, u.title, u.phone, u.status, u.last_login_at, u.created_at, e.id AS employee_id, e.employee_no,
              COALESCE((SELECT string_agg(r.name, '、' ORDER BY r.created_at) FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=u.id), '') AS role_names,
              COALESCE((SELECT array_agg(ur.role_id) FROM user_roles ur WHERE ur.user_id=u.id), ARRAY[]::uuid[]) AS role_ids
       FROM users u LEFT JOIN employees e ON e.user_id=u.id WHERE ${where} ORDER BY u.created_at ASC LIMIT $${params.length - 1} OFFSET $${params.length}`, params)).rows;
    return { items: rows, total, page, pageSize };
  });

  const userCreateSchema = z.object({
    name: z.string().min(1).max(40), email: z.string().email('邮箱格式不正确'), password: z.string().min(8, '密码至少 8 位').optional(),
    title: z.string().max(60).nullable().optional(), phone: z.string().max(30).nullable().optional(),
    roleIds: z.array(z.string()).min(1, '至少选择一个角色'), employeeId: z.string().optional().nullable(), status: z.enum(['active', 'disabled']).default('active'),
  });

  app.post('/api/users', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'user:write');
    const body = parse(userCreateSchema, req.body);
    const email = body.email.trim().toLowerCase();
    const exists = await db.one(`SELECT id FROM users WHERE tenant_id=$1 AND lower(email)=$2`, [ctx.tenantId, email]);
    if (exists) throw conflict('该邮箱已存在账号');
    const roles = await db.query(`SELECT id, name FROM roles WHERE tenant_id=$1 AND id = ANY($2::uuid[])`, [ctx.tenantId, body.roleIds]);
    if (roles.rows.length !== new Set(body.roleIds).size) throw badRequest('包含无效的角色');
    if (body.employeeId) {
      const emp = await db.one(`SELECT id, user_id, name FROM employees WHERE id=$1 AND tenant_id=$2`, [body.employeeId, ctx.tenantId]);
      if (!emp) throw badRequest('关联的员工不存在');
      if (emp.user_id) throw conflict('该员工已绑定其他账号');
    }
    const pwd = body.password ?? 'Beichen@2026';
    const created = await db.one(
      `INSERT INTO users (tenant_id, email, password_hash, name, title, phone, status) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, name, email, title, status`,
      [ctx.tenantId, email, hashPassword(pwd), body.name, body.title ?? null, body.phone ?? null, body.status]);
    for (const rid of new Set(body.roleIds)) await db.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1,$2)`, [created.id, rid]);
    if (body.employeeId) await db.query(`UPDATE employees SET user_id=$2, updated_at=now() WHERE id=$1`, [body.employeeId, created.id]);
    await audit(db, ctx, { action: 'user.create', entityType: 'user', entityId: created.id, summary: `新建账号「${body.name}」（${email}）`, detail: { roles: roles.rows.map((r) => r.name) } });
    return created;
  });

  app.patch('/api/users/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'user:write');
    const { id } = req.params as any;
    const user = await db.one(`SELECT * FROM users WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!user) throw notFound('账号');
    const body = parse(z.object({
      name: z.string().min(1).max(40).optional(), title: z.string().max(60).optional().nullable(), phone: z.string().max(30).optional().nullable(),
      status: z.enum(['active', 'disabled']).optional(), roleIds: z.array(z.string()).min(1).optional(), password: z.string().min(8, '密码至少 8 位').optional(),
      employeeId: z.string().optional().nullable(),
    }), req.body);
    if (id === ctx.userId && (body.status === 'disabled' || body.roleIds)) throw badRequest('不能停用自己的账号或修改自己的角色');
    if (body.status === 'disabled' && user.status === 'active') {
      // 保证租户至少保留一名可用的超级管理员
      const admins = await db.one(
        `SELECT count(DISTINCT u.id)::int AS c FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id
         WHERE u.tenant_id=$1 AND u.status='active' AND r.code='super_admin' AND u.id <> $2`, [ctx.tenantId, id]);
      const isAdmin = await db.one(`SELECT count(*)::int AS c FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=$1 AND r.code='super_admin'`, [id]);
      if (isAdmin.c > 0 && admins.c === 0) throw badRequest('至少需要保留一名可用的系统管理员');
    }
    if (body.roleIds) {
      const roles = await db.query(`SELECT id FROM roles WHERE tenant_id=$1 AND id = ANY($2::uuid[])`, [ctx.tenantId, body.roleIds]);
      if (roles.rows.length !== new Set(body.roleIds).size) throw badRequest('包含无效的角色');
    }
    await db.query(`UPDATE users SET name=$3, title=$4, phone=$5, status=$6, updated_at=now() WHERE id=$1 AND tenant_id=$2`,
      [id, ctx.tenantId, body.name ?? user.name, body.title !== undefined ? body.title : user.title, body.phone !== undefined ? body.phone : user.phone, body.status ?? user.status]);
    if (body.roleIds) {
      await db.query(`DELETE FROM user_roles WHERE user_id=$1`, [id]);
      for (const rid of new Set(body.roleIds)) await db.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1,$2)`, [id, rid]);
    }
    if (body.password) {
      await db.query(`UPDATE users SET password_hash=$2, updated_at=now() WHERE id=$1`, [id, hashPassword(body.password)]);
      await db.query(`DELETE FROM sessions WHERE user_id=$1`, [id]);
    }
    if (body.status === 'disabled') await db.query(`DELETE FROM sessions WHERE user_id=$1`, [id]);
    if (body.employeeId !== undefined) {
      await db.query(`UPDATE employees SET user_id=NULL, updated_at=now() WHERE tenant_id=$1 AND user_id=$2`, [ctx.tenantId, id]);
      if (body.employeeId) {
        const emp = await db.one(`SELECT id, user_id FROM employees WHERE id=$1 AND tenant_id=$2`, [body.employeeId, ctx.tenantId]);
        if (!emp) throw badRequest('关联的员工不存在');
        if (emp.user_id && emp.user_id !== id) throw conflict('该员工已绑定其他账号');
        await db.query(`UPDATE employees SET user_id=$2, updated_at=now() WHERE id=$1`, [body.employeeId, id]);
      }
    }
    await audit(db, ctx, { action: 'user.update', entityType: 'user', entityId: id, summary: `修改账号「${body.name ?? user.name}」${body.status === 'disabled' ? '（已停用）' : ''}${body.password ? '，并重置了密码' : ''}` });
    return { ok: true };
  });

  /* ------------------------------------------------------------------ 自定义字段 */
  app.get('/api/custom-fields', async (req) => {
    const ctx = req.ctx;
    const q = req.query as any;
    const params: any[] = [ctx.tenantId]; let where = 'tenant_id=$1';
    if (q.entityType) { params.push(q.entityType); where += ` AND entity_type=$${params.length}`; }
    if (q.active === '1') where += ` AND is_active=true`;
    const rows = (await db.query(`SELECT * FROM custom_fields WHERE ${where} ORDER BY entity_type, sort_order, created_at`, params)).rows;
    return { items: rows.map((r) => ({ ...r, options: parseJson<string[]>(r.options, []) })) };
  });

  const fieldSchema = z.object({
    entity_type: z.enum(['employee', 'candidate', 'job_requisition']),
    key: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/, '字段标识需为小写字母开头的 2-31 位小写字母/数字/下划线'),
    label: z.string().min(1).max(30), field_type: z.enum(['text', 'textarea', 'number', 'date', 'select', 'boolean']),
    options: z.array(z.string().min(1).max(30)).default([]), required: z.boolean().default(false), sort_order: z.number().int().default(0), is_active: z.boolean().default(true),
  });

  app.post('/api/custom-fields', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'custom_field:write');
    const body = parse(fieldSchema, req.body);
    if (body.field_type === 'select' && body.options.length === 0) throw badRequest('下拉选项字段至少需要一个选项');
    const dup = await db.one(`SELECT id FROM custom_fields WHERE tenant_id=$1 AND entity_type=$2 AND key=$3`, [ctx.tenantId, body.entity_type, body.key]);
    if (dup) throw conflict(`字段标识「${body.key}」已存在`);
    const row = await db.one(
      `INSERT INTO custom_fields (tenant_id, entity_type, key, label, field_type, options, required, sort_order, is_active) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9) RETURNING *`,
      [ctx.tenantId, body.entity_type, body.key, body.label, body.field_type, JSON.stringify(body.options), body.required, body.sort_order, body.is_active]);
    await audit(db, ctx, { action: 'custom_field.create', entityType: 'custom_field', entityId: row.id, summary: `新建自定义字段「${body.label}」` });
    return { ...row, options: body.options };
  });

  app.patch('/api/custom-fields/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'custom_field:write');
    const { id } = req.params as any;
    const field = await db.one(`SELECT * FROM custom_fields WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!field) throw notFound('自定义字段');
    const body = parse(z.object({
      label: z.string().min(1).max(30).optional(), options: z.array(z.string().min(1).max(30)).optional(),
      required: z.boolean().optional(), sort_order: z.number().int().optional(), is_active: z.boolean().optional(),
    }), req.body);
    const options = body.options ?? parseJson<string[]>(field.options, []);
    if (field.field_type === 'select' && options.length === 0) throw badRequest('下拉选项字段至少需要一个选项');
    const row = await db.one(`UPDATE custom_fields SET label=$3, options=$4::jsonb, required=$5, sort_order=$6, is_active=$7 WHERE id=$1 AND tenant_id=$2 RETURNING *`,
      [id, ctx.tenantId, body.label ?? field.label, JSON.stringify(options), body.required ?? field.required, body.sort_order ?? field.sort_order, body.is_active ?? field.is_active]);
    await audit(db, ctx, { action: 'custom_field.update', entityType: 'custom_field', entityId: id, summary: `修改自定义字段「${row.label}」` });
    return { ...row, options };
  });

  app.delete('/api/custom-fields/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'custom_field:write');
    const { id } = req.params as any;
    const field = await db.one(`SELECT * FROM custom_fields WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!field) throw notFound('自定义字段');
    await db.query(`DELETE FROM custom_fields WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    await audit(db, ctx, { action: 'custom_field.delete', entityType: 'custom_field', entityId: id, summary: `删除自定义字段「${field.label}」` });
    return { ok: true };
  });

  /* ------------------------------------------------------------------ 审计日志 */
  app.get('/api/audit-logs', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'audit:read');
    const q = req.query as any; const { page, pageSize, offset } = paging(q);
    const params: any[] = [ctx.tenantId]; let where = 'tenant_id=$1';
    if (q.q) { params.push(`%${q.q}%`); where += ` AND (summary ILIKE $${params.length} OR actor_name ILIKE $${params.length} OR entity_type ILIKE $${params.length})`; }
    if (q.action) { params.push(q.action); where += ` AND action=$${params.length}`; }
    if (q.entityType) { params.push(q.entityType); where += ` AND entity_type=$${params.length}`; }
    if (q.from) { params.push(q.from); where += ` AND created_at >= $${params.length}::date`; }
    if (q.to) { params.push(q.to); where += ` AND created_at < ($${params.length}::date + interval '1 day')`; }
    const total = (await db.one(`SELECT count(*)::int AS c FROM audit_logs WHERE ${where}`, params))!.c;
    params.push(pageSize, offset);
    const rows = (await db.query(`SELECT id, actor_id, actor_name, action, entity_type, entity_id, summary, detail, created_at FROM audit_logs WHERE ${where} ORDER BY id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params)).rows;
    return { items: rows.map((r) => ({ ...r, detail: parseJson(r.detail, {}) })), total, page, pageSize };
  });

  /* ------------------------------------------------------------------ 通知 */
  app.get('/api/notifications', async (req) => {
    const ctx = req.ctx;
    const q = req.query as any;
    const params: any[] = [ctx.tenantId, ctx.userId];
    let where = 'tenant_id=$1 AND user_id=$2';
    if (q.unread === '1') where += ' AND read_at IS NULL';
    const rows = (await db.query(`SELECT id, type, title, body, link, read_at, created_at FROM notifications WHERE ${where} ORDER BY id DESC LIMIT 40`, params)).rows;
    const unread = await db.one(`SELECT count(*)::int AS c FROM notifications WHERE tenant_id=$1 AND user_id=$2 AND read_at IS NULL`, [ctx.tenantId, ctx.userId]);
    return { items: rows, unread: unread?.c ?? 0 };
  });

  app.post('/api/notifications/read-all', async (req) => {
    const ctx = req.ctx;
    await db.query(`UPDATE notifications SET read_at=now() WHERE tenant_id=$1 AND user_id=$2 AND read_at IS NULL`, [ctx.tenantId, ctx.userId]);
    return { ok: true };
  });

  app.post('/api/notifications/:id/read', async (req) => {
    const ctx = req.ctx; const { id } = req.params as any;
    await db.query(`UPDATE notifications SET read_at=now() WHERE id=$1 AND tenant_id=$2 AND user_id=$3 AND read_at IS NULL`, [id, ctx.tenantId, ctx.userId]);
    return { ok: true };
  });
}
