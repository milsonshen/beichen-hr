/**
 * P1 打磨 · 候选人标签体系 + 批量操作工作台
 *
 * 约定（见 docs/p1-polish-contract.md §3）：
 *   GET    /api/candidate-tags                标签列表（含候选人数）
 *   POST   /api/candidate-tags                新建标签（租户内重名 409）
 *   PATCH  /api/candidate-tags/:id            编辑标签
 *   DELETE /api/candidate-tags/:id            删除标签并从候选人 tags 中摘除
 *   GET    /api/candidate-tags/:id/candidates 标签下的候选人（分页 + 模糊搜索）
 *   POST   /api/candidates/bulk               批量打标签 / 移除标签 / 推进阶段 / 淘汰 / 投递需求
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/driver.js';
import { audit, badRequest, conflict, notFound, requirePerm } from '../lib/util.js';
import { parse, paging } from '../lib/validation.js';

const nn = (v: any) => (v === '' || v === undefined ? null : v);

/** 标签分类：技能 / 来源 / 层级 / 自定义 */
export const TAG_CATEGORIES = ['skill', 'source', 'level', 'custom'] as const;
export const TAG_CATEGORY_LABEL: Record<string, string> = {
  skill: '技能', source: '来源', level: '层级', custom: '自定义',
};
/** 批量操作允许置入的应聘阶段（hired / rejected / withdrawn 只能走淘汰、录用流程） */
export const BULK_STAGES = ['applied', 'screening', 'interview', 'offer'] as const;
/** 批量操作类型 */
export const BULK_ACTIONS = ['tag', 'untag', 'stage', 'reject', 'assign_requisition'] as const;
export const BULK_ACTION_LABEL: Record<string, string> = {
  tag: '批量打标签',
  untag: '批量移除标签',
  stage: '批量推进阶段',
  reject: '批量淘汰',
  assign_requisition: '批量投递到需求',
};

/* ------------------------------------------------------------------ 纯函数工具（导出以便单元测试） */

/** 把任意来源的 tags 字段规整成字符串数组（兼容 jsonb 数组、JSON 字符串、null） */
export function toTagList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x)).filter((x) => x !== '');
  if (typeof v === 'string' && v.trim() !== '') {
    try {
      const p = JSON.parse(v);
      return Array.isArray(p) ? p.map((x) => String(x)).filter((x) => x !== '') : [];
    } catch {
      return [];
    }
  }
  return [];
}

/** 追加标签：已存在则不重复添加；顺带对整个数组去重 */
export function mergeTag(list: unknown, tag: string): string[] {
  const arr = toTagList(list);
  const next = arr.includes(tag) ? arr : [...arr, tag];
  return Array.from(new Set(next));
}

/** 移除标签 */
export function removeTag(list: unknown, tag: string): string[] {
  return toTagList(list).filter((t) => t !== tag);
}

/** 租户内标签重名校验：命中即抛 409 */
export function assertTagNameUnique(rows: Array<{ id: string; name: string }>, name: string, excludeId?: string | null): void {
  const dup = rows.find((r) => r.name === name && r.id !== excludeId);
  if (dup) throw conflict('标签名称已存在');
}

/** 批量操作的业务参数校验（各 action 的必填项与取值范围） */
export function validateBulkAction(body: {
  action: string;
  tag?: string | null;
  stage?: string | null;
  requisition_id?: string | null;
  reason?: string | null;
}): void {
  if (body.action === 'tag' || body.action === 'untag') {
    const tag = (body.tag || '').trim();
    if (!tag) throw badRequest('请选择要操作的标签');
    if (tag.length > 20) throw badRequest('标签名称不能超过 20 个字');
    return;
  }
  if (body.action === 'stage') {
    const stage = (body.stage || '').trim();
    if (!stage) throw badRequest('请选择要推进到的阶段');
    if (!(BULK_STAGES as readonly string[]).includes(stage)) {
      if (['hired', 'rejected', 'withdrawn'].includes(stage)) {
        throw badRequest('「已录用」「已淘汰」「已放弃」不能通过批量操作直接置入，请使用淘汰或录用流程');
      }
      throw badRequest('不支持的应聘阶段');
    }
    return;
  }
  if (body.action === 'reject') {
    if (!(body.reason || '').trim()) throw badRequest('请填写淘汰原因');
    return;
  }
  if (body.action === 'assign_requisition') {
    if (!body.requisition_id) throw badRequest('请选择要投递的招聘需求');
  }
}

