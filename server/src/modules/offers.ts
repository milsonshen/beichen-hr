import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/driver.js';
import { addDays, audit, badRequest, conflict, nextDocNo, notFound, notify, parseJson, requirePerm, today, toDateOnly, type AuthContext } from '../lib/util.js';
import { parse, paging } from '../lib/validation.js';
import { getLatestForEntity, startWorkflow, withdrawInstance } from '../lib/workflow.js';
import { createOnboardingFromOffer } from '../lib/onboarding.js';

const nn = (v: any) => (v === '' || v === undefined ? null : v);
const optStr = (max: number) => z.preprocess(nn, z.string().max(max).nullable().optional());
const optInt = (min: number, max: number) => z.preprocess(nn, z.coerce.number().int().min(min).max(max).nullable().optional());
export const OFFER_STATUS_LABEL: Record<string, string> = { draft: '草稿', pending_approval: '审批中', approved: '待发出', rejected: '已驳回', sent: '已发出', accepted: '已接受', declined: '已拒绝', withdrawn: '已撤回' };

/* ======================= Offer 模板 & 批量发放 ======================= */

/** Offer 信件正文支持的占位符 */
export const OFFER_LETTER_PLACEHOLDERS = ['姓名', '职位', '职级', '月薪', '年薪', '入职日期', '有效期', '公司'] as const;

/** 模板参数校验：salary_monthly ≥ 0；validity_days 1~90；模板名称租户内唯一（由路由层查重） */
export const offerTemplateSchema = z.object({
  name: z.string().min(1, '模板名称不能为空').max(60, '模板名称不能超过 60 个字符'),
  job_title: z.string().min(1, '职位名称不能为空').max(80, '职位名称不能超过 80 个字符'),
  grade: optStr(20),
  salary_monthly: z.preprocess((v: any) => (v === '' ? 0 : v), z.coerce.number().int().min(0, '月薪不能小于 0').max(10_000_000, '月薪数值过大')),
  salary_months: z.coerce.number().int().min(12, '年薪月数不能少于 12').max(24, '年薪月数不能超过 24').default(12),
  bonus_target: z.preprocess(nn, z.coerce.number().int().min(0, '奖金目标不能小于 0').max(10_000_000, '奖金目标数值过大').default(0)),
  employment_type: z.enum(['full_time', 'part_time', 'intern', 'dispatch']).default('full_time'),
  probation_months: z.coerce.number().int().min(0, '试用期月数不能小于 0').max(6, '试用期月数不能超过 6').default(3),
  location: optStr(80),
  validity_days: z.coerce.number().int().min(1, '有效期至少 1 天').max(90, '有效期不能超过 90 天').default(7),
  body_template: optStr(20000),
});

/**
 * PATCH 时只取本次显式提交的字段。
 * 注意：Zod 4 的 .partial() 对带 .default() 的字段仍会套用默认值，
 * 直接把解析结果整体合并回旧行会把「未提交的字段」重置成默认值。
 */
export function pickSubmittedTemplateFields(raw: Record<string, any>, parsed: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const k of Object.keys(offerTemplateSchema.shape)) {
    if (!(k in raw)) continue;
    const v = parsed[k];
    if (v === undefined) continue;
    out[k] = v;
  }
  return out;
}

/** 批量发放入参校验 */
export const offerBatchSchema = z.object({
  template_id: z.preprocess(nn, z.string().uuid('Offer 模板参数不合法').nullable().optional()),
  requisition_id: z.string().uuid('请选择招聘需求'),
  candidate_ids: z.array(z.string().uuid('候选人参数不合法')).min(1, '请至少选择一位候选人').max(200, '单次最多批量发放 200 位候选人'),
  overrides: z.object({
    job_title: optStr(80),
    grade: optStr(20),
    salary_monthly: z.preprocess((v: any) => (v === '' || v === null ? undefined : v), z.coerce.number().int().min(0, '月薪不能小于 0').max(10_000_000, '月薪数值过大').optional()),
    salary_months: z.preprocess((v: any) => (v === '' || v === null ? undefined : v), z.coerce.number().int().min(12, '年薪月数不能少于 12').max(24, '年薪月数不能超过 24').optional()),
    bonus_target: z.preprocess((v: any) => (v === '' || v === null ? undefined : v), z.coerce.number().int().min(0, '奖金目标不能小于 0').max(10_000_000, '奖金目标数值过大').optional()),
    location: optStr(80),
    planned_hire_date: z.preprocess(nn, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '预计入职日期格式应为 YYYY-MM-DD').nullable().optional()),
  }).optional(),
  send: z.boolean().optional().default(false),
});

export interface OfferLetterVars {
  [key: string]: string;
  姓名: string;
  职位: string;
  职级: string;
  月薪: string;
  年薪: string;
  入职日期: string;
  有效期: string;
  公司: string;
}

/** 渲染 Offer 信件正文：把 {{姓名}} 等占位符替换为实际值 */
export function renderOfferLetter(template: string, vars: Record<string, string>): string {
  return String(template ?? '').replace(/\{\{\s*(姓名|职位|职级|月薪|年薪|入职日期|有效期|公司)\s*\}\}/g, (_m, key: string) => vars[key] ?? '');
}

