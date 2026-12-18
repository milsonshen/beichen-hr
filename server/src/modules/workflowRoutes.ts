import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/driver.js';
import { audit, badRequest, conflict, notFound, parseJson, requirePerm } from '../lib/util.js';
import { parse, paging } from '../lib/validation.js';
import { actOnTask, addSignTask, getInstance, stepsSchema, transferTask, withdrawInstance } from '../lib/workflow.js';

const nn = (v: any) => (v === '' || v === undefined ? null : v);
const optStr = (max: number) => z.preprocess(nn, z.string().max(max).nullable().optional());
const ENTITY_LABEL: Record<string, string> = { requisition: '招聘需求', offer: 'Offer 审批', custom: '自定义' };

export async function workflowRoutes(app: FastifyInstance, db: Db): Promise<void> {
  /* ---------- 我的审批 ---------- */
  app.get('/api/approvals/todo', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'workflow:read');
    const items = (await db.query(
      `SELECT t.id AS task_id, t.instance_id, t.step_index, t.step_name, t.step_key, t.is_add_sign, t.created_at AS task_created_at,
              i.title, i.summary, i.definition_code, i.entity_type, i.entity_id, i.payload, i.status AS instance_status, i.created_at AS submitted_at, i.current_step,
              d.name AS definition_name, u.name AS applicant_name, u.title AS applicant_title, u.email AS applicant_email
       FROM workflow_tasks t JOIN workflow_instances i ON i.id=t.instance_id LEFT JOIN workflow_definitions d ON d.id=i.definition_id LEFT JOIN users u ON u.id=i.applicant_id
       WHERE t.tenant_id=$1 AND t.assignee_user_id=$2 AND t.status='pending' AND i.status='running' ORDER BY t.created_at ASC`, [ctx.tenantId, ctx.userId])).rows.map((r) => ({ ...r, payload: parseJson(r.payload, {}) }));
    return { items, total: items.length };
  });

  app.get('/api/approvals/done', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'workflow:read');
    const items = (await db.query(
      `SELECT t.id AS task_id, t.instance_id, t.step_name, t.status AS task_status, t.comment, t.acted_at, i.title, i.summary, i.definition_code, i.entity_type, i.entity_id, i.status AS instance_status, u.name AS applicant_name
       FROM workflow_tasks t JOIN workflow_instances i ON i.id=t.instance_id LEFT JOIN users u ON u.id=i.applicant_id
       WHERE t.tenant_id=$1 AND t.assignee_user_id=$2 AND t.status IN ('approved','rejected') AND t.acted_at IS NOT NULL ORDER BY t.acted_at DESC LIMIT 100`, [ctx.tenantId, ctx.userId])).rows;
    return { items, total: items.length };
  });

  app.get('/api/approvals/instances', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'workflow:read');
    const q = req.query as any; const { page, pageSize, offset } = paging(q);
    const params: any[] = [ctx.tenantId]; let where = 'i.tenant_id=$1';
    if (q.status && q.status !== 'all') { params.push(q.status); where += ` AND i.status=$${params.length}`; }
    if (q.definitionCode) { params.push(q.definitionCode); where += ` AND i.definition_code=$${params.length}`; }
    if (q.entityType) { params.push(q.entityType); where += ` AND i.entity_type=$${params.length}`; }
    if (q.mine === '1' || q.mine === 'true') { params.push(ctx.userId); where += ` AND i.applicant_id=$${params.length}`; }
    if (q.q) { params.push(`%${String(q.q).trim()}%`); where += ` AND (i.title ILIKE $${params.length} OR u.name ILIKE $${params.length} OR i.summary ILIKE $${params.length})`; }
    const total = (await db.one(`SELECT count(*)::int AS c FROM workflow_instances i LEFT JOIN users u ON u.id=i.applicant_id WHERE ${where}`, params))!.c;
    const p2 = [...params, pageSize, offset];
    const rows = (await db.query(
      `SELECT i.id, i.title, i.summary, i.definition_code, i.definition_id, i.entity_type, i.entity_id, i.status, i.current_step, i.applicant_id, i.created_at, i.updated_at, i.completed_at, i.payload,
              d.name AS definition_name, d.steps AS definition_steps, u.name AS applicant_name, u.title AS applicant_title,
              (SELECT count(*)::int FROM workflow_tasks t WHERE t.instance_id=i.id AND t.is_add_sign=false) AS total_tasks,
              (SELECT count(*)::int FROM workflow_tasks t WHERE t.instance_id=i.id AND t.status IN ('approved','rejected')) AS done_tasks
       FROM workflow_instances i LEFT JOIN workflow_definitions d ON d.id=i.definition_id LEFT JOIN users u ON u.id=i.applicant_id
       WHERE ${where} ORDER BY (i.status='running') DESC, i.created_at DESC LIMIT $${p2.length - 1} OFFSET $${p2.length}`, p2)).rows.map((r) => {
      const steps = parseJson<any[]>(r.definition_steps, []);
      const cur = steps[r.current_step];
      return {
        ...r, payload: parseJson(r.payload, {}), definition_steps: steps,
        current_step_name: r.status === 'running' ? (cur?.name ?? '—') : r.status === 'approved' ? '已通过' : r.status === 'rejected' ? '已驳回' : '已撤回',
        entity_label: ENTITY_LABEL[r.entity_type] ?? r.entity_type,
        entity_link: r.entity_type === 'requisition' ? `/recruiting/requisitions?focus=${r.entity_id}` : r.entity_type === 'offer' ? `/recruiting/offers?focus=${r.entity_id}` : null,
      };
    });
    const counts: Record<string, number> = {};
    for (const row of (await db.query(`SELECT status, count(*)::int AS c FROM workflow_instances WHERE tenant_id=$1 GROUP BY status`, [ctx.tenantId])).rows) counts[row.status] = row.c;
    return { items: rows, total, page, pageSize, counts };
  });

  app.get('/api/approvals/instances/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'workflow:read');
    const { id } = req.params as any;
    const inst = await getInstance(db, ctx.tenantId, id);
    if (!inst) throw notFound('审批流程');
    return inst;
  });

  app.post('/api/approvals/tasks/:id/approve', async (req) => {
    const ctx = req.ctx;
    const { id } = req.params as any;
    const body = parse(z.object({ comment: optStr(500) }), req.body ?? {});
    const inst = await actOnTask(db, ctx, id, 'approve', body.comment || undefined);
    return inst;
  });

  app.post('/api/approvals/tasks/:id/reject', async (req) => {
    const ctx = req.ctx;
    const { id } = req.params as any;
    const body = parse(z.object({ comment: z.string().trim().min(1, '驳回时请填写审批意见').max(500) }), req.body ?? {});
    const inst = await actOnTask(db, ctx, id, 'reject', body.comment);
    return inst;
  });

  app.post('/api/approvals/tasks/:id/transfer', async (req) => {
    const ctx = req.ctx;
    const { id } = req.params as any;
    const body = parse(z.object({ target_user_id: z.string().uuid('请选择转交对象'), comment: optStr(500) }), req.body ?? {});
    return transferTask(db, ctx, id, body.target_user_id, body.comment || undefined);
  });

  app.post('/api/approvals/tasks/:id/add-sign', async (req) => {
    const ctx = req.ctx;
    const { id } = req.params as any;
    const body = parse(z.object({ target_user_id: z.string().uuid('请选择加签对象'), comment: optStr(500) }), req.body ?? {});
    return addSignTask(db, ctx, id, body.target_user_id, body.comment || undefined);
  });

  app.post('/api/approvals/instances/:id/withdraw', async (req) => {
    const ctx = req.ctx;
    const { id } = req.params as any;
    return withdrawInstance(db, ctx, id);
  });

  /* ---------- 审批流配置 ---------- */
  app.get('/api/workflow-definitions', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'workflow:read');
    const rows = (await db.query(
      `SELECT d.*, (SELECT count(*)::int FROM workflow_instances i WHERE i.definition_id=d.id) AS instance_count,
              (SELECT count(*)::int FROM workflow_instances i WHERE i.definition_id=d.id AND i.status='running') AS running_count
       FROM workflow_definitions d WHERE d.tenant_id=$1 ORDER BY d.created_at ASC`, [ctx.tenantId])).rows;
    return { items: rows.map((r) => ({ ...r, steps: parseJson(r.steps, []) })) };
  });

  app.post('/api/workflow-definitions', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'workflow:write');
    const body = parse(z.object({
      code: z.string().regex(/^[a-z][a-z0-9_]{2,40}$/, '流程编码须以小写字母开头，仅含小写字母、数字、下划线，长度 3-41'),
      name: z.string().min(1, '流程名称不能为空').max(60), description: optStr(300),
      entity_type: z.string().max(30).default('custom'), steps: stepsSchema, is_active: z.boolean().default(true),
    }), req.body);
    const dup = await db.one(`SELECT id FROM workflow_definitions WHERE tenant_id=$1 AND code=$2`, [ctx.tenantId, body.code]);
    if (dup) throw conflict(`流程编码「${body.code}」已存在`);
    const row = await db.one(
      `INSERT INTO workflow_definitions (tenant_id, code, name, description, entity_type, steps, is_active) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7) RETURNING *`,
      [ctx.tenantId, body.code, body.name, body.description ?? null, body.entity_type || 'custom', JSON.stringify(body.steps), body.is_active]);
    await audit(db, ctx, { action: 'workflow_def.create', entityType: 'workflow_definition', entityId: row.id, summary: `新建审批流「${body.name}」（${body.code}），共 ${body.steps.length} 个节点`, detail: { steps: body.steps } });
    return { ...row, steps: body.steps };
  });

  app.patch('/api/workflow-definitions/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'workflow:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT * FROM workflow_definitions WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('审批流');
    const body = parse(z.object({ name: z.string().min(1).max(60).optional(), description: optStr(300), steps: stepsSchema.optional(), is_active: z.boolean().optional() }), req.body);
    const steps = body.steps ?? parseJson(cur.steps, []);
    const row = await db.one(`UPDATE workflow_definitions SET name=$3, description=$4, steps=$5::jsonb, is_active=$6, updated_at=now() WHERE id=$1 AND tenant_id=$2 RETURNING *`,
      [id, ctx.tenantId, body.name ?? cur.name, body.description !== undefined ? body.description : cur.description, JSON.stringify(steps), body.is_active ?? cur.is_active]);
    await audit(db, ctx, { action: 'workflow_def.update', entityType: 'workflow_definition', entityId: id, summary: `更新审批流「${row.name}」（${cur.code}）${body.steps ? `，节点数 ${steps.length}` : ''}${body.is_active !== undefined && body.is_active !== cur.is_active ? (body.is_active ? '，已启用' : '，已停用') : ''}`, detail: { steps } });
    return { ...row, steps };
  });

  app.delete('/api/workflow-definitions/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'workflow:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT * FROM workflow_definitions WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('审批流');
    const used = await db.one(`SELECT count(*)::int AS c FROM workflow_instances WHERE definition_id=$1`, [id]);
    if (used.c > 0) throw conflict('该审批流已有审批记录，不能删除，可将其停用');
    await db.query(`DELETE FROM workflow_definitions WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    await audit(db, ctx, { action: 'workflow_def.delete', entityType: 'workflow_definition', entityId: id, summary: `删除审批流「${cur.name}」（${cur.code}）` });
    return { ok: true };
  });
}
