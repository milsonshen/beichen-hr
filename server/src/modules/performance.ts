import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/driver.js';
import { audit, badRequest, conflict, employeeScope, forbidden, notFound, notify, requirePerm, toDateOnly } from '../lib/util.js';
import { parse } from '../lib/validation.js';
import { round2 } from '../lib/p2.js';

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD');
const categories = ['growth', 'customer', 'efficiency', 'innovation', 'team'] as const;
const confidences = ['on_track', 'at_risk', 'off_track'] as const;
const num = z.coerce.number().finite();
const canManage = (ctx: any) => ctx.permissions.has('*') || ctx.permissions.has('performance:manage');

/** 关键结果达成率：支持增长型与下降型指标（如成本降低）。 */
export function krAttainment(start: number, target: number, current: number): number {
  if (target === start) return current >= target ? 100 : 0;
  const pct = ((current - start) / (target - start)) * 100;
  return round2(Math.max(0, Math.min(130, pct)));
}

export async function recomputeObjective(db: Db, tenantId: string, objectiveId: string): Promise<number> {
  const krs = (await db.query<any>(`SELECT * FROM okr_key_results WHERE tenant_id=$1 AND objective_id=$2 ORDER BY sort_order`, [tenantId, objectiveId])).rows;
  let weighted = 0; let weights = 0;
  for (const k of krs) {
    const w = Math.max(0, Number(k.weight) || 0);
    weighted += krAttainment(Number(k.metric_start), Number(k.metric_target), Number(k.current_value)) * w;
    weights += w;
  }
  const progress = krs.length ? (weights > 0 ? round2(weighted / weights) : round2(weighted / krs.length)) : 0;
  await db.query(`UPDATE okr_objectives SET progress=$3, updated_at=now() WHERE id=$1 AND tenant_id=$2`, [objectiveId, tenantId, progress]);
  return progress;
}

async function objectiveOwner(db: Db, tenantId: string, objectiveId: string) {
  return db.one<any>(
    `SELECT o.*, e.user_id, e.name AS owner_name, e.current_manager_id FROM okr_objectives o JOIN employees e ON e.id=o.employee_id WHERE o.id=$1 AND o.tenant_id=$2`,
    [objectiveId, tenantId],
  );
}

function assertCanEdit(ctx: any, obj: any, leave = false) {
  if (canManage(ctx)) return;
  if (ctx.employeeId && obj.employee_id === ctx.employeeId) return;
  throw forbidden(leave ? '只能修改或删除本人目标下的关键结果' : '只能修改或删除本人的目标');
}