/** 生成占位符取值 */
export function buildOfferLetterVars(v: {
  name: string; job_title: string; grade?: string | null; company: string;
 salary_monthly: number; salary_months: number; bonus_target: number; annual: number;
 planned_hire_date: string; expires_at: string;
}): OfferLetterVars {
  return {
    姓名: v.name,
    职位: v.job_title,
    职级: v.grade || '—',
    月薪: `${v.salary_monthly.toLocaleString('zh-CN')} 元`,
    年薪: `${v.annual.toLocaleString('zh-CN')} 元`,
    入职日期: v.planned_hire_date,
    有效期: v.expires_at,
    公司: v.company,
  };
}

/** 模板正文为空时的默认 Offer 文案 */
export function buildDefaultOfferLetter(v: {
  name: string; job_title: string; grade?: string | null; company: string;
  salary_monthly: number; salary_months: number; bonus_target: number; annual: number;
  probation_months: number; planned_hire_date: string; expires_at: string;
}): string {
  const bonus = v.bonus_target > 0 ? `，另含年度目标奖金 ${v.bonus_target.toLocaleString('zh-CN')} 元` : '';
  return [
    `${v.name}：`,
    '',
    `我们非常高兴地邀请您加入${v.company}，担任「${v.job_title}」一职${v.grade ? `（${v.grade}）` : ''}。`,
    '',
    `您的年度现金薪酬为人民币 ${v.annual.toLocaleString('zh-CN')} 元（月薪 ${v.salary_monthly.toLocaleString('zh-CN')} 元 × ${v.salary_months} 个月${bonus}），试用期 ${v.probation_months} 个月，入职日期为 ${v.planned_hire_date}。`,
    '',
    `本 Offer 自发出之日起有效至 ${v.expires_at}。`,
    '',
    '期待与您一起，让每一位奋斗者被看见。',
  ].join('\n');
}

/** 需要「任一」权限即可通过 */
function requireAnyPerm(ctx: AuthContext, perms: string[]): void {
  if (ctx.permissions.has('*')) return;
  if (perms.some((p) => ctx.permissions.has(p))) return;
  requirePerm(ctx, perms[0]);
}

