import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../db/driver.js';
import { audit, badRequest, conflict, notFound, requirePerm } from '../lib/util.js';
import { parse } from '../lib/validation.js';

const ORG_TYPES = ['company', 'division', 'department', 'team'] as const;
const ORG_TYPE_LABEL: Record<string, string> = { company: '公司', division: '事业群/中心', department: '部门', team: '小组' };

async function snapshotOrg(db: Db, tenantId: string, unit: any, changedBy: string | null): Promise<void> {
  await db.query(
    `INSERT INTO org_unit_history (tenant_id, org_unit_id, code, name, type, parent_id, path, leader_id, sort_order, status, effective_from, description, valid_from, changed_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now(), $13)`,
    [tenantId, unit.id, unit.code, unit.name, unit.type, unit.parent_id, unit.path, unit.leader_id, unit.sort_order, unit.status, unit.effective_from, unit.description, changedBy]);
}

export async function orgRoutes(app: FastifyInstance, db: Db): Promise<void> {
  /* ------------------------------------------------------------------ 组织架构 */
  app.get('/api/org/tree', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'org:read');
    const units = (await db.query(
      `SELECT o.*, e.name AS leader_name, e.avatar_color AS leader_color
       FROM org_units o LEFT JOIN employees e ON e.id = o.leader_id
       WHERE o.tenant_id=$1 ORDER BY o.depth ASC, o.sort_order ASC, o.created_at ASC`, [ctx.tenantId])).rows;
    const counts = (await db.query(
      `SELECT current_org_unit_id AS unit_id, count(*)::int AS c FROM employees WHERE tenant_id=$1 AND status <> 'terminated' GROUP BY current_org_unit_id`, [ctx.tenantId])).rows;
    const countMap = new Map(counts.map((r) => [r.unit_id, r.c]));
    const nodes = new Map<string, any>();
    for (const u of units) nodes.set(u.id, { ...u, direct_headcount: countMap.get(u.id) ?? 0, total_headcount: 0, children: [] as any[] });
    const roots: any[] = [];
    for (const u of units) {
      const n = nodes.get(u.id);
      if (u.parent_id && nodes.has(u.parent_id)) nodes.get(u.parent_id).children.push(n);
      else roots.push(n);
    }
    const calc = (n: any): number => {
      let total = n.direct_headcount;
      for (const c of n.children) total += calc(c);
      n.total_headcount = total;
      return total;
    };
    roots.forEach(calc);
    return { tree: roots, units: Array.from(nodes.values()).map(({ children, ...rest }) => rest) };
  });

  app.get('/api/org/units/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'org:read');
    const { id } = req.params as any;
    const unit = await db.one(
      `SELECT o.*, e.name AS leader_name FROM org_units o LEFT JOIN employees e ON e.id=o.leader_id WHERE o.id=$1 AND o.tenant_id=$2`, [id, ctx.tenantId]);
    if (!unit) throw notFound('组织单元');
    const history = (await db.query(
      `SELECT h.*, u.name AS changed_by_name FROM org_unit_history h LEFT JOIN users u ON u.id=h.changed_by
       WHERE h.org_unit_id=$1 AND h.tenant_id=$2 ORDER BY h.valid_from DESC LIMIT 20`, [id, ctx.tenantId])).rows;
    const children = (await db.query(`SELECT id, code, name, type FROM org_units WHERE parent_id=$1 AND tenant_id=$2 ORDER BY sort_order`, [id, ctx.tenantId])).rows;
    const headcount = await db.one(`SELECT count(*)::int AS c FROM employees WHERE current_org_unit_id=$1 AND tenant_id=$2 AND status <> 'terminated'`, [id, ctx.tenantId]);
    return { unit, history, children, direct_headcount: headcount?.c ?? 0 };
  });

  const createOrgSchema = z.object({
    code: z.string().regex(/^[A-Za-z0-9_-]{2,20}$/, '编码需为 2-20 位字母、数字、下划线或短横线'),
    name: z.string().min(1).max(40), type: z.enum(ORG_TYPES),
    parent_id: z.string().nullable().optional(), leader_id: z.string().nullable().optional(),
    sort_order: z.number().int().default(0), description: z.string().max(300).optional(),
    effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), status: z.enum(['active', 'inactive']).default('active'),
  });

  app.post('/api/org/units', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'org:write');
    const body = parse(createOrgSchema, req.body);
    const dup = await db.one(`SELECT id FROM org_units WHERE tenant_id=$1 AND code=$2`, [ctx.tenantId, body.code]);
    if (dup) throw conflict(`组织编码「${body.code}」已存在`);
    let parent: any = null;
    if (body.parent_id) {
      parent = await db.one(`SELECT * FROM org_units WHERE id=$1 AND tenant_id=$2`, [body.parent_id, ctx.tenantId]);
      if (!parent) throw badRequest('上级组织不存在');
    }
    if (body.leader_id) {
      const leader = await db.one(`SELECT id FROM employees WHERE id=$1 AND tenant_id=$2`, [body.leader_id, ctx.tenantId]);
      if (!leader) throw badRequest('负责人不存在');
    }
    const id = randomUUID();
    const path = parent ? `${parent.path}${id}/` : `/${id}/`;
    const depth = parent ? parent.depth + 1 : 0;
    const unit = await db.tx(async (tx) => {
      const row = await tx.one(
        `INSERT INTO org_units (id, tenant_id, code, name, type, parent_id, path, depth, leader_id, sort_order, status, effective_from, description)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,COALESCE($12::date, current_date),$13) RETURNING *`,
        [id, ctx.tenantId, body.code, body.name, body.type, parent?.id ?? null, path, depth, body.leader_id ?? null, body.sort_order, body.status, body.effective_from ?? null, body.description ?? null]);
      await snapshotOrg(tx, ctx.tenantId, row, ctx.userId);
      return row;
    });
    await audit(db, ctx, { action: 'org.create', entityType: 'org_unit', entityId: id, summary: `新建组织「${body.name}」（${ORG_TYPE_LABEL[body.type]}）`, detail: { code: body.code, parent: parent?.name ?? null } });
    return unit;
  });

  app.patch('/api/org/units/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'org:write');
    const { id } = req.params as any;
    const unit = await db.one(`SELECT * FROM org_units WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!unit) throw notFound('组织单元');
    const body = parse(z.object({
      name: z.string().min(1).max(40).optional(), type: z.enum(ORG_TYPES).optional(),
      parent_id: z.string().nullable().optional(), leader_id: z.string().nullable().optional(),
      sort_order: z.number().int().optional(), status: z.enum(['active', 'inactive']).optional(),
      effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), description: z.string().max(300).nullable().optional(),
    }), req.body);
    let newParentId = unit.parent_id;
    if (body.parent_id !== undefined) newParentId = body.parent_id || null;
    let newParent: any = null;
    if (newParentId) {
      if (newParentId === id) throw badRequest('不能将组织移动到自身之下');
      newParent = await db.one(`SELECT * FROM org_units WHERE id=$1 AND tenant_id=$2`, [newParentId, ctx.tenantId]);
      if (!newParent) throw badRequest('上级组织不存在');
      if (newParent.path.startsWith(unit.path)) throw badRequest('不能将组织移动到自己的下级组织之下');
    }
    if (body.leader_id) {
      const leader = await db.one(`SELECT id FROM employees WHERE id=$1 AND tenant_id=$2`, [body.leader_id, ctx.tenantId]);
      if (!leader) throw badRequest('负责人不存在');
    }
    if (body.status === 'inactive' && unit.status === 'active') {
      const kids = await db.one(`SELECT count(*)::int AS c FROM org_units WHERE parent_id=$1 AND status='active'`, [id]);
      if (kids.c > 0) throw badRequest('请先停用或迁移下级组织');
    }
    const parentChanged = newParentId !== unit.parent_id;
    const newPath = newParent ? `${newParent.path}${id}/` : `/${id}/`;
    const newDepth = newParent ? newParent.depth + 1 : 0;
    const delta = newDepth - unit.depth;
    const updated = await db.tx(async (tx) => {
      await tx.query(`UPDATE org_unit_history SET valid_to=now() WHERE org_unit_id=$1 AND valid_to IS NULL`, [id]);
      const row = await tx.one(
        `UPDATE org_units SET name=$3, type=$4, parent_id=$5, leader_id=$6, sort_order=$7, status=$8, effective_from=COALESCE($9::date, effective_from), description=$10, updated_at=now()
         WHERE id=$1 AND tenant_id=$2 RETURNING *`,
        [id, ctx.tenantId, body.name ?? unit.name, body.type ?? unit.type, newParentId, body.leader_id !== undefined ? body.leader_id : unit.leader_id,
          body.sort_order ?? unit.sort_order, body.status ?? unit.status, body.effective_from ?? null, body.description !== undefined ? body.description : unit.description]);
      if (parentChanged || newPath !== unit.path) {
        await tx.query(`UPDATE org_units SET path=$3, depth=$4, updated_at=now() WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId, newPath, newDepth]);
        if (delta !== 0) {
          await tx.query(`UPDATE org_units SET depth = depth + $3, updated_at=now() WHERE tenant_id=$1 AND path LIKE $2 AND id <> $4`, [ctx.tenantId, `${unit.path}%`, delta, id]);
        }
        await tx.query(`UPDATE org_units SET path = $3 || substring(path from ${unit.path.length + 1}) WHERE tenant_id=$1 AND path LIKE $2 AND id <> $4`, [ctx.tenantId, `${unit.path}%`, newPath, id]);
        row.path = newPath; row.depth = newDepth;
      }
      await snapshotOrg(tx, ctx.tenantId, row, ctx.userId);
      return row;
    });
    const changes: string[] = [];
    if (body.name && body.name !== unit.name) changes.push(`名称「${unit.name}」→「${body.name}」`);
    if (parentChanged) changes.push(`调整上级组织为「${newParent?.name ?? '无（顶级）'}」`);
    if (body.leader_id !== undefined && body.leader_id !== unit.leader_id) changes.push('变更负责人');
    if (body.status && body.status !== unit.status) changes.push(body.status === 'inactive' ? '停用' : '启用');
    if (body.effective_from && body.effective_from !== unit.effective_from) changes.push(`生效日期调整为 ${body.effective_from}`);
    await audit(db, ctx, { action: 'org.update', entityType: 'org_unit', entityId: id, summary: `修改组织「${updated.name}」${changes.length ? '：' + changes.join('，') : ''}`, detail: { changes } });
    return updated;
  });

  app.delete('/api/org/units/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'org:write');
    const { id } = req.params as any;
    const unit = await db.one(`SELECT * FROM org_units WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!unit) throw notFound('组织单元');
    if (!unit.parent_id) throw badRequest('顶级组织不可删除');
    const kids = await db.one(`SELECT count(*)::int AS c FROM org_units WHERE parent_id=$1`, [id]);
    if (kids.c > 0) throw conflict(`该组织下仍有 ${kids.c} 个下级组织，请先调整`);
    const emps = await db.one(`SELECT count(*)::int AS c FROM employees WHERE current_org_unit_id=$1`, [id]);
    if (emps.c > 0) throw conflict(`该组织下仍有 ${emps.c} 名员工，请先通过调岗流程迁移`);
    const refs = await db.one(`SELECT (SELECT count(*)::int FROM job_requisitions WHERE org_unit_id=$1) + (SELECT count(*)::int FROM offers WHERE org_unit_id=$1) + (SELECT count(*)::int FROM onboarding_cases WHERE org_unit_id=$1) AS c`, [id]);
    if (refs.c > 0) throw conflict('该组织已被招聘需求、Offer 或入职流程引用，建议改为停用');
    await db.query(`DELETE FROM org_units WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    await audit(db, ctx, { action: 'org.delete', entityType: 'org_unit', entityId: id, summary: `删除组织「${unit.name}」`, detail: { code: unit.code } });
    return { ok: true };
  });

  /* ------------------------------------------------------------------ 职位体系 */
  app.get('/api/positions', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'position:read');
    const q = req.query as any;
    const params: any[] = [ctx.tenantId]; let where = 'p.tenant_id=$1';
    if (q.q) { params.push(`%${q.q}%`); where += ` AND (p.name ILIKE $${params.length} OR p.code ILIKE $${params.length} OR p.family ILIKE $${params.length})`; }
    if (q.status) { params.push(q.status); where += ` AND p.status=$${params.length}`; }
    const rows = (await db.query(
      `SELECT p.*,
              (SELECT count(*)::int FROM employees e WHERE e.current_position_id=p.id AND e.status <> 'terminated') AS employee_count,
              (SELECT count(*)::int FROM job_requisitions r WHERE r.position_id=p.id AND r.status='open') AS open_requisitions
       FROM positions p WHERE ${where} ORDER BY p.created_at ASC`, params)).rows;
    return { items: rows };
  });

  app.post('/api/positions', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'position:write');
    const body = parse(z.object({
      code: z.string().regex(/^[A-Za-z0-9_-]{2,20}$/, '职位编码需为 2-20 位字母、数字、下划线或短横线').optional(),
      name: z.string().min(1).max(40), family: z.string().min(1).max(30).default('general'),
      grade: z.string().max(10).nullable().optional(), rank: z.number().int().min(0).max(99).nullable().optional(), description: z.string().max(300).nullable().optional(),
    }), req.body);
    let code = body.code;
    if (code) {
      const dup = await db.one(`SELECT id FROM positions WHERE tenant_id=$1 AND code=$2`, [ctx.tenantId, code]);
      if (dup) throw conflict(`职位编码「${code}」已存在`);
    } else {
      const existing = (await db.query(`SELECT code FROM positions WHERE tenant_id=$1 AND code ~ '^P[0-9]+$'`, [ctx.tenantId])).rows;
      const max = existing.reduce((m, r) => Math.max(m, Number(String(r.code).slice(1)) || 0), 0);
      code = `P${String(max + 1).padStart(3, '0')}`;
    }
    const row = await db.one(`INSERT INTO positions (tenant_id, code, name, family, grade, rank, description) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [ctx.tenantId, code, body.name, body.family, body.grade ?? null, body.rank ?? null, body.description ?? null]);
    await audit(db, ctx, { action: 'position.create', entityType: 'position', entityId: row.id, summary: `新建职位「${body.name}」（${code}）` });
    return { ...row, employee_count: 0, open_requisitions: 0 };
  });

  app.patch('/api/positions/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'position:write');
    const { id } = req.params as any;
    const pos = await db.one(`SELECT * FROM positions WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!pos) throw notFound('职位');
    const body = parse(z.object({
      name: z.string().min(1).max(40).optional(), family: z.string().min(1).max(30).optional(),
      grade: z.string().max(10).nullable().optional(), rank: z.number().int().min(0).max(99).nullable().optional(),
      description: z.string().max(300).nullable().optional(), status: z.enum(['active', 'inactive']).optional(),
    }), req.body);
    const row = await db.one(`UPDATE positions SET name=$3, family=$4, grade=$5, rank=$6, description=$7, status=$8, updated_at=now() WHERE id=$1 AND tenant_id=$2 RETURNING *`,
      [id, ctx.tenantId, body.name ?? pos.name, body.family ?? pos.family, body.grade !== undefined ? body.grade : pos.grade,
        body.rank !== undefined ? body.rank : pos.rank, body.description !== undefined ? body.description : pos.description, body.status ?? pos.status]);
    await audit(db, ctx, { action: 'position.update', entityType: 'position', entityId: id, summary: `修改职位「${row.name}」${body.status && body.status !== pos.status ? (body.status === 'inactive' ? '（停用）' : '（启用）') : ''}` });
    return row;
  });

  app.delete('/api/positions/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'position:write');
    const { id } = req.params as any;
    const pos = await db.one(`SELECT * FROM positions WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!pos) throw notFound('职位');
    const refs = await db.one(`SELECT (SELECT count(*)::int FROM employees WHERE current_position_id=$1) + (SELECT count(*)::int FROM job_requisitions WHERE position_id=$1) AS c`, [id]);
    if (refs.c > 0) throw conflict('该职位已被员工或招聘需求引用，建议改为停用');
    await db.query(`DELETE FROM positions WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    await audit(db, ctx, { action: 'position.delete', entityType: 'position', entityId: id, summary: `删除职位「${pos.name}」` });
    return { ok: true };
  });
}