export async function performanceRoutes(app: FastifyInstance, db: Db): Promise<void> {
  // ---------- 周期 ----------
  app.get('/api/performance/cycles', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'performance:read');
    const items = (await db.query<any>(
      `SELECT c.*, (SELECT count(*)::int FROM okr_objectives o WHERE o.cycle_id=c.id AND o.status<>'archived') AS objective_count
       FROM okr_cycles c WHERE c.tenant_id=$1 ORDER BY (c.status='active') DESC, c.start_date DESC`,
      [ctx.tenantId],
    )).rows.map((c) => ({ ...c, start_date: toDateOnly(c.start_date), end_date: toDateOnly(c.end_date), objective_count: Number(c.objective_count || 0) }));
    return { items, active_cycle: items.find((c) => c.status === 'active') ?? items[0] ?? null };
  });

  app.post('/api/performance/cycles', async (req) => {
    const ctx = req.ctx; if (!canManage(ctx)) throw forbidden('仅绩效管理员可以创建周期');
    const body = parse(z.object({
      name: z.string().trim().min(2, '周期名称至少 2 个字').max(60), period_type: z.enum(['quarter', 'half', 'year']).default('quarter'),
      start_date: dateStr, end_date: dateStr, description: z.string().trim().max(300).optional(),
    }), req.body);
    if (body.start_date > body.end_date) throw badRequest('VALIDATION_ERROR', '结束日期不能早于开始日期');
    const dup = await db.one<any>(`SELECT id FROM okr_cycles WHERE tenant_id=$1 AND name=$2`, [ctx.tenantId, body.name]);
    if (dup) throw conflict('同名周期已存在');
    const row = await db.one<any>(
      `INSERT INTO okr_cycles (tenant_id, name, period_type, start_date, end_date, status, description, created_by) VALUES ($1,$2,$3,$4::date,$5::date,'active',$6,$7) RETURNING *`,
      [ctx.tenantId, body.name, body.period_type, body.start_date, body.end_date, body.description || null, ctx.userId],
    );
    await audit(db, ctx, { action: 'performance.cycle_create', entityType: 'okr_cycle', entityId: row.id, summary: `创建绩效周期「${row.name}」` });
    return { ...row, start_date: body.start_date, end_date: body.end_date };
  });

  // ---------- 目标列表 ----------
  app.get('/api/performance/objectives', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'performance:read');
    const q = req.query as any;
    const params: any[] = [ctx.tenantId];
    let where = 'o.tenant_id=$1';
    if (q.cycle_id) { params.push(String(q.cycle_id)); where += ` AND o.cycle_id=$${params.length}`; }
    if (q.status && q.status !== 'all') { params.push(String(q.status)); where += ` AND o.status=$${params.length}`; }
    else where += ` AND o.status<>'archived'`;
    if (q.category && q.category !== 'all') { params.push(String(q.category)); where += ` AND o.category=$${params.length}`; }
    if (q.employee_id) { params.push(String(q.employee_id)); where += ` AND o.employee_id=$${params.length}`; }
    if (q.q) { params.push(`%${String(q.q).trim()}%`); where += ` AND (o.title ILIKE $${params.length} OR e.name ILIKE $${params.length})`; }
    const scope = String(q.scope || (consumerScope(ctx)));
    if (scope === 'mine') {
      if (!ctx.employeeId) return { items: [], summary: { total: 0, avg_progress: 0, on_track: 0, at_risk: 0, completed: 0 } };
      params.push(ctx.employeeId); where += ` AND o.employee_id=$${params.length}`;
    } else if (scope === 'team') {
      if (!canManage(ctx) && !ctx.permissions.has('performance:approve') && !ctx.permissions.has('*')) throw forbidden('当前账号没有查看团队目标的权限');
      where += ` AND ${employeeScope(ctx, 'e', params)}`;
    }
    const rows = (await db.query<any>(
      `SELECT o.*, e.name AS owner_name, e.employee_no, e.avatar_color, e.current_org_unit_id, e.current_manager_id, e.user_id AS owner_user_id,
         og.name AS org_name, p.name AS position_title, c.name AS cycle_name, c.status AS cycle_status,
         e.name AS employee_name
       FROM okr_objectives o JOIN employees e ON e.id=o.employee_id
       LEFT JOIN org_units og ON og.id=e.current_org_unit_id LEFT JOIN positions p ON p.id=e.current_position_id
       LEFT JOIN okr_cycles c ON c.id=o.cycle_id
       WHERE ${where} ORDER BY o.status='completed' ASC, o.progress DESC, o.created_at DESC`,
      params,
    )).rows;
    if (!rows.length) return { items: [], summary: { total: 0, avg_progress: 0, on_track: 0, at_risk: 0, completed: 0 } };
    const ids = rows.map((r) => r.id);
    const krs = (await db.query<any>(`SELECT * FROM okr_key_results WHERE tenant_id=$1 AND objective_id = ANY($2::uuid[]) ORDER BY sort_order, created_at`, [ctx.tenantId, ids])).rows;
    const krByObj = new Map<string, any[]>();
    for (const k of krs) {
      if (!krByObj.has(k.objective_id)) krByObj.set(k.objective_id, []);
      krByObj.get(k.objective_id)!.push(viewKr(k));
    }
    const items = rows.map((o) => ({
      ...o, progress: round2(Number(o.progress)), key_results: krByObj.get(o.id) ?? [],
      can_edit: canManage(ctx) || (!!ctx.employeeId && ctx.employeeId === o.employee_id),
    }));
    const total = items.length;
    const avg = total ? round2(items.reduce((s, o) => s + Number(o.progress), 0) / total) : 0;
    const summary = {
      total, avg_progress: avg,
      on_track: items.filter((o) => o.status !== 'completed' && Number(o.progress) >= 70).length,
      at_risk: items.filter((o) => o.status !== 'completed' && Number(o.progress) < 40).length,
      completed: items.filter((o) => o.status === 'completed').length,
    };
    return { items, summary };
  });

  // ---------- 创建目标 ----------
  app.post('/api/performance/objectives', async (req) => {
    const ctx = req.ctx; if (!canManage(ctx)) throw forbidden('仅绩效管理员可以创建目标');
    const krSchema = z.object({
      title: z.string().trim().min(2, '关键结果至少 2 个字').max(120),
      metric_start: num.default(0), metric_target: num, current_value: num.default(0), unit: z.string().trim().max(12).default('%'), weight: num.min(0).max(100).default(1),
    });
    const body = parse(z.object({
      cycle_id: z.string().uuid('请选择绩效周期'), employee_id: z.string().uuid().optional(), title: z.string().trim().min(2, '目标标题至少 2 个字').max(120),
      description: z.string().trim().max(500).optional(), category: z.enum(categories).default('growth'),
      aligned_to: z.string().uuid().nullable().optional(),
      key_results: z.array(krSchema).min(1, '至少添加一个关键结果').max(8, '最多添加 8 个关键结果'),
    }), req.body);
    const cycle = await db.one<any>(`SELECT * FROM okr_cycles WHERE id=$1 AND tenant_id=$2`, [body.cycle_id, ctx.tenantId]);
    if (!cycle) throw notFound('绩效周期');
    if (cycle.status === 'closed') throw conflict('该周期已关闭，不能新增目标');
    const employeeId = body.employee_id || ctx.employeeId;
    if (!employeeId) throw badRequest('NO_EMPLOYEE', '请指定目标负责人');
    const emp = await db.one<any>(`SELECT id, name, user_id FROM employees WHERE id=$1 AND tenant_id=$2`, [employeeId, ctx.tenantId]);
    if (!emp) throw notFound('员工');
    if (body.aligned_to) {
      const parent = await db.one<any>(`SELECT id FROM okr_objectives WHERE id=$1 AND tenant_id=$2`, [body.aligned_to, ctx.tenantId]);
      if (!parent) throw badRequest('VALIDATION_ERROR', '对齐的上级目标不存在');
    }
    const obj = await db.tx(async (tx) => {
      const created = await tx.one<any>(
        `INSERT INTO okr_objectives (tenant_id, cycle_id, employee_id, title, description, category, status, aligned_to, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,'active',$7,$8) RETURNING *`,
        [ctx.tenantId, body.cycle_id, employeeId, body.title, body.description || null, body.category, body.aligned_to || null, ctx.userId],
      );
      let i = 0;
      for (const k of body.key_results) {
        await tx.query(
          `INSERT INTO okr_key_results (tenant_id, objective_id, title, metric_start, metric_target, current_value, unit, weight, sort_order)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [ctx.tenantId, created.id, k.title, k.metric_start, k.metric_target, k.current_value, k.unit || '%', k.weight, i++],
        );
      }
      return created;
    });
    const progress = await recomputeObjective(db, ctx.tenantId, obj.id);
    if (emp.user_id && emp.user_id !== ctx.userId) {
      await notify(db, ctx.tenantId, emp.user_id, { type: 'performance', title: '你有一个新的目标', body: `「${body.title}」已加入 ${cycle.name}，共 ${body.key_results.length} 个关键结果`, link: '/performance' });
    }
    await audit(db, ctx, { action: 'performance.objective_create', entityType: 'okr_objective', entityId: obj.id, summary: `为 ${emp.name} 创建目标「${body.title}」` });
    return { ...obj, progress };
  });

  // ---------- 目标详情 / 编辑 / 删除 ----------
  app.get('/api/performance/objectives/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'performance:read');
    const { id } = req.params as any;
    const o: any = await db.one<any>(
      `SELECT o.*, e.name AS owner_name, e.employee_no, e.avatar_color, e.current_org_unit_id, e.current_manager_id, e.user_id AS owner_user_id,
         og.name AS org_name, p.name AS position_title, c.name AS cycle_name, c.start_date AS cycle_start, c.end_date AS cycle_end, c.status AS cycle_status, e.name AS employee_name
       FROM okr_objectives o JOIN employees e ON e.id=o.employee_id LEFT JOIN org_units og ON og.id=e.current_org_unit_id LEFT JOIN positions p ON p.id=e.current_position_id
       LEFT JOIN okr_cycles c ON c.id=o.cycle_id WHERE o.id=$1 AND o.tenant_id=$2`, [id, ctx.tenantId],
    );
    if (!o) throw notFound('目标');
    const krs = (await db.query<any>(`SELECT * FROM okr_key_results WHERE tenant_id=$1 AND objective_id=$2 ORDER BY sort_order, created_at`, [ctx.tenantId, id])).rows.map(viewKr);
    const checkins = (await db.query<any>(
      `SELECT ci.*, kr.title AS key_result_title FROM okr_checkins ci LEFT JOIN okr_key_results kr ON kr.id=ci.key_result_id
       WHERE ci.tenant_id=$1 AND ci.objective_id=$2 ORDER BY ci.created_at DESC LIMIT 30`, [ctx.tenantId, id],
    )).rows.map((c) => ({ ...c, previous_value: Number(c.previous_value), new_value: Number(c.new_value), created_at: c.created_at }));
    let aligned: any = null;
    if (o.aligned_to) aligned = await db.one<any>(`SELECT o.id, o.title, e.name AS owner_name FROM okr_objectives o JOIN employees e ON e.id=o.employee_id WHERE o.id=$1 AND o.tenant_id=$2`, [o.aligned_to, ctx.tenantId]);
    return {
      ...o, progress: round2(Number(o.progress)), cycle_start: toDateOnly(o.cycle_start), cycle_end: toDateOnly(o.cycle_end),
      key_results: krs, checkins, aligned_to_objective: aligned, can_edit: canManage(ctx) || (!!ctx.employeeId && ctx.employeeId === o.employee_id),
    };
  });

  app.patch('/api/performance/objectives/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'performance:read');
    const { id } = req.params as any;
    const obj = await objectiveOwner(db, ctx.tenantId, id);
    if (!obj) throw notFound('目标');
    assertCanEdit(ctx, obj);
    const body = parse(z.object({
      title: z.string().trim().min(2, '目标标题至少 2 个字').max(120).optional(), description: z.string().trim().max(500).nullable().optional(),
      category: z.enum(categories).optional(), status: z.enum(['active', 'completed', 'archived']).optional(), aligned_to: z.string().uuid().nullable().optional(),
    }), req.body);
    if (body.aligned_to) {
      if (body.aligned_to === id) throw badRequest('VALIDATION_ERROR', '目标不能对齐到自身');
      const parent = await db.one<any>(`SELECT id FROM okr_objectives WHERE id=$1 AND tenant_id=$2`, [body.aligned_to, ctx.tenantId]);
      if (!parent) throw badRequest('VALIDATION_ERROR', '对齐的上级目标不存在');
    }
    const row = await db.one<any>(
      `UPDATE okr_objectives SET
         title=COALESCE($3,title), description=CASE WHEN $4::boolean THEN $5 ELSE description END, category=COALESCE($6,category),
         status=COALESCE($7,status), aligned_to=CASE WHEN $8::boolean THEN $9::uuid ELSE aligned_to END, updated_at=now()
       WHERE id=$1 AND tenant_id=$2 RETURNING *`,
      [id, ctx.tenantId, body.title ?? null, body.description !== undefined, body.description ?? null, body.category ?? null, body.status ?? null, body.aligned_to !== undefined, body.aligned_to ?? null],
    );
    if (body.status === 'completed' || body.status === 'archived') await db.query(`UPDATE okr_objectives SET progress=100 WHERE id=$1 AND tenant_id=$2 AND $3='completed'`, [id, ctx.tenantId, body.status]);
    if (body.status === 'active' && obj.status === 'completed') { /* 重开时按关键结果重算，而非保留 100 */ await recomputeObjective(db, ctx.tenantId, id); }
    await audit(db, ctx, { action: 'performance.objective_update', entityType: 'okr_objective', entityId: id, summary: `更新目标「${row.title}」` });
    return row;
  });

  app.delete('/api/performance/objectives/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'performance:read');
    const { id } = req.params as any;
    const obj = await objectiveOwner(db, ctx.tenantId, id);
    if (!obj) throw notFound('目标');
    assertCanEdit(ctx, obj);
    await db.query(`UPDATE okr_objectives SET aligned_to=NULL WHERE aligned_to=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    await db.query(`DELETE FROM okr_objectives WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    await audit(db, ctx, { action: 'performance.objective_delete', entityType: 'okr_objective', entityId: id, summary: `删除目标「${obj.title}」` });
    return { ok: true };
  });

  // ---------- 关键结果 ----------
  app.post('/api/performance/objectives/:id/key-results', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'performance:read');
    const { id } = req.params as any;
    const obj = await objectiveOwner(db, ctx.tenantId, id);
    if (!obj) throw notFound('目标');
    assertCanEdit(ctx, obj);
    const body = parse(z.object({
      title: z.string().trim().min(2, '关键结果至少 2 个字').max(120), metric_start: num.default(0), metric_target: num, current_value: num.default(0),
      unit: z.string().trim().max(12).default('%'), weight: num.min(0).max(100).default(1),
    }), req.body);
    const max = await db.one<any>(`SELECT COALESCE(max(sort_order),-1)::int AS m FROM okr_key_results WHERE objective_id=$1`, [id]);
    const row = await db.one<any>(
      `INSERT INTO okr_key_results (tenant_id, objective_id, title, metric_start, metric_target, current_value, unit, weight, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [ctx.tenantId, id, body.title, body.metric_start, body.metric_target, body.current_value, body.unit || '%', body.weight, (max?.m ?? -1) + 1],
    );
    const progress = await recomputeObjective(db, ctx.tenantId, id);
    return { key_result: viewKr(row), progress };
  });

  app.patch('/api/performance/key-results/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'performance:read');
    const { id } = req.params as any;
    const kr = await db.one<any>(`SELECT * FROM okr_key_results WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!kr) throw notFound('关键结果');
    const obj = await objectiveOwner(db, ctx.tenantId, kr.objective_id);
    if (!obj) throw notFound('目标');
    assertCanEdit(ctx, obj, true);
    const body = parse(z.object({
      title: z.string().trim().min(2).max(120).optional(), metric_start: num.optional(), metric_target: num.optional(), current_value: num.optional(),
      unit: z.string().trim().max(12).optional(), weight: num.min(0).max(100).optional(),
    }), req.body);
    const row = await db.one<any>(
      `UPDATE okr_key_results SET title=COALESCE($3,title), metric_start=COALESCE($4,metric_start), metric_target=COALESCE($5,metric_target),
         current_value=COALESCE($6,current_value), unit=COALESCE($7,unit), weight=COALESCE($8,weight), updated_at=now() WHERE id=$1 AND tenant_id=$2 RETURNING *`,
      [id, ctx.tenantId, body.title ?? null, body.metric_start ?? null, body.metric_target ?? null, body.current_value ?? null, body.unit ?? null, body.weight ?? null],
    );
    const progress = await recomputeObjective(db, ctx.tenantId, kr.objective_id);
    return { key_result: viewKr(row), progress };
  });

  app.delete('/api/performance/key-results/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'performance:read');
    const { id } = req.params as any;
    const kr = await db.one<any>(`SELECT * FROM okr_key_results WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!kr) throw notFound('关键结果');
    const obj = await objectiveOwner(db, ctx.tenantId, kr.objective_id);
    if (!obj) throw notFound('目标');
    assertCanEdit(ctx, obj, true);
    await db.query(`DELETE FROM okr_key_results WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    const progress = await recomputeObjective(db, ctx.tenantId, kr.objective_id);
    return { ok: true, progress };
  });

  // ---------- 更新进度 & 置信度 check-in ----------
  app.post('/api/performance/key-results/:id/progress', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'performance:read');
    const { id } = req.params as any;
    const kr = await db.one<any>(`SELECT * FROM okr_key_results WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!kr) throw notFound('关键结果');
    const obj = await objectiveOwner(db, ctx.tenantId, kr.objective_id);
    if (!obj) throw notFound('目标');
    assertCanEdit(ctx, obj, true);
    if (obj.status === 'archived') throw conflict('已归档目标不能更新进度');
    const body = parse(z.object({ new_value: num, confidence: z.enum(confidences).default('on_track'), note: z.string().trim().max(300).optional() }), req.body);
    const previous = Number(kr.current_value);
    const result = await db.tx(async (tx) => {
      const updated = await tx.one<any>(`UPDATE okr_key_results SET current_value=$3, updated_at=now() WHERE id=$1 AND tenant_id=$2 RETURNING *`, [id, ctx.tenantId, body.new_value]);
      await tx.query(
        `INSERT INTO okr_checkins (tenant_id, key_result_id, objective_id, author_id, author_name, previous_value, new_value, confidence, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [ctx.tenantId, id, kr.objective_id, ctx.userId, ctx.userName, previous, body.new_value, body.confidence, body.note?.trim() || null],
      );
      return updated;
    });
    const progress = await recomputeObjective(db, ctx.tenantId, kr.objective_id);
    const objective = await db.one<any>(`SELECT * FROM okr_objectives WHERE id=$1`, [kr.objective_id]);
    if (obj.owner_user_id && obj.owner_user_id !== ctx.userId && canManage(ctx)) {
      await notify(db, ctx.tenantId, obj.owner_user_id, { type: 'performance', title: '目标进度已被更新', body: `${ctx.userName} 将「${kr.title}」更新为 ${body.new_value}${kr.unit}${body.note ? `：${body.note}` : ''}`, link: '/performance' });
    }
    if (progress >= 100 && objective && objective.status === 'active' && body.confidence === 'on_track') {
      // 目标全部关键结果达成后保持 active，由负责人确认完成，避免自动误关闭。
    }
    await audit(db, ctx, { action: 'performance.kr_progress', entityType: 'okr_key_result', entityId: id, summary: `${ctx.userName} 更新「${kr.title}」进度：${previous}${kr.unit} → ${body.new_value}${kr.unit}`, detail: { confidence: body.confidence, note: body.note || null } });
    return { key_result: viewKr(result), progress };
  });
}

function viewKr(k: any) {
  return {
    ...k, metric_start: Number(k.metric_start), metric_target: Number(k.metric_target), current_value: Number(k.current_value),
    weight: Number(k.weight), attainment: krAttainment(Number(k.metric_start), Number(k.metric_target), Number(k.current_value)),
  };
}

function consumerScope(ctx: any): 'mine' | 'team' | 'all' {
  if (canManage(ctx)) return 'all';
  if (ctx.permissions.has('performance:approve')) return 'team';
  return 'mine';
}