export async function offerRoutes(app: FastifyInstance, db: Db): Promise<void> {
  app.get('/api/offers', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:read');
    const q = req.query as any; const { page, pageSize, offset } = paging(q);
    const params: any[] = [ctx.tenantId]; let where = 'o.tenant_id=$1';
    if (q.status && q.status !== 'all') { params.push(q.status); where += ` AND o.status=$${params.length}`; }
    if (q.requisitionId) { params.push(q.requisitionId); where += ` AND o.requisition_id=$${params.length}`; }
    if (q.q) { params.push(`%${String(q.q).trim()}%`); where += ` AND (c.name ILIKE $${params.length} OR o.offer_no ILIKE $${params.length} OR o.job_title ILIKE $${params.length})`; }
    const total = (await db.one(`SELECT count(*)::int AS c FROM offers o JOIN candidates c ON c.id=o.candidate_id WHERE ${where}`, params))!.c;
    const p2 = [...params, pageSize, offset];
    const items = (await db.query(
      `SELECT o.*, c.name AS candidate_name, c.avatar_color, c.phone AS candidate_phone, c.email AS candidate_email, r.title AS requisition_title, r.req_no, r.status AS requisition_status, og.name AS org_name, u.name AS created_by_name,
              (SELECT wi.id FROM workflow_instances wi WHERE wi.tenant_id=o.tenant_id AND wi.entity_type='offer' AND wi.entity_id=o.id ORDER BY wi.created_at DESC LIMIT 1) AS workflow_id,
              (SELECT wi.status FROM workflow_instances wi WHERE wi.tenant_id=o.tenant_id AND wi.entity_type='offer' AND wi.entity_id=o.id ORDER BY wi.created_at DESC LIMIT 1) AS approval_status,
              (SELECT oc.id FROM onboarding_cases oc WHERE oc.offer_id=o.id LIMIT 1) AS onboarding_case_id
       FROM offers o JOIN candidates c ON c.id=o.candidate_id LEFT JOIN job_requisitions r ON r.id=o.requisition_id LEFT JOIN org_units og ON og.id=o.org_unit_id LEFT JOIN users u ON u.id=o.created_by
       WHERE ${where} ORDER BY o.created_at DESC LIMIT $${p2.length - 1} OFFSET $${p2.length}`, p2)).rows;
    const counts: Record<string, number> = {};
    for (const row of (await db.query(`SELECT status, count(*)::int AS c FROM offers WHERE tenant_id=$1 GROUP BY status`, [ctx.tenantId])).rows) counts[row.status] = row.c;
    return { items, total, page, pageSize, counts };
  });

  app.get('/api/offers/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:read');
    const { id } = req.params as any;
    const offer = await db.one(
      `SELECT o.*, c.name AS candidate_name, c.avatar_color, c.phone AS candidate_phone, c.email AS candidate_email, c.current_company, c.current_title, c.expected_salary, c.years_experience,
              r.title AS requisition_title, r.req_no, r.hiring_manager_id, r.status AS requisition_status, og.name AS org_name, og.path AS org_path, p.name AS position_name, u.name AS created_by_name,
              (SELECT oc.id FROM onboarding_cases oc WHERE oc.offer_id=o.id LIMIT 1) AS onboarding_case_id
       FROM offers o JOIN candidates c ON c.id=o.candidate_id LEFT JOIN job_requisitions r ON r.id=o.requisition_id LEFT JOIN org_units og ON og.id=o.org_unit_id LEFT JOIN positions p ON p.id=o.position_id LEFT JOIN users u ON u.id=o.created_by
       WHERE o.id=$1 AND o.tenant_id=$2`, [id, ctx.tenantId]);
    if (!offer) throw notFound('Offer');
    const workflow = await getLatestForEntity(db, ctx.tenantId, 'offer', id);
    return { offer, workflow };
  });

  const offerSchema = z.object({
    job_title: optStr(80), grade: optStr(20),
    salary_monthly: z.coerce.number().int().min(1000, '月薪不能低于 1000 元').max(10_000_000, '月薪数值过大'),
    salary_months: z.coerce.number().int().min(12, '年薪月数不能少于 12').max(24, '年薪月数不能超过 24').default(12),
    bonus_target: z.preprocess(nn, z.coerce.number().int().min(0).max(10_000_000).default(0)),
    employment_type: z.enum(['full_time', 'part_time', 'intern', 'dispatch']).optional(),
    probation_months: z.coerce.number().int().min(0).max(6).default(3),
    planned_hire_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '预计入职日期格式应为 YYYY-MM-DD'),
    location: optStr(80), offer_letter: optStr(20000), expires_at: optStr(40),
  });

  app.post('/api/offers', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'offer:write');
    const body = parse(z.object({ application_id: z.string().uuid('请选择候选人') }).merge(offerSchema), req.body);
    const application = await db.one(
      `SELECT a.*, c.name AS candidate_name, c.email AS candidate_email, c.phone AS candidate_phone, r.title AS req_title, r.grade AS req_grade, r.position_id AS req_position_id, r.org_unit_id AS req_org_unit_id, r.employment_type AS req_employment_type, r.location AS req_location, r.status AS req_status, r.hiring_manager_id
       FROM applications a JOIN candidates c ON c.id=a.candidate_id JOIN job_requisitions r ON r.id=a.requisition_id WHERE a.id=$1 AND a.tenant_id=$2`, [body.application_id, ctx.tenantId]);
    if (!application) throw badRequest('应聘申请不存在');
    if (application.status !== 'active') throw badRequest('该应聘申请已结束，不能创建 Offer');
    if (!['interview', 'offer'].includes(application.stage)) throw badRequest('仅面试中或 Offer 阶段的候选人可以创建 Offer');
    const existing = await db.one(`SELECT id, status FROM offers WHERE application_id=$1 AND status NOT IN ('declined','withdrawn','rejected') ORDER BY created_at DESC LIMIT 1`, [body.application_id]);
    if (existing) throw conflict(`该候选人已有进行中的 Offer（状态：${OFFER_STATUS_LABEL[existing.status] ?? existing.status}），请先处理后再新建`);
    const annual = body.salary_monthly * body.salary_months + (body.bonus_target ?? 0);
    const year = new Date().getFullYear();
    const offerNo = await nextDocNo(db, ctx.tenantId, 'offers', 'offer_no', `OFFER-${year}`);
    let expiresAt: string | null = null;
    if (body.expires_at) { const d = new Date(body.expires_at); if (Number.isNaN(d.getTime())) throw badRequest('Offer 有效期格式不正确'); expiresAt = d.toISOString(); }
    const result = await db.tx(async (tx) => {
      const offer = await tx.one(
        `INSERT INTO offers (tenant_id, offer_no, application_id, candidate_id, requisition_id, position_id, org_unit_id, job_title, grade, salary_monthly, salary_months, bonus_target, annual_salary, employment_type, probation_months, planned_hire_date, location, offer_letter, expires_at, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::date,$17,$18,$19,$20) RETURNING *`,
        [ctx.tenantId, offerNo, application.id, application.candidate_id, application.requisition_id, application.req_position_id, application.req_org_unit_id, body.job_title || application.req_title,
          body.grade ?? application.req_grade ?? null, body.salary_monthly, body.salary_months, body.bonus_target ?? 0, annual, body.employment_type ?? application.req_employment_type ?? 'full_time', body.probation_months,
          body.planned_hire_date, body.location ?? application.req_location ?? null, body.offer_letter ?? null, expiresAt, ctx.userId]);
      if (application.stage !== 'offer') {
        await tx.query(`UPDATE applications SET stage='offer', stage_changed_at=now(), updated_at=now() WHERE id=$1`, [application.id]);
        await tx.query(`INSERT INTO application_events (tenant_id, application_id, type, from_stage, to_stage, note, actor_id) VALUES ($1,$2,'stage_change',$3,'offer',$4,$5)`,
          [ctx.tenantId, application.id, application.stage, `创建 Offer ${offerNo}，自动进入 Offer 阶段`, ctx.userId]);
      }
      return offer;
    });
    await audit(db, ctx, { action: 'offer.create', entityType: 'offer', entityId: result.id, summary: `为候选人「${application.candidate_name}」创建 Offer ${offerNo}（${result.job_title}，年薪 ${(annual / 10000).toFixed(1)} 万）`, detail: { application_id: application.id, annual_salary: annual } });
    return result;
  });

  app.patch('/api/offers/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'offer:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT * FROM offers WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('Offer');
    if (!['draft', 'rejected'].includes(cur.status)) throw badRequest('仅草稿或已驳回的 Offer 可以编辑');
    const body = parse(offerSchema.partial().extend({ job_title: optStr(80), grade: optStr(20) }), req.body);
    const m = { ...cur, ...Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)) };
    const annual = Number(m.salary_monthly) * Number(m.salary_months) + Number(m.bonus_target ?? 0);
    let expiresAt = cur.expires_at;
    if (body.expires_at !== undefined) { if (body.expires_at) { const d = new Date(body.expires_at); if (Number.isNaN(d.getTime())) throw badRequest('Offer 有效期格式不正确'); expiresAt = d.toISOString(); } else expiresAt = null; }
    const row = await db.one(
      `UPDATE offers SET job_title=$3, grade=$4, salary_monthly=$5, salary_months=$6, bonus_target=$7, annual_salary=$8, employment_type=$9, probation_months=$10, planned_hire_date=$11::date, location=$12, offer_letter=$13, expires_at=$14, updated_at=now() WHERE id=$1 AND tenant_id=$2 RETURNING *`,
      [id, ctx.tenantId, m.job_title, m.grade ?? null, m.salary_monthly, m.salary_months, m.bonus_target ?? 0, annual, m.employment_type, m.probation_months, m.planned_hire_date, m.location ?? null, m.offer_letter ?? null, expiresAt]);
    await audit(db, ctx, { action: 'offer.update', entityType: 'offer', entityId: id, summary: `更新 Offer ${cur.offer_no}（${row.job_title}，年薪 ${(annual / 10000).toFixed(1)} 万）` });
    return row;
  });

  app.post('/api/offers/:id/submit', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'offer:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT o.*, c.name AS candidate_name, r.hiring_manager_id, r.title AS requisition_title, og.name AS org_name FROM offers o JOIN candidates c ON c.id=o.candidate_id LEFT JOIN job_requisitions r ON r.id=o.requisition_id LEFT JOIN org_units og ON og.id=o.org_unit_id WHERE o.id=$1 AND o.tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('Offer');
    if (!['draft', 'rejected'].includes(cur.status)) throw badRequest('仅草稿或已驳回的 Offer 可以提交审批');
    if (!cur.salary_monthly || cur.salary_monthly <= 0) throw badRequest('请先填写月薪');
    if (!cur.planned_hire_date) throw badRequest('请先填写预计入职日期');
    if (!cur.hiring_manager_id) throw badRequest('关联的招聘需求未指定用人部门负责人，无法确定审批人');
    const hm = await db.one(`SELECT e.id, e.name, e.user_id FROM employees e WHERE e.id=$1 AND e.tenant_id=$2`, [cur.hiring_manager_id, ctx.tenantId]);
    if (!hm) throw badRequest('用人部门负责人不存在');
    if (!hm.user_id) throw badRequest(`用人部门负责人「${hm.name}」尚未绑定系统账号，无法作为审批人`);
    const result = await db.tx(async (tx) => {
      await tx.query(`UPDATE offers SET status='pending_approval', updated_at=now() WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
      const wf = await startWorkflow(tx, ctx, {
        definitionCode: 'offer_approval', entityType: 'offer', entityId: id,
        title: `Offer 审批：${cur.candidate_name} · ${cur.job_title}`,
        summary: `年薪 ${(cur.annual_salary / 10000).toFixed(1)} 万 · 预计入职 ${toDateOnly(cur.planned_hire_date)} · ${cur.org_name ?? ''}`,
        payload: { offer_id: id, offer_no: cur.offer_no, application_id: cur.application_id, candidate_name: cur.candidate_name, job_title: cur.job_title, annual_salary: cur.annual_salary, salary_monthly: cur.salary_monthly, salary_months: cur.salary_months, planned_hire_date: toDateOnly(cur.planned_hire_date), hiring_manager_id: cur.hiring_manager_id, org_unit_id: cur.org_unit_id, department: cur.org_name ?? '' },
      });
      const fresh = await tx.one(`SELECT status FROM offers WHERE id=$1`, [id]);
      await audit(tx, ctx, { action: 'offer.submit', entityType: 'offer', entityId: id, summary: `提交 Offer ${cur.offer_no}（${cur.candidate_name}）审批，年薪 ${(cur.annual_salary / 10000).toFixed(1)} 万`, detail: { instance_id: wf?.id, annual_salary: cur.annual_salary } });
      return { status: fresh.status, workflow: wf };
    });
    return result;
  });

  app.post('/api/offers/:id/send', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'offer:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT o.*, c.name AS candidate_name, c.email AS candidate_email FROM offers o JOIN candidates c ON c.id=o.candidate_id WHERE o.id=$1 AND o.tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('Offer');
    if (cur.status !== 'approved') throw badRequest('仅审批通过的 Offer 可以发出');
    const expiresAt = cur.expires_at ?? new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
    const row = await db.one(`UPDATE offers SET status='sent', sent_at=now(), expires_at=$3, updated_at=now() WHERE id=$1 AND tenant_id=$2 RETURNING *`, [id, ctx.tenantId, expiresAt]);
    await audit(db, ctx, { action: 'offer.send', entityType: 'offer', entityId: id, summary: `向候选人「${cur.candidate_name}」发出 Offer ${cur.offer_no}（${cur.job_title}），有效期至 ${new Date(expiresAt).toLocaleDateString('zh-CN')}` });
    if (cur.created_by && cur.created_by !== ctx.userId) await notify(db, ctx.tenantId, cur.created_by, { type: 'info', title: `Offer 已发出：${cur.candidate_name}`, body: `${ctx.userName} 发出了 Offer ${cur.offer_no}，等待候选人反馈`, link: `/recruiting/offers?focus=${id}` });
    return row;
  });

  app.post('/api/offers/:id/respond', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'offer:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT o.*, c.name AS candidate_name, r.title AS requisition_title FROM offers o JOIN candidates c ON c.id=o.candidate_id LEFT JOIN job_requisitions r ON r.id=o.requisition_id WHERE o.id=$1 AND o.tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('Offer');
    if (cur.status !== 'sent') throw badRequest('仅已发出的 Offer 可以登记候选人反馈');
    const body = parse(z.object({ decision: z.enum(['accepted', 'declined']), note: optStr(500) }), req.body);
    if (body.decision === 'accepted') {
      const result = await db.tx(async (tx) => {
        await tx.query(`UPDATE offers SET status='accepted', responded_at=now(), updated_at=now() WHERE id=$1`, [id]);
        await tx.query(`UPDATE applications SET stage='hired', status='hired', stage_changed_at=now(), updated_at=now() WHERE id=$1`, [cur.application_id]);
        await tx.query(`INSERT INTO application_events (tenant_id, application_id, type, from_stage, to_stage, note, actor_id) VALUES ($1,$2,'offer_accepted','offer','hired',$3,$4)`,
          [ctx.tenantId, cur.application_id, body.note || `候选人接受 Offer ${cur.offer_no}`, ctx.userId]);
        if (cur.requisition_id) {
          const reqRow = await tx.one(`SELECT id, headcount, filled_count, status FROM job_requisitions WHERE id=$1 FOR UPDATE`, [cur.requisition_id]);
          if (reqRow) {
            const newFilled = Math.min(reqRow.headcount, reqRow.filled_count + 1);
            const newStatus = newFilled >= reqRow.headcount ? 'closed' : reqRow.status;
            await tx.query(`UPDATE job_requisitions SET filled_count=$2, status=$3, updated_at=now() WHERE id=$1`, [reqRow.id, newFilled, newStatus]);
          }
        }
        const onboardingCase = await createOnboardingFromOffer(tx, ctx, cur);
        await audit(tx, ctx, { action: 'offer.accepted', entityType: 'offer', entityId: id, summary: `候选人「${cur.candidate_name}」接受 Offer ${cur.offer_no}（${cur.job_title}），已自动发起入职流程 ${onboardingCase.case_no}`, detail: { application_id: cur.application_id, onboarding_case_id: onboardingCase.id } });
        await audit(tx, ctx, { action: 'onboarding.create', entityType: 'onboarding_case', entityId: onboardingCase.id, summary: `候选人「${cur.candidate_name}」接受 Offer，自动创建入职流程 ${onboardingCase.case_no}，预计 ${toDateOnly(cur.planned_hire_date)} 入职`, detail: { offer_id: id, offer_no: cur.offer_no } });
        return { offer: await tx.one(`SELECT * FROM offers WHERE id=$1`, [id]), onboarding_case: onboardingCase };
      });
      const hrUsers = (await db.query(`SELECT DISTINCT u.id FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id WHERE u.tenant_id=$1 AND r.tenant_id=$1 AND r.code='hr_admin' AND u.status='active'`, [ctx.tenantId])).rows;
      const targets = new Set<string>([result.onboarding_case.manager_id ? '' : '', cur.created_by, ...hrUsers.map((u) => u.id)].filter(Boolean) as string[]);
      const manager = result.onboarding_case.manager_id ? await db.one(`SELECT user_id FROM employees WHERE id=$1`, [result.onboarding_case.manager_id]) : null;
      if (manager?.user_id) targets.add(manager.user_id);
      targets.delete(ctx.userId);
      for (const uid of targets) await notify(db, ctx.tenantId, uid, { type: 'success', title: `候选人已接受 Offer：${cur.candidate_name}`, body: `${cur.candidate_name} 已接受「${cur.job_title}」Offer，入职流程 ${result.onboarding_case.case_no} 已自动创建，预计 ${toDateOnly(cur.planned_hire_date)} 入职`, link: `/onboarding/${result.onboarding_case.id}` });
      return { ok: true, status: 'accepted', onboarding_case_id: result.onboarding_case.id, case_no: result.onboarding_case.case_no };
    }
    await db.tx(async (tx) => {
      await tx.query(`UPDATE offers SET status='declined', responded_at=now(), updated_at=now() WHERE id=$1`, [id]);
      await tx.query(`INSERT INTO application_events (tenant_id, application_id, type, from_stage, to_stage, note, actor_id) VALUES ($1,$2,'offer_declined','offer','offer',$3,$4)`, [ctx.tenantId, cur.application_id, body.note || `候选人拒绝 Offer ${cur.offer_no}`, ctx.userId]);
    });
    await audit(db, ctx, { action: 'offer.declined', entityType: 'offer', entityId: id, summary: `候选人「${cur.candidate_name}」拒绝 Offer ${cur.offer_no}（${cur.job_title}）${body.note ? '，备注：' + body.note : ''}`, detail: { application_id: cur.application_id } });
    if (cur.created_by && cur.created_by !== ctx.userId) await notify(db, ctx.tenantId, cur.created_by, { type: 'warning', title: `候选人拒绝了 Offer：${cur.candidate_name}`, body: `${cur.candidate_name} 拒绝了「${cur.job_title}」Offer ${cur.offer_no}${body.note ? '，备注：' + body.note : ''}。可重新联系或继续寻访其他候选人。`, link: `/recruiting/offers?focus=${id}` });
    return { ok: true, status: 'declined' };
  });

  app.post('/api/offers/:id/withdraw', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'offer:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT o.*, c.name AS candidate_name FROM offers o JOIN candidates c ON c.id=o.candidate_id WHERE o.id=$1 AND o.tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('Offer');
    if (!['pending_approval', 'approved', 'sent'].includes(cur.status)) throw badRequest('仅审批中、待发出或已发出的 Offer 可以撤回');
    if (cur.status === 'pending_approval') {
      const inst = await db.one(`SELECT id FROM workflow_instances WHERE tenant_id=$1 AND entity_type='offer' AND entity_id=$2 AND status='running' ORDER BY created_at DESC LIMIT 1`, [ctx.tenantId, id]);
      if (inst) await withdrawInstance(db, ctx, inst.id);
    }
    await db.query(`UPDATE offers SET status='withdrawn', updated_at=now() WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    await audit(db, ctx, { action: 'offer.withdraw', entityType: 'offer', entityId: id, summary: `撤回 Offer ${cur.offer_no}（候选人「${cur.candidate_name}」，${cur.job_title}）` });
    return { ok: true, status: 'withdrawn' };
  });

  app.delete('/api/offers/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'offer:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT * FROM offers WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('Offer');
    if (cur.status !== 'draft') throw badRequest('仅草稿状态的 Offer 可以删除');
    const wf = await db.one(`SELECT count(*)::int AS c FROM workflow_instances WHERE tenant_id=$1 AND entity_type='offer' AND entity_id=$2`, [ctx.tenantId, id]);
    if (wf.c > 0) throw conflict('该 Offer 已有审批记录，不能删除，可改为撤回');
    await db.query(`DELETE FROM offers WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    await audit(db, ctx, { action: 'offer.delete', entityType: 'offer', entityId: id, summary: `删除 Offer 草稿 ${cur.offer_no}（${cur.job_title}）` });
    return { ok: true };
  });

  /* ================================================================== Offer 模板 */

  app.get('/api/offer-templates', async (req) => {
    const ctx = req.ctx; requireAnyPerm(ctx, ['offer:write', 'recruiting:read']);
    const items = (await db.query(
      `SELECT t.*, u.name AS created_by_name FROM offer_templates t LEFT JOIN users u ON u.id=t.created_by
       WHERE t.tenant_id=$1 ORDER BY t.created_at DESC`, [ctx.tenantId])).rows;
    return { items };
  });

  app.post('/api/offer-templates', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'offer:write');
    const body = parse(offerTemplateSchema, req.body);
    const name = body.name.trim();
    const jobTitle = body.job_title.trim();
    const dup = await db.one(`SELECT id FROM offer_templates WHERE tenant_id=$1 AND name=$2`, [ctx.tenantId, name]);
    if (dup) throw conflict('模板名称已存在');
    let row: any;
    try {
      row = await db.one(
        `INSERT INTO offer_templates (tenant_id, name, job_title, grade, salary_monthly, salary_months, bonus_target, employment_type, probation_months, location, validity_days, body_template, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
        [ctx.tenantId, name, jobTitle, body.grade ?? null, body.salary_monthly, body.salary_months, body.bonus_target ?? 0,
          body.employment_type, body.probation_months, body.location ?? null, body.validity_days, body.body_template ?? null, ctx.userId]);
    } catch (e: any) {
      if (e?.code === '23505') throw conflict('模板名称已存在');
      throw e;
    }
    await audit(db, ctx, { action: 'offer.template_create', entityType: 'offer_template', entityId: row.id, summary: `创建 Offer 模板「${row.name}」（${row.job_title}，月薪 ¥${row.salary_monthly}）` });
    return row;
  });

  app.patch('/api/offer-templates/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'offer:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT * FROM offer_templates WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('Offer 模板');
    const raw = (req.body ?? {}) as Record<string, any>;
    const body = parse(offerTemplateSchema.partial(), raw);
    const m: any = { ...cur };
    // 只覆盖本次显式提交的字段（避免 partial() 的默认值把未提交的字段重置掉）
    const patch = pickSubmittedTemplateFields(raw, body as any);
    for (const [k, v] of Object.entries(patch)) m[k] = v;
    if (typeof m.name === 'string') m.name = m.name.trim();
    if (typeof m.job_title === 'string') m.job_title = m.job_title.trim();
    if (!m.name) throw badRequest('模板名称不能为空');
    if (!m.job_title) throw badRequest('职位名称不能为空');
    if (m.name !== cur.name) {
      const dup = await db.one(`SELECT id FROM offer_templates WHERE tenant_id=$1 AND name=$2 AND id<>$3`, [ctx.tenantId, m.name, id]);
      if (dup) throw conflict('模板名称已存在');
    }
    let row: any;
    try {
      row = await db.one(
        `UPDATE offer_templates SET name=$3, job_title=$4, grade=$5, salary_monthly=$6, salary_months=$7, bonus_target=$8, employment_type=$9, probation_months=$10, location=$11, validity_days=$12, body_template=$13, updated_at=now()
         WHERE id=$1 AND tenant_id=$2 RETURNING *`,
        [id, ctx.tenantId, m.name, m.job_title, m.grade ?? null, m.salary_monthly, m.salary_months, m.bonus_target ?? 0,
          m.employment_type, m.probation_months, m.location ?? null, m.validity_days, m.body_template ?? null]);
    } catch (e: any) {
      if (e?.code === '23505') throw conflict('模板名称已存在');
      throw e;
    }
    await audit(db, ctx, { action: 'offer.template_update', entityType: 'offer_template', entityId: id, summary: `更新 Offer 模板「${row.name}」（${row.job_title}）` });
    return row;
  });

  app.delete('/api/offer-templates/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'offer:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT * FROM offer_templates WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('Offer 模板');
    await db.query(`DELETE FROM offer_templates WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    await audit(db, ctx, { action: 'offer.template_delete', entityType: 'offer_template', entityId: id, summary: `删除 Offer 模板「${cur.name}」` });
    return { ok: true };
  });

  /* ================================================================== 批量发放 */

  app.post('/api/offers/batch', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'offer:write');
    const body = parse(offerBatchSchema, req.body);
    const reqRow = await db.one(`SELECT * FROM job_requisitions WHERE id=$1 AND tenant_id=$2`, [body.requisition_id, ctx.tenantId]);
    if (!reqRow) throw notFound('招聘需求');

    let tpl: any = null;
    if (body.template_id) {
      tpl = await db.one(`SELECT * FROM offer_templates WHERE id=$1 AND tenant_id=$2`, [body.template_id, ctx.tenantId]);
      if (!tpl) throw notFound('Offer 模板');
    }

    const tenant = await db.one(`SELECT name FROM tenants WHERE id=$1`, [ctx.tenantId]);
    const company = tenant?.name ?? '北辰科技';
    const ov: any = body.overrides || {};
    const ids: string[] = [...new Set(body.candidate_ids)];
    // applications 查询占用 $1=tenant_id / $2=requisition_id，候选人查询只占用 $1=tenant_id
    const ph = ids.map((_, i) => `$${i + 3}`).join(',');
    const ph2 = ids.map((_, i) => `$${i + 2}`).join(',');

    const appRows = (await db.query(
      `SELECT a.id, a.candidate_id, a.stage, a.status, c.name AS candidate_name
       FROM applications a JOIN candidates c ON c.id=a.candidate_id
       WHERE a.tenant_id=$1 AND a.requisition_id=$2 AND a.candidate_id IN (${ph})`,
      [ctx.tenantId, body.requisition_id, ...ids])).rows;
    const appMap = new Map<string, any>(appRows.map((a: any) => [a.candidate_id, a]));
    const candRows = (await db.query(
      `SELECT id, name FROM candidates WHERE tenant_id=$1 AND id IN (${ph2})`,
      [ctx.tenantId, ...ids])).rows;
    const candMap = new Map<string, string>(candRows.map((c: any) => [c.id, c.name]));

    const reqMin = Number(reqRow.salary_min || 0);
    const reqMax = Number(reqRow.salary_max || 0);
    const reqMid = reqMin > 0 && reqMax > 0 ? Math.round((reqMin + reqMax) / 2) : reqMin;
    const defaultHireDate = toDateOnly(reqRow.expected_onboard_date) || addDays(today(), 30);
    const validityDays = Number(tpl?.validity_days ?? 7);
    const expiresAt = new Date(Date.now() + validityDays * 24 * 3600 * 1000).toISOString();
    const expiresDate = toDateOnly(expiresAt) || today();
    const year = new Date().getFullYear();

    const created: any[] = [];
    const failed: Array<{ candidate_id: string; name: string; message: string }> = [];

    for (const candidateId of ids) {
      const app = appMap.get(candidateId);
      const name = app?.candidate_name || candMap.get(candidateId) || '（未知候选人）';
      try {
        if (!app || app.status !== 'active') throw badRequest('该候选人不在此需求中');
        const existing = await db.one(
          `SELECT id, status FROM offers WHERE application_id=$1 AND status NOT IN ('declined','withdrawn','rejected') ORDER BY created_at DESC LIMIT 1`, [app.id]);
        if (existing) throw conflict(`该候选人已有进行中的 Offer（状态：${OFFER_STATUS_LABEL[existing.status] ?? existing.status}），请先处理后再批量发放`);

        let salaryMonthly = ov.salary_monthly;
        if (salaryMonthly === null || salaryMonthly === undefined) {
          const tplSalary = Number(tpl?.salary_monthly || 0);
          salaryMonthly = tplSalary > 0 ? tplSalary : reqMid;
        }
        salaryMonthly = Number(salaryMonthly);
        if (!salaryMonthly || salaryMonthly <= 0) throw badRequest('未设置月薪，无法生成 Offer，请检查 Offer 模板或招聘需求的薪资区间');
        const salaryMonths = Number(ov.salary_months ?? tpl?.salary_months ?? 12);
        const bonusTarget = Number(ov.bonus_target ?? tpl?.bonus_target ?? 0);
        const jobTitle = String(ov.job_title ?? tpl?.job_title ?? reqRow.title ?? '').trim();
        if (!jobTitle) throw badRequest('未设置 Offer 职位名称');
        const grade = ov.grade ?? tpl?.grade ?? reqRow.grade ?? null;
        const location = ov.location ?? tpl?.location ?? reqRow.location ?? null;
        const employmentType = tpl?.employment_type ?? reqRow.employment_type ?? 'full_time';
        const probationMonths = Number(tpl?.probation_months ?? 3);
        const plannedHireDate = String(ov.planned_hire_date ?? defaultHireDate);
        const annual = salaryMonthly * salaryMonths + bonusTarget;

        const letterVars = buildOfferLetterVars({
          name, job_title: jobTitle, grade, company,
          salary_monthly: salaryMonthly, salary_months: salaryMonths, bonus_target: bonusTarget, annual,
          planned_hire_date: plannedHireDate, expires_at: expiresDate,
        });
        const letter = tpl?.body_template
          ? renderOfferLetter(tpl.body_template, letterVars)
          : buildDefaultOfferLetter({
            name, job_title: jobTitle, grade, company,
            salary_monthly: salaryMonthly, salary_months: salaryMonths, bonus_target: bonusTarget, annual,
            probation_months: probationMonths, planned_hire_date: plannedHireDate, expires_at: expiresDate,
          });

        const offerNo = await nextDocNo(db, ctx.tenantId, 'offers', 'offer_no', `OFFER-${year}`);
        const row = await db.tx(async (tx) => {
          const offer = await tx.one(
            `INSERT INTO offers (tenant_id, offer_no, application_id, candidate_id, requisition_id, position_id, org_unit_id, job_title, grade, salary_monthly, salary_months, bonus_target, annual_salary, employment_type, probation_months, planned_hire_date, location, offer_letter, expires_at, status, sent_at, created_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::date,$17,$18,$19,$20,$21,$22) RETURNING *`,
            [ctx.tenantId, offerNo, app.id, app.candidate_id, reqRow.id, reqRow.position_id, reqRow.org_unit_id, jobTitle, grade,
              salaryMonthly, salaryMonths, bonusTarget, annual, employmentType, probationMonths, plannedHireDate, location,
              letter, expiresAt, body.send ? 'sent' : 'draft', body.send ? new Date().toISOString() : null, ctx.userId]);
          if (app.stage !== 'offer') {
            await tx.query(`UPDATE applications SET stage='offer', stage_changed_at=now(), updated_at=now() WHERE id=$1`, [app.id]);
            await tx.query(`INSERT INTO application_events (tenant_id, application_id, type, from_stage, to_stage, note, actor_id) VALUES ($1,$2,'stage_change',$3,'offer',$4,$5)`,
              [ctx.tenantId, app.id, app.stage, `批量发放 Offer ${offerNo}，自动进入 Offer 阶段`, ctx.userId]);
          }
          if (body.send) {
            const summary = letter.length > 160 ? `${letter.slice(0, 160)}…` : letter;
            await tx.query(
              `INSERT INTO message_deliveries (tenant_id, channel, category, target_type, target_id, target_name, subject, body, status, provider, source, sent_at, created_by)
               VALUES ($1,'email','offer','candidate',$2,$3,$4,$5,'sent','local-sim','offer_batch',now(),$6)`,
              [ctx.tenantId, app.candidate_id, name, `Offer：${jobTitle}`, summary, ctx.userId]);
          }
          return offer;
        });
        created.push({ ...row, candidate_name: name, requisition_title: reqRow.title });
      } catch (e: any) {
        failed.push({ candidate_id: candidateId, name, message: e?.message || '生成 Offer 失败' });
      }
    }

    await audit(db, ctx, {
      action: 'offer.batch_create',
      entityType: 'requisition',
      entityId: reqRow.id,
      summary: `在招聘需求「${reqRow.req_no} ${reqRow.title}」下批量发放 Offer ${created.length} 份${body.send ? '（已发出）' : '（草稿）'}${failed.length ? `，失败 ${failed.length} 份` : ''}`,
      detail: { requisition_id: reqRow.id, req_no: reqRow.req_no, template_id: body.template_id ?? null, created: created.length, failed: failed.length, send: !!body.send },
    });
    return { total: ids.length, created, failed };
  });
}