/* ------------------------------------------------------------------ Zod schema */

const tagNameSchema = z
  .string()
  .transform((s) => s.trim())
  .refine((s) => s.length > 0, '标签名称不能为空')
  .refine((s) => s.length <= 20, '标签名称不能超过 20 个字');

const optHex = z.preprocess(nn, z.string().regex(/^#[0-9a-fA-F]{6}$/, '颜色格式应为 #RRGGBB').nullable().optional());

export const createTagSchema = z.object({
  name: tagNameSchema,
  color: optHex,
  category: z.preprocess(nn, z.enum(TAG_CATEGORIES).nullable().optional()),
  description: z.preprocess(nn, z.string().max(200, '描述不能超过 200 字').nullable().optional()),
});
export const updateTagSchema = createTagSchema.partial();

export const bulkSchema = z.object({
  candidate_ids: z.array(z.string().uuid('候选人 ID 格式不正确')).min(1, '请至少选择一位候选人').max(500, '一次最多处理 500 位候选人'),
  action: z.enum(BULK_ACTIONS),
  tag: z.preprocess(nn, z.string().max(20).nullable().optional()),
  stage: z.preprocess(nn, z.string().max(20).nullable().optional()),
  requisition_id: z.preprocess(nn, z.string().uuid('招聘需求 ID 格式不正确').nullable().optional()),
  reason: z.preprocess(nn, z.string().max(300, '淘汰原因不能超过 300 字').nullable().optional()),
});

/* ------------------------------------------------------------------ 路由 */

export async function candidateTagsRoutes(app: FastifyInstance, db: Db): Promise<void> {
  /* ============ 标签列表 ============ */
  app.get('/api/candidate-tags', async (req) => {
    const ctx = req.ctx;
    requirePerm(ctx, 'recruiting:read');
    const items = (await db.query(
      `SELECT t.id, t.name, t.color, t.category, t.description, t.created_at,
              (SELECT count(*)::int FROM candidates c
                WHERE c.tenant_id = t.tenant_id AND c.tags @> jsonb_build_array(t.name)) AS candidate_count
       FROM candidate_tags t WHERE t.tenant_id = $1 ORDER BY t.created_at DESC, t.name ASC`,
      [ctx.tenantId],
    )).rows;
    return { items };
  });

  /* ============ 新建标签 ============ */
  app.post('/api/candidate-tags', async (req) => {
    const ctx = req.ctx;
    requirePerm(ctx, 'recruiting:write');
    const body = parse(createTagSchema, req.body);
    const dup = await db.one(`SELECT id, name FROM candidate_tags WHERE tenant_id=$1 AND name=$2`, [ctx.tenantId, body.name]);
    assertTagNameUnique(dup ? [dup] : [], body.name);
    const row = await db.one(
      `INSERT INTO candidate_tags (tenant_id, name, color, category, description, created_by)
       VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING id, name, color, category, description, created_at`,
      [ctx.tenantId, body.name, body.color || '#4f46e5', body.category || 'custom', body.description ?? null, ctx.userId],
    );
    await audit(db, ctx, {
      action: 'candidate_tag.create', entityType: 'candidate_tag', entityId: row.id,
      summary: `新建候选人标签「${row.name}」`,
      detail: { category: row.category, color: row.color },
    });
    return row;
  });

  /* ============ 编辑标签 ============ */
  app.patch('/api/candidate-tags/:id', async (req) => {
    const ctx = req.ctx;
    requirePerm(ctx, 'recruiting:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT * FROM candidate_tags WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('标签');
    const body = parse(updateTagSchema, req.body);
    if (body.name !== undefined && body.name !== cur.name) {
      const dup = await db.one(`SELECT id, name FROM candidate_tags WHERE tenant_id=$1 AND name=$2 AND id<>$3`, [ctx.tenantId, body.name, id]);
      assertTagNameUnique(dup ? [dup] : [], body.name, id);
    }
    const name = body.name ?? cur.name;
    const row = await db.one(
      `UPDATE candidate_tags SET name=$3, color=$4, category=$5, description=$6, updated_at=now()
       WHERE id=$1 AND tenant_id=$2 RETURNING id, name, color, category, description, created_at`,
      [id, ctx.tenantId, name, body.color ?? cur.color, body.category ?? cur.category, body.description !== undefined ? body.description : cur.description],
    );
    // 改名时同步候选人身上的标签，避免标签体系与候选人数据脱节
    if (body.name !== undefined && body.name !== cur.name) {
      const touched = await renameTagOnCandidates(db, ctx, cur.name, body.name);
      await audit(db, ctx, {
        action: 'candidate_tag.rename', entityType: 'candidate_tag', entityId: id,
        summary: `候选人标签「${cur.name}」更名为「${body.name}」，同步更新 ${touched} 位候选人`,
        detail: { from: cur.name, to: body.name, affected: touched },
      });
    } else {
      await audit(db, ctx, {
        action: 'candidate_tag.update', entityType: 'candidate_tag', entityId: id,
        summary: `更新候选人标签「${row.name}」`,
        detail: { category: row.category, color: row.color },
      });
    }
    return row;
  });

  /* ============ 删除标签（并从候选人标签中摘除） ============ */
  app.delete('/api/candidate-tags/:id', async (req) => {
    const ctx = req.ctx;
    requirePerm(ctx, 'recruiting:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT * FROM candidate_tags WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('标签');
    const affected = await stripTagFromCandidates(db, ctx, cur.name);
    await db.query(`DELETE FROM candidate_tags WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    await audit(db, ctx, {
      action: 'candidate_tag.delete', entityType: 'candidate_tag', entityId: id,
      summary: `删除候选人标签「${cur.name}」，并从 ${affected} 位候选人的标签中移除`,
      detail: { name: cur.name, affected },
    });
    return { ok: true, affected };
  });

  /* ============ 标签下的候选人 ============ */
  app.get('/api/candidate-tags/:id/candidates', async (req) => {
    const ctx = req.ctx;
    requirePerm(ctx, 'recruiting:read');
    const { id } = req.params as any;
    const tag = await db.one(`SELECT * FROM candidate_tags WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!tag) throw notFound('标签');
    const q = req.query as any;
    const { page, pageSize, offset } = paging(q);
    const params: any[] = [ctx.tenantId, JSON.stringify([tag.name])];
    let where = 'c.tenant_id=$1 AND c.tags @> $2::jsonb';
    if (q.q) {
      const kw = `%${String(q.q).trim()}%`;
      params.push(kw);
      where += ` AND (c.name ILIKE $${params.length} OR c.current_company ILIKE $${params.length} OR c.current_title ILIKE $${params.length})`;
    }
    const total = (await db.one(`SELECT count(*)::int AS c FROM candidates c WHERE ${where}`, params))!.c;
    const p2 = [...params, pageSize, offset];
    const items = (await db.query(
      `SELECT c.id, c.name, c.current_title, c.current_company, c.years_experience, c.education, c.source,
              c.expected_salary, c.location, c.avatar_color, c.tags,
              (SELECT a.stage FROM applications a
                WHERE a.candidate_id = c.id AND a.status = 'active'
                ORDER BY a.stage_changed_at DESC NULLS LAST, a.applied_at DESC LIMIT 1) AS stage
       FROM candidates c WHERE ${where}
       ORDER BY c.updated_at DESC, c.created_at DESC
       LIMIT $${p2.length - 1} OFFSET $${p2.length}`,
      p2,
    )).rows.map((r: any) => ({ ...r, tags: toTagList(r.tags) }));
    return { items, total, page, pageSize };
  });

  /* ============ 批量操作工作台 ============ */
  app.post('/api/candidates/bulk', async (req) => {
    const ctx = req.ctx;
    requirePerm(ctx, 'recruiting:write');
    const body = parse(bulkSchema, req.body);
    validateBulkAction(body);

    const failed: Array<{ candidate_id: string; name: string; message: string }> = [];
    let succeeded = 0;

    for (const cid of body.candidate_ids) {
      let cand: any = null;
      try {
        cand = await db.one(`SELECT id, name, tags FROM candidates WHERE id=$1 AND tenant_id=$2`, [cid, ctx.tenantId]);
        if (!cand) {
          failed.push({ candidate_id: cid, name: '', message: '候选人不存在或已删除' });
          continue;
        }
        await applyBulkAction(db, ctx, body, cand);
        succeeded += 1;
      } catch (e: any) {
        const message = e?.code === '23505' && body.action === 'assign_requisition'
          ? '已在该需求中'
          : e?.message || '操作失败';
        failed.push({ candidate_id: cid, name: cand?.name || '', message });
      }
    }

    const total = body.candidate_ids.length;
    const label = BULK_ACTION_LABEL[body.action] || body.action;
    const extra = body.action === 'tag' || body.action === 'untag'
      ? `「${(body.tag || '').trim()}」`
      : body.action === 'stage'
        ? `至「${body.stage}」`
        : body.action === 'reject'
          ? `（原因：${(body.reason || '').trim()}）`
          : '';
    await audit(db, ctx, {
      action: `candidate.bulk.${body.action}`, entityType: 'candidate', entityId: null,
      summary: `${label}${extra}：共 ${total} 位候选人，成功 ${succeeded} 条，失败 ${failed.length} 条`,
      detail: { action: body.action, total, succeeded, failed: failed.length, tag: body.tag ?? null, stage: body.stage ?? null, requisition_id: body.requisition_id ?? null, reason: body.reason ?? null },
    });
    return { total, succeeded, failed };
  });
}

/* ------------------------------------------------------------------ 内部实现 */

async function stripTagFromCandidates(db: Db, ctx: any, tagName: string): Promise<number> {
  const rows = (await db.query(
    `SELECT id, tags FROM candidates WHERE tenant_id=$1 AND tags @> $2::jsonb`,
    [ctx.tenantId, JSON.stringify([tagName])],
  )).rows;
  for (const c of rows) {
    const next = removeTag(c.tags, tagName);
    await db.query(`UPDATE candidates SET tags=$3::jsonb, updated_at=now() WHERE id=$1 AND tenant_id=$2`, [c.id, ctx.tenantId, JSON.stringify(next)]);
  }
  return rows.length;
}

async function renameTagOnCandidates(db: Db, ctx: any, from: string, to: string): Promise<number> {
  const rows = (await db.query(
    `SELECT id, tags FROM candidates WHERE tenant_id=$1 AND tags @> $2::jsonb`,
    [ctx.tenantId, JSON.stringify([from])],
  )).rows;
  for (const c of rows) {
    const next = mergeTag(removeTag(c.tags, from), to);
    await db.query(`UPDATE candidates SET tags=$3::jsonb, updated_at=now() WHERE id=$1 AND tenant_id=$2`, [c.id, ctx.tenantId, JSON.stringify(next)]);
  }
  return rows.length;
}

async function applyBulkAction(db: Db, ctx: any, body: any, cand: any): Promise<void> {
  const tag = (body.tag || '').trim();
  if (body.action === 'tag' || body.action === 'untag') {
    const list = toTagList(cand.tags);
    const next = body.action === 'tag' ? mergeTag(list, tag) : removeTag(list, tag);
    if (JSON.stringify(next) !== JSON.stringify(list)) {
      await db.query(`UPDATE candidates SET tags=$3::jsonb, updated_at=now() WHERE id=$1 AND tenant_id=$2`, [cand.id, ctx.tenantId, JSON.stringify(next)]);
    }
    return;
  }
  if (body.action === 'stage') return bulkStage(db, ctx, body, cand);
  if (body.action === 'reject') return bulkReject(db, ctx, body, cand);
  if (body.action === 'assign_requisition') return bulkAssign(db, ctx, body, cand);
  throw badRequest('不支持的批量操作');
}

/** 取候选人当前的 active 应聘记录（可限定招聘需求） */
async function activeApplications(db: Db, ctx: any, cand: any, requisitionId?: string | null) {
  const params: any[] = [ctx.tenantId, cand.id];
  let where = `a.tenant_id=$1 AND a.candidate_id=$2 AND a.status='active'`;
  if (requisitionId) {
    params.push(requisitionId);
    where += ` AND a.requisition_id=$${params.length}`;
  }
  return (await db.query(`SELECT a.id, a.stage, a.requisition_id FROM applications a WHERE ${where}`, params)).rows;
}

async function bulkStage(db: Db, ctx: any, body: any, cand: any): Promise<void> {
  const apps = await activeApplications(db, ctx, cand, body.requisition_id);
  if (!apps.length) {
    throw badRequest(body.requisition_id ? '该候选人在此需求下没有进行中的应聘记录' : '该候选人没有进行中的应聘记录');
  }
  for (const a of apps) {
    if (a.stage === body.stage) continue; // 阶段未变化，不产生流转事件
    await db.tx(async (tx) => {
      await tx.query(`UPDATE applications SET stage=$2, stage_changed_at=now(), updated_at=now() WHERE id=$1`, [a.id, body.stage]);
      await tx.query(
        `INSERT INTO application_events (tenant_id, application_id, type, from_stage, to_stage, note, actor_id)
         VALUES ($1,$2,'stage_change',$3,$4,'批量操作',$5)`,
        [ctx.tenantId, a.id, a.stage, body.stage, ctx.userId],
      );
    });
  }
}

async function bulkReject(db: Db, ctx: any, body: any, cand: any): Promise<void> {
  const apps = await activeApplications(db, ctx, cand, body.requisition_id);
  if (!apps.length) {
    throw badRequest(body.requisition_id ? '该候选人在此需求下没有进行中的应聘记录' : '该候选人没有进行中的应聘记录');
  }
  const reason = (body.reason || '').trim();
  for (const a of apps) {
    await db.tx(async (tx) => {
      await tx.query(
        `UPDATE applications SET status='rejected', rejection_reason=$2, rejection_stage=$3, updated_at=now() WHERE id=$1`,
        [a.id, reason, a.stage],
      );
      await tx.query(
        `INSERT INTO application_events (tenant_id, application_id, type, from_stage, to_stage, note, actor_id)
         VALUES ($1,$2,'rejected',$3,'rejected',$4,$5)`,
        [ctx.tenantId, a.id, a.stage, reason, ctx.userId],
      );
    });
  }
}

async function bulkAssign(db: Db, ctx: any, body: any, cand: any): Promise<void> {
  const reqRow = await db.one(`SELECT id, title, req_no FROM job_requisitions WHERE id=$1 AND tenant_id=$2`, [body.requisition_id, ctx.tenantId]);
  if (!reqRow) throw badRequest('招聘需求不存在');
  const dup = await db.one(`SELECT id FROM applications WHERE candidate_id=$1 AND requisition_id=$2`, [cand.id, reqRow.id]);
  if (dup) throw conflict('已在该需求中');
  await db.tx(async (tx) => {
    const appRow = await tx.one(
      `INSERT INTO applications (tenant_id, candidate_id, requisition_id, stage, status, source, owner_id)
       VALUES ($1,$2,$3,'applied','active','bulk',$4) RETURNING id`,
      [ctx.tenantId, cand.id, reqRow.id, ctx.userId],
    );
    await tx.query(
      `INSERT INTO application_events (tenant_id, application_id, type, to_stage, note, actor_id)
       VALUES ($1,$2,'applied','applied','批量投递',$3)`,
      [ctx.tenantId, appRow.id, ctx.userId],
    );
  });
}
