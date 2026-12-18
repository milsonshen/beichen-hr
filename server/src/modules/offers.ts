import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/driver.js';
import { audit, badRequest, conflict, nextDocNo, notFound, notify, parseJson, requirePerm, toDateOnly } from '../lib/util.js';
import { parse, paging } from '../lib/validation.js';
import { getLatestForEntity, startWorkflow, withdrawInstance } from '../lib/workflow.js';
import { createOnboardingFromOffer } from '../lib/onboarding.js';

const nn = (v: any) => (v === '' || v === undefined ? null : v);
const optStr = (max: number) => z.preprocess(nn, z.string().max(max).nullable().optional());
const optInt = (min: number, max: number) => z.preprocess(nn, z.coerce.number().int().min(min).max(max).nullable().optional());
export const OFFER_STATUS_LABEL: Record<string, string> = { draft: '草稿', pending_approval: '审批中', approved: '待发出', rejected: '已驳回', sent: '已发出', accepted: '已接受', declined: '已拒绝', withdrawn: '已撤回' };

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
}
