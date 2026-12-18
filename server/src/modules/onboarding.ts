import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/driver.js';
import { audit, badRequest, nextDocNo, notFound, notify, parseJson, requirePerm, toDateOnly, today } from '../lib/util.js';
import { parse, paging } from '../lib/validation.js';
import { createDefaultTasks, onboardingProgress } from '../lib/onboarding.js';
import { nextEmployeeNo } from './employees.js';

const nn = (v: any) => (v === '' || v === undefined ? null : v);
const optStr = (max: number) => z.preprocess(nn, z.string().max(max).nullable().optional());
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD');
const optDate = z.preprocess(nn, dateStr.nullable().optional());

export async function onboardingRoutes(app: FastifyInstance, db: Db): Promise<void> {
  app.get('/api/onboarding/cases', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'onboarding:read');
    const q = req.query as any; const { page, pageSize, offset } = paging(q);
    const params: any[] = [ctx.tenantId]; let where = 'c.tenant_id=$1';
    if (q.status && q.status !== 'all') { params.push(q.status); where += ` AND c.status=$${params.length}`; }
    if (q.q) { params.push(`%${String(q.q).trim()}%`); where += ` AND (c.name ILIKE $${params.length} OR c.case_no ILIKE $${params.length} OR c.job_title ILIKE $${params.length})`; }
    const total = (await db.one(`SELECT count(*)::int AS c FROM onboarding_cases c WHERE ${where}`, params))!.c;
    const p2 = [...params, pageSize, offset];
    const items = (await db.query(
      `SELECT c.*, cand.avatar_color, cand.current_title, cand.current_company, og.name AS org_name, og.path AS org_path, pos.name AS position_name, m.name AS manager_name, m.avatar_color AS manager_color, m.user_id AS manager_user_id,
              o.offer_no, o.annual_salary, o.salary_monthly, o.employment_type, o.location AS offer_location,
              (SELECT count(*)::int FROM onboarding_tasks t WHERE t.case_id=c.id) AS task_total,
              (SELECT count(*)::int FROM onboarding_tasks t WHERE t.case_id=c.id AND t.status='done') AS task_done,
              e.employee_no, e.id AS linked_employee_id
       FROM onboarding_cases c LEFT JOIN candidates cand ON cand.id=c.candidate_id LEFT JOIN org_units og ON og.id=c.org_unit_id LEFT JOIN positions pos ON pos.id=c.position_id LEFT JOIN employees m ON m.id=c.manager_id
       LEFT JOIN offers o ON o.id=c.offer_id LEFT JOIN employees e ON e.id=c.employee_id WHERE ${where} ORDER BY (c.status='completed') ASC, c.planned_hire_date ASC, c.created_at DESC LIMIT $${p2.length - 1} OFFSET $${p2.length}`, p2)).rows.map((r) => ({ ...r, task_total: r.task_total, task_done: r.task_done, progress: r.task_total ? Math.round((r.task_done / r.task_total) * 100) : 0 }));
    const counts: Record<string, number> = {};
    for (const row of (await db.query(`SELECT status, count(*)::int AS c FROM onboarding_cases WHERE tenant_id=$1 GROUP BY status`, [ctx.tenantId])).rows) counts[row.status] = row.c;
    return { items, total, page, pageSize, counts };
  });

  app.get('/api/onboarding/cases/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'onboarding:read');
    const { id } = req.params as any;
    const c = await db.one(
      `SELECT c.*, cand.avatar_color, cand.current_title, cand.current_company, cand.gender AS cand_gender, cand.education AS cand_education, cand.school AS cand_school, cand.major AS cand_major, cand.resume_summary,
              og.name AS org_name, og.path AS org_path, pos.name AS position_name, m.name AS manager_name, m.avatar_color AS manager_color, m.user_id AS manager_user_id, m.employee_no AS manager_employee_no,
              o.offer_no, o.annual_salary, o.salary_monthly, o.salary_months, o.bonus_target, o.employment_type, o.grade, o.location AS offer_location, o.status AS offer_status, o.probation_months, o.planned_hire_date AS offer_hire_date,
              e.employee_no AS linked_employee_no
       FROM onboarding_cases c LEFT JOIN candidates cand ON cand.id=c.candidate_id LEFT JOIN org_units og ON og.id=c.org_unit_id LEFT JOIN positions pos ON pos.id=c.position_id LEFT JOIN employees m ON m.id=c.manager_id
       LEFT JOIN offers o ON o.id=c.offer_id LEFT JOIN employees e ON e.id=c.employee_id WHERE c.id=$1 AND c.tenant_id=$2`, [id, ctx.tenantId]);
    if (!c) throw notFound('入职流程');
    const tasks = (await db.query(`SELECT * FROM onboarding_tasks WHERE case_id=$1 AND tenant_id=$2 ORDER BY sort_order ASC, created_at ASC`, [id, ctx.tenantId])).rows;
    return { case: c, tasks, progress: onboardingProgress(tasks) };
  });

  app.post('/api/onboarding/cases', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'onboarding:write');
    const body = parse(z.object({
      name: z.string().min(1, '姓名不能为空').max(40), email: z.preprocess(nn, z.string().email('邮箱格式不正确').nullable().optional()), phone: optStr(30),
      position_id: z.string().uuid('请选择职位'), org_unit_id: z.string().uuid('请选择入职部门'), manager_id: z.preprocess(nn, z.string().uuid().nullable().optional()),
      job_title: optStr(80), planned_hire_date: dateStr,
    }), req.body);
    await validateCaseRefs(db, ctx.tenantId, body);
    const year = new Date().getFullYear();
    const caseNo = await nextDocNo(db, ctx.tenantId, 'onboarding_cases', 'case_no', `ONB-${year}`);
    const row = await db.tx(async (tx) => {
      const created = await tx.one(
        `INSERT INTO onboarding_cases (tenant_id, case_no, name, email, phone, position_id, org_unit_id, manager_id, job_title, planned_hire_date, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::date,'in_progress') RETURNING *`,
        [ctx.tenantId, caseNo, body.name, body.email ?? null, body.phone ?? null, body.position_id, body.org_unit_id, body.manager_id ?? null, body.job_title ?? null, body.planned_hire_date]);
      await createDefaultTasks(tx, ctx.tenantId, created.id, body.planned_hire_date);
      return created;
    });
    await audit(db, ctx, { action: 'onboarding.create', entityType: 'onboarding_case', entityId: row.id, summary: `手动创建入职流程 ${caseNo}：${body.name}，预计 ${body.planned_hire_date} 入职`, detail: { manual: true } });
    return row;
  });

  app.patch('/api/onboarding/cases/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'onboarding:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT * FROM onboarding_cases WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('入职流程');
    if (!['pending', 'in_progress'].includes(cur.status)) throw badRequest('该入职流程已结束，不能修改');
    const body = parse(z.object({
      name: z.string().min(1).max(40).optional(), email: z.preprocess(nn, z.string().email('邮箱格式不正确').nullable().optional()), phone: optStr(30),
      position_id: z.string().uuid().optional(), org_unit_id: z.string().uuid().optional(), manager_id: z.preprocess(nn, z.string().uuid().nullable().optional()),
      job_title: optStr(80), planned_hire_date: dateStr.optional(),
    }), req.body);
    const m = { ...cur, ...Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)) };
    await validateCaseRefs(db, ctx.tenantId, m);
    const row = await db.one(
      `UPDATE onboarding_cases SET name=$3, email=$4, phone=$5, position_id=$6, org_unit_id=$7, manager_id=$8, job_title=$9, planned_hire_date=$10::date, updated_at=now() WHERE id=$1 AND tenant_id=$2 RETURNING *`,
      [id, ctx.tenantId, m.name, m.email ?? null, m.phone ?? null, m.position_id, m.org_unit_id, m.manager_id ?? null, m.job_title ?? null, m.planned_hire_date]);
    await audit(db, ctx, { action: 'onboarding.update', entityType: 'onboarding_case', entityId: id, summary: `更新入职流程 ${cur.case_no}（${row.name}）的基本信息` });
    return row;
  });

  app.post('/api/onboarding/cases/:id/tasks', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'onboarding:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT * FROM onboarding_cases WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('入职流程');
    if (!['pending', 'in_progress'].includes(cur.status)) throw badRequest('该入职流程已结束，不能新增任务');
    const body = parse(z.object({ title: z.string().min(1, '任务名称不能为空').max(120), category: z.string().max(20).default('admin'), assignee_role: z.enum(['hr', 'candidate', 'it', 'manager', 'admin']).default('hr'), due_date: optDate }), req.body);
    const max = await db.one(`SELECT COALESCE(max(sort_order), -1)::int AS m FROM onboarding_tasks WHERE case_id=$1`, [id]);
    const row = await db.one(`INSERT INTO onboarding_tasks (tenant_id, case_id, title, category, assignee_role, due_date, sort_order) VALUES ($1,$2,$3,$4,$5,$6::date,$7) RETURNING *`,
      [ctx.tenantId, id, body.title, body.category, body.assignee_role, body.due_date ?? null, (max?.m ?? -1) + 1]);
    await audit(db, ctx, { action: 'onboarding.task_add', entityType: 'onboarding_case', entityId: id, summary: `为入职流程 ${cur.case_no}（${cur.name}）新增任务「${body.title}」`, detail: { task_id: row.id } });
    return row;
  });

  app.patch('/api/onboarding/tasks/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'onboarding:write');
    const { id } = req.params as any;
    const task = await db.one(`SELECT t.*, c.status AS case_status, c.case_no, c.name AS case_name FROM onboarding_tasks t JOIN onboarding_cases c ON c.id=t.case_id WHERE t.id=$1 AND t.tenant_id=$2`, [id, ctx.tenantId]);
    if (!task) throw notFound('入职任务');
    if (!['pending', 'in_progress'].includes(task.case_status)) throw badRequest('该入职流程已结束，不能再修改任务');
    const body = parse(z.object({ status: z.enum(['todo', 'done']).optional(), title: z.string().min(1).max(120).optional(), assignee_role: z.enum(['hr', 'candidate', 'it', 'manager', 'admin']).optional(), due_date: optDate }), req.body);
    const status = body.status ?? task.status;
    const completedAt = status === 'done' ? (task.status === 'done' ? task.completed_at : new Date().toISOString()) : null;
    const row = await db.one(`UPDATE onboarding_tasks SET status=$3, completed_at=$4, title=$5, assignee_role=$6, due_date=$7::date WHERE id=$1 AND tenant_id=$2 RETURNING *`,
      [id, ctx.tenantId, status, completedAt, body.title ?? task.title, body.assignee_role ?? task.assignee_role, body.due_date !== undefined ? body.due_date : task.due_date]);
    let summary = `更新入职任务「${row.title}」（${task.case_no} · ${task.case_name}）`;
    if (body.status && body.status !== task.status) summary = `${body.status === 'done' ? '完成' : '重新打开'}入职任务「${row.title}」（${task.case_no} · ${task.case_name}）`;
    await audit(db, ctx, { action: body.status && body.status !== task.status ? (body.status === 'done' ? 'onboarding.task_done' : 'onboarding.task_reopen') : 'onboarding.task_update', entityType: 'onboarding_case', entityId: task.case_id, summary, detail: { task_id: id, status } });
    return row;
  });

  app.delete('/api/onboarding/tasks/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'onboarding:write');
    const { id } = req.params as any;
    const task = await db.one(`SELECT t.*, c.status AS case_status, c.case_no, c.name AS case_name FROM onboarding_tasks t JOIN onboarding_cases c ON c.id=t.case_id WHERE t.id=$1 AND t.tenant_id=$2`, [id, ctx.tenantId]);
    if (!task) throw notFound('入职任务');
    if (!['pending', 'in_progress'].includes(task.case_status)) throw badRequest('该入职流程已结束，不能删除任务');
    await db.query(`DELETE FROM onboarding_tasks WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    await audit(db, ctx, { action: 'onboarding.task_delete', entityType: 'onboarding_case', entityId: task.case_id, summary: `删除入职任务「${task.title}」（${task.case_no} · ${task.case_name}）` });
    return { ok: true };
  });

  app.post('/api/onboarding/cases/:id/complete', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'onboarding:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT c.*, og.name AS org_name, pos.name AS position_name FROM onboarding_cases c LEFT JOIN org_units og ON og.id=c.org_unit_id LEFT JOIN positions pos ON pos.id=c.position_id WHERE c.id=$1 AND c.tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('入职流程');
    if (cur.status === 'completed') throw badRequest('该候选人已完成入职，无需重复办理');
    if (cur.status === 'cancelled') throw badRequest('该入职流程已取消，不能办理入职');
    if (cur.employee_id) throw badRequest('该入职流程已关联员工档案，无需重复办理');
    if (!cur.org_unit_id || !cur.position_id) throw badRequest('入职流程缺少部门或职位信息，请先补充完整');
    const pending = await db.one(`SELECT count(*)::int AS c FROM onboarding_tasks WHERE case_id=$1 AND status='todo'`, [id]);
    if ((pending?.c ?? 0) > 0) throw badRequest(`还有 ${pending!.c} 项入职任务未完成，请全部完成后再生效入职`);
    const cand = cur.candidate_id ? await db.one(`SELECT * FROM candidates WHERE id=$1 AND tenant_id=$2`, [cur.candidate_id, ctx.tenantId]) : null;
    const offer = cur.offer_id ? await db.one(`SELECT * FROM offers WHERE id=$1 AND tenant_id=$2`, [cur.offer_id, ctx.tenantId]) : null;
    const hireDate = toDateOnly(cur.planned_hire_date) ?? today();
    const daysSince = Math.floor((Date.now() - new Date(`${hireDate}T00:00:00`).getTime()) / 86400000);
    const empStatus = daysSince > 90 ? 'active' : 'probation';
    const result = await db.tx(async (tx) => {
      const empNo = await nextEmployeeNo(tx, ctx.tenantId);
      const emp = await tx.one(
        `INSERT INTO employees (tenant_id, employee_no, name, gender, phone, email, education, school, major, hire_date, employment_type, status, work_location, avatar_color, current_org_unit_id, current_position_id, current_manager_id, grade, user_id, custom)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::date,$11,$12,$13,$14,$15,$16,$17,$18,NULL,'{}'::jsonb) RETURNING *`,
        [ctx.tenantId, empNo, cur.name, cand?.gender ?? null, cur.phone ?? cand?.phone ?? null, cur.email ?? cand?.email ?? null, cand?.education ?? null, cand?.school ?? null, cand?.major ?? null,
          hireDate, offer?.employment_type ?? 'full_time', empStatus, offer?.location ?? null, cand?.avatar_color ?? null, cur.org_unit_id, cur.position_id, cur.manager_id ?? null, offer?.grade ?? null]);
      await tx.query(
        `INSERT INTO employee_assignments (tenant_id, employee_id, org_unit_id, position_id, manager_id, job_title, grade, employment_type, effective_from, change_type, change_reason, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::date,'hire',$10,$11)`,
        [ctx.tenantId, emp.id, cur.org_unit_id, cur.position_id, cur.manager_id ?? null, cur.job_title ?? cur.position_name ?? offer?.job_title ?? null, offer?.grade ?? null, offer?.employment_type ?? 'full_time', hireDate, `入职（${cur.case_no}）`, ctx.userId]);
      await tx.query(
        `INSERT INTO employee_events (tenant_id, employee_id, event_type, title, description, effective_date, payload, actor_id) VALUES ($1,$2,'hire','入职',$3,$4::date,$5::jsonb,$6)`,
        [ctx.tenantId, emp.id, `通过入职流程 ${cur.case_no} 办理入职${offer?.offer_no ? '（Offer ' + offer.offer_no + '）' : ''}`, hireDate, JSON.stringify({ onboarding_case_id: id, offer_id: offer?.id ?? null, source: offer ? 'offer' : 'manual' }), ctx.userId]);
      await tx.query(`UPDATE onboarding_cases SET employee_id=$2, status='completed', completed_at=now(), updated_at=now() WHERE id=$1`, [id, emp.id]);
      await audit(tx, ctx, { action: 'employee.hire', entityType: 'employee', entityId: emp.id, summary: `新员工入职：${emp.name}（${empNo}）· ${cur.org_name ?? ''} / ${cur.job_title ?? cur.position_name ?? ''}`, detail: { onboarding_case_id: id, offer_id: offer?.id ?? null, hire_date: hireDate } });
      await audit(tx, ctx, { action: 'onboarding.complete', entityType: 'onboarding_case', entityId: id, summary: `「${cur.name}」完成入职报到（${cur.case_no}），已生成员工档案 ${empNo}`, detail: { employee_id: emp.id, employee_no: empNo } });
      return emp;
    });
    if (cur.manager_id) {
      const mgr = await db.one(`SELECT user_id, name FROM employees WHERE id=$1`, [cur.manager_id]);
      if (mgr?.user_id && mgr.user_id !== ctx.userId) await notify(db, ctx.tenantId, mgr.user_id, { type: 'success', title: `新员工入职：${result.name}`, body: `${result.name} 已正式入职「${cur.job_title ?? cur.position_name ?? ''}」，员工编号 ${result.employee_no}，请做好团队融入与试用期安排`, link: `/employees/${result.id}` });
    }
    return { ok: true, employee_id: result.id, employee_no: result.employee_no, case_no: cur.case_no, status: 'completed' };
  });

  app.post('/api/onboarding/cases/:id/cancel', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'onboarding:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT * FROM onboarding_cases WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('入职流程');
    if (!['pending', 'in_progress'].includes(cur.status)) throw badRequest('仅待启动或办理中的入职流程可以取消');
    await db.query(`UPDATE onboarding_cases SET status='cancelled', updated_at=now() WHERE id=$1`, [id]);
    await audit(db, ctx, { action: 'onboarding.cancel', entityType: 'onboarding_case', entityId: id, summary: `取消入职流程 ${cur.case_no}（${cur.name}）` });
    return { ok: true, status: 'cancelled' };
  });
}

async function validateCaseRefs(db: Db, tenantId: string, body: any): Promise<void> {
  if (body.org_unit_id) { const o = await db.one(`SELECT id FROM org_units WHERE id=$1 AND tenant_id=$2`, [body.org_unit_id, tenantId]); if (!o) throw badRequest('所选入职部门不存在'); }
  if (body.position_id) { const p = await db.one(`SELECT id FROM positions WHERE id=$1 AND tenant_id=$2`, [body.position_id, tenantId]); if (!p) throw badRequest('所选职位不存在'); }
  if (body.manager_id) { const m = await db.one(`SELECT id FROM employees WHERE id=$1 AND tenant_id=$2 AND status <> 'terminated'`, [body.manager_id, tenantId]); if (!m) throw badRequest('所选直属上级不存在或已离职'); }
  if (!body.position_id) throw badRequest('请选择职位');
  if (!body.org_unit_id) throw badRequest('请选择入职部门');
}
