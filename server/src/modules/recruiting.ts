import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/driver.js';
import { audit, badRequest, conflict, notFound, notify, parseJson, requirePerm, today } from '../lib/util.js';
import { UPLOAD_BODY_LIMIT, deleteUpload, isParseableName, parseResumeText, readUpload, readUploadText, saveUpload } from '../lib/uploads.js';
import { mergeCustomFields, parse, paging } from '../lib/validation.js';
import { getLatestForEntity, getInstance } from '../lib/workflow.js';

const nn = (v: any) => (v === '' || v === undefined ? null : v);
const optStr = (max: number) => z.preprocess(nn, z.string().max(max).nullable().optional());
const optInt = (min: number, max: number) => z.preprocess(nn, z.coerce.number().int().min(min).max(max).nullable().optional());
const optNum = (min: number, max: number) => z.preprocess(nn, z.coerce.number().min(min).max(max).nullable().optional());
const dateStr = z.preprocess(nn, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD').nullable().optional());
const AVATAR_COLORS = ['#4f46e5', '#0891b2', '#059669', '#d97706', '#dc2626', '#7c3aed', '#db2777', '#2563eb', '#0d9488', '#ea580c'];
const SOURCES = ['official', 'boss', 'liepin', 'referral', 'headhunter', 'campus', 'other'] as const;
export const STAGE_LABEL: Record<string, string> = { applied: '新简历', screening: '筛选', interview: '面试', offer: 'Offer', hired: '已录用', rejected: '已淘汰', withdrawn: '已放弃' };

export async function recruitingRoutes(app: FastifyInstance, db: Db): Promise<void> {
  /* ================================================================== 招聘需求 */
  app.get('/api/requisitions', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:read');
    const q = req.query as any; const { page, pageSize, offset } = paging(q);
    const params: any[] = [ctx.tenantId]; let where = 'r.tenant_id=$1';
    if (q.q) { params.push(`%${String(q.q).trim()}%`); where += ` AND (r.title ILIKE $${params.length} OR r.req_no ILIKE $${params.length})`; }
    if (q.status && q.status !== 'all') { params.push(q.status); where += ` AND r.status=$${params.length}`; }
    if (q.priority && q.priority !== 'all') { params.push(q.priority); where += ` AND r.priority=$${params.length}`; }
    if (q.orgUnitId) { params.push(q.orgUnitId); where += ` AND r.org_unit_id IN (SELECT id FROM org_units WHERE tenant_id=$1 AND path LIKE COALESCE((SELECT path FROM org_units WHERE id=$${params.length} AND tenant_id=$1), '###') || '%')`; }
    const total = (await db.one(`SELECT count(*)::int AS c FROM job_requisitions r WHERE ${where}`, params))!.c;
    const p2 = [...params, pageSize, offset];
    const items = (await db.query(
      `SELECT r.*, o.name AS org_name, p.name AS position_name, u.name AS owner_name, hm.name AS hiring_manager_name,
              (SELECT count(*)::int FROM applications a WHERE a.requisition_id=r.id AND a.status IN ('active','hired')) AS applicant_count,
              (SELECT count(*)::int FROM applications a WHERE a.requisition_id=r.id AND a.stage='offer' AND a.status='active') AS offer_count,
              (SELECT wi.status FROM workflow_instances wi WHERE wi.tenant_id=r.tenant_id AND wi.entity_type='requisition' AND wi.entity_id=r.id ORDER BY wi.created_at DESC LIMIT 1) AS approval_status
       FROM job_requisitions r LEFT JOIN org_units o ON o.id=r.org_unit_id LEFT JOIN positions p ON p.id=r.position_id
       LEFT JOIN users u ON u.id=r.owner_id LEFT JOIN employees hm ON hm.id=r.hiring_manager_id
       WHERE ${where} ORDER BY r.created_at DESC, r.req_no DESC LIMIT $${p2.length - 1} OFFSET $${p2.length}`, p2)).rows.map((r) => ({ ...r, custom: parseJson(r.custom, {}) }));
    const counts: Record<string, number> = {};
    for (const row of (await db.query(`SELECT status, count(*)::int AS c FROM job_requisitions WHERE tenant_id=$1 GROUP BY status`, [ctx.tenantId])).rows) counts[row.status] = row.c;
    return { items, total, page, pageSize, counts };
  });

  app.get('/api/requisitions/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:read');
    const { id } = req.params as any;
    const reqRow = await db.one(
      `SELECT r.*, o.name AS org_name, p.name AS position_name, u.name AS owner_name, hm.name AS hiring_manager_name, hm.avatar_color AS hiring_manager_color, cu.name AS created_by_name
       FROM job_requisitions r LEFT JOIN org_units o ON o.id=r.org_unit_id LEFT JOIN positions p ON p.id=r.position_id
       LEFT JOIN users u ON u.id=r.owner_id LEFT JOIN employees hm ON hm.id=r.hiring_manager_id LEFT JOIN users cu ON cu.id=r.created_by
       WHERE r.id=$1 AND r.tenant_id=$2`, [id, ctx.tenantId]);
    if (!reqRow) throw notFound('招聘需求');
    const applications = (await db.query(
      `SELECT a.id, a.stage, a.status, a.source, a.applied_at, a.stage_changed_at, a.rejection_reason, a.candidate_id, c.name AS candidate_name, c.current_title, c.current_company, c.avatar_color, c.years_experience, c.expected_salary, c.phone, c.email, u.name AS owner_name
       FROM applications a JOIN candidates c ON c.id=a.candidate_id LEFT JOIN users u ON u.id=a.owner_id
       WHERE a.requisition_id=$1 AND a.tenant_id=$2 ORDER BY a.applied_at DESC`, [id, ctx.tenantId])).rows;
    const workflow = await getLatestForEntity(db, ctx.tenantId, 'requisition', id);
    return { requisition: { ...reqRow, custom: parseJson(reqRow.custom, {}) }, applications, workflow };
  });

  const reqSchema = z.object({
    title: z.string().min(1, '职位名称不能为空').max(80),
    org_unit_id: z.string().uuid('请选择用人部门'), position_id: z.string().uuid('请选择职位'),
    grade: optStr(20), headcount: z.coerce.number().int().min(1, '招聘人数至少 1 人').max(200).default(1),
    employment_type: z.enum(['full_time', 'part_time', 'intern', 'dispatch']).default('full_time'),
    location: optStr(60), salary_min: optInt(0, 10_000_000), salary_max: optInt(0, 10_000_000),
    priority: z.enum(['normal', 'high', 'urgent']).default('normal'), reason: z.string().min(1).max(40).default('new_headcount'),
    job_description: optStr(8000), requirements: optStr(8000), hiring_manager_id: z.preprocess(nn, z.string().uuid().nullable().optional()),
    expected_onboard_date: dateStr, custom: z.record(z.string(), z.any()).optional(),
  });

  app.post('/api/requisitions', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:write');
    const body = parse(reqSchema, req.body);
    await validateReqRefs(db, ctx.tenantId, body);
    const custom = await mergeCustomFields(db, ctx.tenantId, 'job_requisition', body.custom ?? {}, {}, 'create');
    const year = new Date().getFullYear();
    const reqNo = await nextReqNo(db, ctx.tenantId, year);
    const row = await db.one(
      `INSERT INTO job_requisitions (tenant_id, req_no, title, org_unit_id, position_id, grade, headcount, employment_type, location, salary_min, salary_max, priority, reason, job_description, requirements, status, owner_id, hiring_manager_id, expected_onboard_date, custom, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'draft',$16,$17,$18::date,$19::jsonb,$16) RETURNING *`,
      [ctx.tenantId, reqNo, body.title, body.org_unit_id, body.position_id, body.grade ?? null, body.headcount, body.employment_type, body.location ?? null,
        body.salary_min ?? null, body.salary_max ?? null, body.priority, body.reason, body.job_description ?? null, body.requirements ?? null, ctx.userId, body.hiring_manager_id ?? null, body.expected_onboard_date ?? null, JSON.stringify(custom)]);
    await audit(db, ctx, { action: 'requisition.create', entityType: 'requisition', entityId: row.id, summary: `新建招聘需求 ${reqNo}「${body.title}」，计划招聘 ${body.headcount} 人` });
    return row;
  });

  app.patch('/api/requisitions/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT * FROM job_requisitions WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('招聘需求');
    if (!['draft', 'rejected', 'paused'].includes(cur.status)) throw badRequest('仅草稿、已驳回或已暂停的需求可以编辑');
    const body = parse(reqSchema.partial(), req.body);
    const merged = { ...cur, ...Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)) };
    await validateReqRefs(db, ctx.tenantId, merged);
    if (merged.headcount < cur.filled_count) throw badRequest(`招聘人数不能小于已到岗人数（${cur.filled_count} 人）`);
    let custom = parseJson(cur.custom, {});
    if (body.custom !== undefined) custom = await mergeCustomFields(db, ctx.tenantId, 'job_requisition', body.custom, custom, 'update');
    const row = await db.one(
      `UPDATE job_requisitions SET title=$3, org_unit_id=$4, position_id=$5, grade=$6, headcount=$7, employment_type=$8, location=$9, salary_min=$10, salary_max=$11, priority=$12, reason=$13,
              job_description=$14, requirements=$15, hiring_manager_id=$16, expected_onboard_date=$17::date, custom=$18::jsonb, updated_at=now()
       WHERE id=$1 AND tenant_id=$2 RETURNING *`,
      [id, ctx.tenantId, merged.title, merged.org_unit_id, merged.position_id, merged.grade ?? null, merged.headcount, merged.employment_type, merged.location ?? null, merged.salary_min ?? null, merged.salary_max ?? null,
        merged.priority, merged.reason, merged.job_description ?? null, merged.requirements ?? null, merged.hiring_manager_id ?? null, merged.expected_onboard_date ?? null, JSON.stringify(custom)]);
    await audit(db, ctx, { action: 'requisition.update', entityType: 'requisition', entityId: id, summary: `更新招聘需求 ${cur.req_no}「${row.title}」` });
    return row;
  });

  app.post('/api/requisitions/:id/submit', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT r.*, o.name AS org_name, p.name AS position_name FROM job_requisitions r LEFT JOIN org_units o ON o.id=r.org_unit_id LEFT JOIN positions p ON p.id=r.position_id WHERE r.id=$1 AND r.tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('招聘需求');
    if (!['draft', 'rejected'].includes(cur.status)) throw badRequest('仅草稿或已驳回的需求可以提交审批');
    if (!cur.hiring_manager_id) throw badRequest('请先指定用人部门负责人，再提交审批');
    const hm = await db.one(`SELECT id, name, user_id FROM employees WHERE id=$1 AND tenant_id=$2`, [cur.hiring_manager_id, ctx.tenantId]);
    if (!hm) throw badRequest('用人部门负责人不存在');
    if (!hm.user_id) throw badRequest(`用人部门负责人「${hm.name}」尚未绑定系统账号，无法作为审批人`);
    const result = await db.tx(async (tx) => {
      await tx.query(`UPDATE job_requisitions SET status='pending_approval', updated_at=now() WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
      const wf = await startReqWorkflow(tx, ctx, cur);
      const fresh = await tx.one(`SELECT status FROM job_requisitions WHERE id=$1`, [id]);
      await audit(tx, ctx, { action: 'requisition.submit', entityType: 'requisition', entityId: id, summary: `提交招聘需求 ${cur.req_no}「${cur.title}」审批（${cur.headcount} 人）`, detail: { instance_id: wf?.id } });
      return { status: fresh.status, workflow: wf };
    });
    return result;
  });

  app.post('/api/requisitions/:id/pause', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT * FROM job_requisitions WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('招聘需求');
    if (cur.status !== 'open') throw badRequest('仅招聘中的需求可以暂停');
    await db.query(`UPDATE job_requisitions SET status='paused', updated_at=now() WHERE id=$1`, [id]);
    await audit(db, ctx, { action: 'requisition.pause', entityType: 'requisition', entityId: id, summary: `暂停招聘需求 ${cur.req_no}「${cur.title}」` });
    return { ok: true, status: 'paused' };
  });

  app.post('/api/requisitions/:id/resume', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT * FROM job_requisitions WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('招聘需求');
    if (cur.status !== 'paused') throw badRequest('仅已暂停的需求可以恢复招聘');
    await db.query(`UPDATE job_requisitions SET status='open', updated_at=now() WHERE id=$1`, [id]);
    await audit(db, ctx, { action: 'requisition.resume', entityType: 'requisition', entityId: id, summary: `恢复招聘需求 ${cur.req_no}「${cur.title}」` });
    return { ok: true, status: 'open' };
  });

  app.post('/api/requisitions/:id/close', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT * FROM job_requisitions WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('招聘需求');
    if (!['open', 'paused'].includes(cur.status)) throw badRequest('仅招聘中或已暂停的需求可以关闭');
    await db.query(`UPDATE job_requisitions SET status='closed', updated_at=now() WHERE id=$1`, [id]);
    await audit(db, ctx, { action: 'requisition.close', entityType: 'requisition', entityId: id, summary: `关闭招聘需求 ${cur.req_no}「${cur.title}」` });
    return { ok: true, status: 'closed' };
  });

  app.post('/api/requisitions/:id/reopen', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT * FROM job_requisitions WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('招聘需求');
    if (cur.status !== 'closed') throw badRequest('仅已关闭的需求可以重新开启');
    if (cur.filled_count >= cur.headcount) throw badRequest('该需求编制已招满，如需继续招聘请先编辑增加招聘人数');
    await db.query(`UPDATE job_requisitions SET status='open', updated_at=now() WHERE id=$1`, [id]);
    await audit(db, ctx, { action: 'requisition.reopen', entityType: 'requisition', entityId: id, summary: `重新开启招聘需求 ${cur.req_no}「${cur.title}」` });
    return { ok: true, status: 'open' };
  });

  app.delete('/api/requisitions/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT * FROM job_requisitions WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('招聘需求');
    if (cur.status !== 'draft') throw badRequest('仅草稿状态的需求可以删除');
    const apps = await db.one(`SELECT count(*)::int AS c FROM applications WHERE requisition_id=$1`, [id]);
    if (apps.c > 0) throw conflict('该需求下已有候选人申请，不能删除，可改为关闭');
    await db.query(`DELETE FROM workflow_instances WHERE tenant_id=$1 AND entity_type='requisition' AND entity_id=$2 AND status <> 'running'`, [ctx.tenantId, id]);
    await db.query(`DELETE FROM job_requisitions WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    await audit(db, ctx, { action: 'requisition.delete', entityType: 'requisition', entityId: id, summary: `删除招聘需求草稿 ${cur.req_no}「${cur.title}」` });
    return { ok: true };
  });

  /* ================================================================== 候选人 */
  app.get('/api/candidates', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:read');
    const q = req.query as any; const { page, pageSize, offset } = paging(q);
    const params: any[] = [ctx.tenantId]; let where = 'c.tenant_id=$1';
    if (q.q) { params.push(`%${String(q.q).trim()}%`); where += ` AND (c.name ILIKE $${params.length} OR c.phone ILIKE $${params.length} OR c.email ILIKE $${params.length} OR c.current_company ILIKE $${params.length} OR c.current_title ILIKE $${params.length})`; }
    if (q.source && q.source !== 'all') { params.push(q.source); where += ` AND c.source=$${params.length}`; }
    const total = (await db.one(`SELECT count(*)::int AS c FROM candidates c WHERE ${where}`, params))!.c;
    const p2 = [...params, pageSize, offset];
    const rows = (await db.query(
      `SELECT c.*, (SELECT count(*)::int FROM applications a WHERE a.candidate_id=c.id) AS application_count,
              (SELECT a.stage FROM applications a WHERE a.candidate_id=c.id ORDER BY a.applied_at DESC LIMIT 1) AS latest_stage,
              (SELECT r.title FROM applications a JOIN job_requisitions r ON r.id=a.requisition_id WHERE a.candidate_id=c.id ORDER BY a.applied_at DESC LIMIT 1) AS latest_requisition_title,
              (SELECT count(*)::int FROM candidate_attachments ca WHERE ca.candidate_id=c.id AND ca.tenant_id=c.tenant_id) AS attachment_count
       FROM candidates c WHERE ${where} ORDER BY c.created_at DESC LIMIT $${p2.length - 1} OFFSET $${p2.length}`, p2)).rows.map((c) => ({ ...c, skills: parseJson(c.skills, []), tags: parseJson(c.tags, []), custom: parseJson(c.custom, {}) }));
    return { items: rows, total, page, pageSize };
  });

  app.get('/api/candidates/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:read');
    const { id } = req.params as any;
    const c = await db.one(
      `SELECT c.*, (SELECT count(*)::int FROM candidate_attachments ca WHERE ca.candidate_id=c.id AND ca.tenant_id=c.tenant_id) AS attachment_count
       FROM candidates c WHERE c.id=$1 AND c.tenant_id=$2`, [id, ctx.tenantId]);
    if (!c) throw notFound('候选人');
    const apps = (await db.query(
      `SELECT a.id, a.stage, a.status, a.source, a.applied_at, a.stage_changed_at, a.rejection_reason, r.id AS requisition_id, r.title AS requisition_title, r.req_no, r.status AS requisition_status, o.name AS org_name
       FROM applications a JOIN job_requisitions r ON r.id=a.requisition_id LEFT JOIN org_units o ON o.id=r.org_unit_id WHERE a.candidate_id=$1 AND a.tenant_id=$2 ORDER BY a.applied_at DESC`, [id, ctx.tenantId])).rows;
    const defs = (await db.query(`SELECT * FROM custom_fields WHERE tenant_id=$1 AND entity_type='candidate' ORDER BY sort_order`, [ctx.tenantId])).rows;
    return { candidate: { ...c, skills: parseJson(c.skills, []), tags: parseJson(c.tags, []), custom: parseJson(c.custom, {}) }, applications: apps, custom_fields: defs.map((d) => ({ ...d, options: parseJson(d.options, []) })) };
  });

  const candidateSchema = z.object({
    name: z.string().min(1, '姓名不能为空').max(40), gender: z.preprocess(nn, z.enum(['male', 'female', 'other']).nullable().optional()),
    email: z.preprocess(nn, z.string().email('邮箱格式不正确').nullable().optional()), phone: optStr(30),
    current_company: optStr(80), current_title: optStr(80), years_experience: optNum(0, 60), education: optStr(20), school: optStr(80), major: optStr(80),
    source: z.enum(SOURCES).default('other'), resume_summary: optStr(6000), skills: z.array(z.string().max(30)).max(30).default([]),
    expected_salary: optInt(0, 10_000_000), current_salary: optInt(0, 10_000_000), location: optStr(60), avatar_color: optStr(20),
    tags: z.array(z.string().max(20)).max(20).default([]), custom: z.record(z.string(), z.any()).optional(),
  });

  app.post('/api/candidates', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:write');
    const body = parse(candidateSchema, req.body);
    const custom = await mergeCustomFields(db, ctx.tenantId, 'candidate', body.custom ?? {}, {}, 'create');
    const row = await db.one(
      `INSERT INTO candidates (tenant_id, name, gender, email, phone, current_company, current_title, years_experience, education, school, major, source, resume_summary, skills, expected_salary, current_salary, location, avatar_color, tags, custom)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17,$18,$19::jsonb,$20::jsonb) RETURNING *`,
      [ctx.tenantId, body.name, body.gender ?? null, body.email ?? null, body.phone ?? null, body.current_company ?? null, body.current_title ?? null, body.years_experience ?? null,
        body.education ?? null, body.school ?? null, body.major ?? null, body.source, body.resume_summary ?? null, JSON.stringify(body.skills), body.expected_salary ?? null, body.current_salary ?? null,
        body.location ?? null, body.avatar_color || AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)], JSON.stringify(body.tags), JSON.stringify(custom)]);
    await audit(db, ctx, { action: 'candidate.create', entityType: 'candidate', entityId: row.id, summary: `新建候选人「${body.name}」${body.current_title ? '（' + body.current_title + '）' : ''}` });
    return { ...row, skills: body.skills, tags: body.tags, custom };
  });

  app.patch('/api/candidates/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT * FROM candidates WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('候选人');
    const body = parse(candidateSchema.partial(), req.body);
    let custom = parseJson(cur.custom, {});
    if (body.custom !== undefined) custom = await mergeCustomFields(db, ctx.tenantId, 'candidate', body.custom, custom, 'update');
    const m = { ...cur, ...Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)) };
    const row = await db.one(
      `UPDATE candidates SET name=$3, gender=$4, email=$5, phone=$6, current_company=$7, current_title=$8, years_experience=$9, education=$10, school=$11, major=$12, source=$13, resume_summary=$14, skills=$15::jsonb, expected_salary=$16, current_salary=$17, location=$18, tags=$19::jsonb, custom=$20::jsonb, updated_at=now()
       WHERE id=$1 AND tenant_id=$2 RETURNING *`,
      [id, ctx.tenantId, m.name, m.gender ?? null, m.email ?? null, m.phone ?? null, m.current_company ?? null, m.current_title ?? null, m.years_experience ?? null, m.education ?? null, m.school ?? null, m.major ?? null,
        m.source, m.resume_summary ?? null, JSON.stringify(body.skills ?? parseJson(cur.skills, [])), m.expected_salary ?? null, m.current_salary ?? null, m.location ?? null, JSON.stringify(body.tags ?? parseJson(cur.tags, [])), JSON.stringify(custom)]);
    await audit(db, ctx, { action: 'candidate.update', entityType: 'candidate', entityId: id, summary: `更新候选人「${row.name}」资料` });
    return { ...row, skills: parseJson(row.skills, []), tags: parseJson(row.tags, []), custom };
  });

  app.delete('/api/candidates/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT * FROM candidates WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('候选人');
    const apps = await db.one(`SELECT count(*)::int AS c FROM applications WHERE candidate_id=$1`, [id]);
    if (apps.c > 0) throw conflict('该候选人已有应聘记录，不能删除');
    await db.query(`DELETE FROM candidates WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    await audit(db, ctx, { action: 'candidate.delete', entityType: 'candidate', entityId: id, summary: `删除候选人「${cur.name}」` });
    return { ok: true };
  });

  /* ================================================================== 候选人简历附件 */
  const attachmentSchema = z.object({
    file_name: z.string().min(1, '文件名不能为空').max(200),
    mime_type: z.preprocess(nn, z.string().max(120).nullable().optional()),
    data_base64: z.string().min(1, '附件内容不能为空'),
    kind: z.enum(['resume', 'portfolio', 'other']).default('resume'),
  });

  const attachmentFields = `id, candidate_id, kind, file_name, mime_type, size_bytes, sha256, parsed_summary, created_at`;

  app.post('/api/candidates/:id/attachments', { bodyLimit: UPLOAD_BODY_LIMIT }, async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:write');
    const { id } = req.params as any;
    const cand = await db.one(`SELECT id, name FROM candidates WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!cand) throw notFound('候选人');
    const body = parse(attachmentSchema, req.body);
    const saved = await saveUpload({
      tenantId: ctx.tenantId, fileName: body.file_name, mimeType: body.mime_type,
      dataBase64: body.data_base64, kind: body.kind,
    });
    const row = await db.one(
      `INSERT INTO candidate_attachments (tenant_id, candidate_id, kind, file_name, stored_name, mime_type, size_bytes, storage_path, sha256, uploaded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING ${attachmentFields}`,
      [ctx.tenantId, id, saved.kind, saved.fileName, saved.storedName, saved.mimeType, saved.sizeBytes, saved.storagePath, saved.sha256, ctx.userId]);
    await audit(db, ctx, {
      action: 'candidate.attachment.upload', entityType: 'candidate_attachment', entityId: row.id,
      summary: `上传候选人 ${cand.name} 的附件 ${saved.fileName}`,
      detail: { candidate_id: id, size_bytes: saved.sizeBytes, kind: saved.kind },
    });
    return row;
  });

  app.get('/api/candidates/:id/attachments', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:read');
    const { id } = req.params as any;
    const cand = await db.one(`SELECT id FROM candidates WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!cand) throw notFound('候选人');
    const items = (await db.query(
      `SELECT ${attachmentFields} FROM candidate_attachments WHERE candidate_id=$1 AND tenant_id=$2 ORDER BY created_at DESC`,
      [id, ctx.tenantId])).rows;
    return { items };
  });

  app.get('/api/attachments/:id/download', async (req, reply) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:read');
    const { id } = req.params as any;
    const row = await db.one(
      `SELECT a.*, c.name AS candidate_name FROM candidate_attachments a JOIN candidates c ON c.id=a.candidate_id
       WHERE a.id=$1 AND a.tenant_id=$2`, [id, ctx.tenantId]);
    if (!row) throw notFound('附件');
    const buf = await readUpload(row.storage_path);
    await audit(db, ctx, {
      action: 'candidate.attachment.download', entityType: 'candidate_attachment', entityId: row.id,
      summary: `下载候选人 ${row.candidate_name} 的附件 ${row.file_name}`,
    });
    return reply
      .header('Content-Type', row.mime_type || 'application/octet-stream')
      .header('Content-Length', String(buf.length))
      .header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(row.file_name)}`)
      .send(buf);
  });

  /* 附件的「删除 / 解析」两个接口本身没有请求体：单独开一个作用域，
     放一个宽松的 JSON 解析器 —— 客户端误带 `content-type: application/json` 且 body 为空时，
     Fastify 默认会直接报 400（FST_ERR_CTP_EMPTY_JSON_BODY），这里统一把空 body 视为 {}。 */
  await app.register(async (scope) => {
    scope.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
      const text = typeof body === 'string' ? body.trim() : '';
      if (!text) return done(null, {});
      try { done(null, JSON.parse(text)); } catch { done(badRequest('请求体不是合法的 JSON')); }
    });

    scope.delete('/api/attachments/:id', async (req) => {
      const ctx = req.ctx; requirePerm(ctx, 'recruiting:write');
      const { id } = req.params as any;
      const row = await db.one(
        `SELECT a.*, c.name AS candidate_name FROM candidate_attachments a JOIN candidates c ON c.id=a.candidate_id
         WHERE a.id=$1 AND a.tenant_id=$2`, [id, ctx.tenantId]);
      if (!row) throw notFound('附件');
      await deleteUpload(row.storage_path);
      await db.query(`DELETE FROM candidate_attachments WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
      await audit(db, ctx, {
        action: 'candidate.attachment.delete', entityType: 'candidate_attachment', entityId: id,
        summary: `删除候选人 ${row.candidate_name} 的附件 ${row.file_name}`,
      });
      return { ok: true };
    });

    scope.post('/api/candidates/:id/attachments/:attachmentId/parse', async (req) => {
      const ctx = req.ctx; requirePerm(ctx, 'recruiting:write');
      const { id, attachmentId } = req.params as any;
      const cand = await db.one(`SELECT id, name, skills FROM candidates WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
      if (!cand) throw notFound('候选人');
      const att = await db.one(
        `SELECT * FROM candidate_attachments WHERE id=$1 AND candidate_id=$2 AND tenant_id=$3`,
        [attachmentId, id, ctx.tenantId]);
      if (!att) throw notFound('附件');
      if (!isParseableName(att.file_name)) throw badRequest('该格式暂不支持解析');
      const text = await readUploadText(att.storage_path);
      const parsed = parseResumeText(text, cand.name);
      const merged = Array.from(new Set([...(parseJson<string[]>(cand.skills, []) ?? []), ...parsed.skills]));
      await db.query(`UPDATE candidates SET resume_summary=$3, skills=$4::jsonb, updated_at=now() WHERE id=$1 AND tenant_id=$2`,
        [id, ctx.tenantId, parsed.summary, JSON.stringify(merged)]);
      await db.query(`UPDATE candidate_attachments SET parsed_summary=$2 WHERE id=$1 AND tenant_id=$3`,
        [attachmentId, parsed.summary, ctx.tenantId]);
      await audit(db, ctx, {
        action: 'candidate.attachment.parse', entityType: 'candidate_attachment', entityId: attachmentId,
        summary: `解析候选人 ${cand.name} 的附件 ${att.file_name} 并回填简历摘要`,
        detail: { skills: parsed.skills },
      });
      return {
        summary: parsed.summary,
        email: parsed.email,
        phone: parsed.phone,
        years_experience: parsed.yearsExperience,
        education: parsed.education,
        skills: parsed.skills,
        candidate_skills: merged,
      };
    });
  });

  /* ================================================================== 申请 / 招聘流程 */
  app.get('/api/applications', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:read');
    const q = req.query as any; const { page, pageSize, offset } = paging(q, { page: 1, pageSize: 50, max: 500 });
    const params: any[] = [ctx.tenantId]; let where = 'a.tenant_id=$1';
    if (q.requisitionId) { params.push(q.requisitionId); where += ` AND a.requisition_id=$${params.length}`; }
    if (q.stage && q.stage !== 'all') { params.push(q.stage); where += ` AND a.stage=$${params.length}`; }
    if (q.status && q.status !== 'all') { params.push(q.status); where += ` AND a.status=$${params.length}`; }
    if (q.q) { params.push(`%${String(q.q).trim()}%`); where += ` AND (c.name ILIKE $${params.length} OR c.current_title ILIKE $${params.length} OR c.current_company ILIKE $${params.length})`; }
    const total = (await db.one(`SELECT count(*)::int AS c FROM applications a JOIN candidates c ON c.id=a.candidate_id WHERE ${where}`, params))!.c;
    const p2 = [...params, pageSize, offset];
    const items = (await db.query(
      `SELECT a.id, a.stage, a.status, a.source, a.owner_id, a.rejection_reason, a.rejection_stage, a.applied_at, a.stage_changed_at, a.updated_at,
              a.candidate_id, c.name AS candidate_name, c.avatar_color, c.current_title, c.current_company, c.years_experience, c.expected_salary, c.phone, c.email, c.skills, c.education, c.school, c.resume_summary,
              a.requisition_id, r.title AS requisition_title, r.req_no, r.status AS requisition_status, r.priority, r.hiring_manager_id, r.headcount, r.filled_count, o.name AS org_name, u.name AS owner_name,
              (SELECT count(*)::int FROM interviews i WHERE i.application_id=a.id AND i.status <> 'cancelled') AS interview_count,
              (SELECT o2.id FROM offers o2 WHERE o2.application_id=a.id ORDER BY o2.created_at DESC LIMIT 1) AS latest_offer_id,
              (SELECT o2.status FROM offers o2 WHERE o2.application_id=a.id ORDER BY o2.created_at DESC LIMIT 1) AS latest_offer_status
       FROM applications a JOIN candidates c ON c.id=a.candidate_id JOIN job_requisitions r ON r.id=a.requisition_id
       LEFT JOIN org_units o ON o.id=r.org_unit_id LEFT JOIN users u ON u.id=a.owner_id
       WHERE ${where} ORDER BY a.stage_changed_at DESC, a.applied_at DESC LIMIT $${p2.length - 1} OFFSET $${p2.length}`, p2)).rows.map((r) => ({ ...r, skills: parseJson(r.skills, []) }));
    return { items, total, page, pageSize };
  });

  app.get('/api/applications/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:read');
    const { id } = req.params as any;
    const appRow = await db.one(
      `SELECT a.*, r.title AS requisition_title, r.req_no, r.status AS requisition_status, r.headcount, r.filled_count, r.hiring_manager_id, r.org_unit_id, r.position_id, r.grade AS req_grade, r.employment_type AS req_employment_type, r.location AS req_location, r.job_description, r.requirements, r.salary_min, r.salary_max, r.priority,
              o.name AS org_name, p.name AS position_name, u.name AS owner_name, r.owner_id AS req_owner_id
       FROM applications a JOIN job_requisitions r ON r.id=a.requisition_id LEFT JOIN org_units o ON o.id=r.org_unit_id LEFT JOIN positions p ON p.id=r.position_id LEFT JOIN users u ON u.id=a.owner_id
       WHERE a.id=$1 AND a.tenant_id=$2`, [id, ctx.tenantId]);
    if (!appRow) throw notFound('应聘申请');
    const candidate = await db.one(`SELECT * FROM candidates WHERE id=$1 AND tenant_id=$2`, [appRow.candidate_id, ctx.tenantId]);
    const interviews = (await db.query(`SELECT * FROM interviews WHERE application_id=$1 AND tenant_id=$2 ORDER BY round ASC, scheduled_at ASC`, [id, ctx.tenantId])).rows;
    const evaluations = (await db.query(`SELECT e.*, u.name AS interviewer_name, u.title AS interviewer_title FROM interview_evaluations e JOIN users u ON u.id=e.interviewer_id WHERE e.application_id=$1 AND e.tenant_id=$2 ORDER BY e.submitted_at DESC`, [id, ctx.tenantId])).rows;
    const events = (await db.query(`SELECT e.*, u.name AS actor_name FROM application_events e LEFT JOIN users u ON u.id=e.actor_id WHERE e.application_id=$1 AND e.tenant_id=$2 ORDER BY e.created_at DESC, e.id DESC`, [id, ctx.tenantId])).rows;
    const users = (await db.query(`SELECT id, name, title, email FROM users WHERE tenant_id=$1`, [ctx.tenantId])).rows;
    const userMap = new Map(users.map((u) => [u.id, u]));
    const offers = (await db.query(`SELECT id, offer_no, status, salary_monthly, salary_months, bonus_target, annual_salary, planned_hire_date, created_at FROM offers WHERE application_id=$1 AND tenant_id=$2 ORDER BY created_at DESC`, [id, ctx.tenantId])).rows;
    const enrichedInterviews = interviews.map((i) => {
      const ids: string[] = parseJson(i.interviewer_ids, []);
      return { ...i, interviewer_ids: ids, interviewers: ids.map((uid) => userMap.get(uid)).filter(Boolean).map((u: any) => ({ id: u.id, name: u.name, title: u.title })) };
    });
    return {
      application: appRow,
      candidate: candidate ? { ...candidate, skills: parseJson(candidate.skills, []), tags: parseJson(candidate.tags, []), custom: parseJson(candidate.custom, {}) } : null,
      interviews: enrichedInterviews, evaluations, events, offers,
    };
  });

  app.post('/api/applications', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:write');
    const body = parse(z.object({ candidate_id: z.string().uuid(), requisition_id: z.string().uuid(), source: z.string().max(30).optional(), owner_id: z.string().uuid().optional() }), req.body);
    const cand = await db.one(`SELECT * FROM candidates WHERE id=$1 AND tenant_id=$2`, [body.candidate_id, ctx.tenantId]);
    if (!cand) throw badRequest('候选人不存在');
    const reqRow = await db.one(`SELECT * FROM job_requisitions WHERE id=$1 AND tenant_id=$2`, [body.requisition_id, ctx.tenantId]);
    if (!reqRow) throw badRequest('招聘需求不存在');
    if (reqRow.status !== 'open') throw badRequest('仅招聘中的需求可以添加候选人');
    const dup = await db.one(`SELECT id FROM applications WHERE candidate_id=$1 AND requisition_id=$2`, [body.candidate_id, body.requisition_id]);
    if (dup) throw conflict('该候选人已投递此职位，无需重复添加');
    const appRow = await addApplication(db, ctx, cand, reqRow, body.source ?? cand.source, body.owner_id ?? ctx.userId, '录入简历');
    await audit(db, ctx, { action: 'application.create', entityType: 'application', entityId: appRow.id, summary: `将候选人「${cand.name}」加入「${reqRow.title}」（${reqRow.req_no}）招聘流程` });
    return appRow;
  });

  // 一步完成：在某个招聘需求下录入新候选人并自动创建申请
  app.post('/api/requisitions/:id/applicants', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:write');
    const { id } = req.params as any;
    const reqRow = await db.one(`SELECT * FROM job_requisitions WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!reqRow) throw notFound('招聘需求');
    if (reqRow.status !== 'open') throw badRequest('仅招聘中的需求可以添加候选人');
    const body = parse(candidateSchema, req.body);
    const custom = await mergeCustomFields(db, ctx.tenantId, 'candidate', body.custom ?? {}, {}, 'create');
    const created = await db.tx(async (tx) => {
      const cand = await tx.one(
        `INSERT INTO candidates (tenant_id, name, gender, email, phone, current_company, current_title, years_experience, education, school, major, source, resume_summary, skills, expected_salary, current_salary, location, avatar_color, tags, custom)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17,$18,$19::jsonb,$20::jsonb) RETURNING *`,
        [ctx.tenantId, body.name, body.gender ?? null, body.email ?? null, body.phone ?? null, body.current_company ?? null, body.current_title ?? null, body.years_experience ?? null,
          body.education ?? null, body.school ?? null, body.major ?? null, body.source, body.resume_summary ?? null, JSON.stringify(body.skills), body.expected_salary ?? null, body.current_salary ?? null,
          body.location ?? null, body.avatar_color || AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)], JSON.stringify(body.tags), JSON.stringify(custom)]);
      const appRow = await addApplication(tx, ctx, cand, reqRow, body.source, ctx.userId, '录入简历');
      return { cand, appRow };
    });
    await audit(db, ctx, { action: 'application.create', entityType: 'application', entityId: created.appRow.id, summary: `将新候选人「${body.name}」加入「${reqRow.title}」（${reqRow.req_no}）招聘流程`, detail: { candidate_id: created.cand.id } });
    return { application: created.appRow, candidate: created.cand };
  });

  app.patch('/api/applications/:id/stage', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:write');
    const { id } = req.params as any;
    const appRow = await db.one(`SELECT a.*, c.name AS candidate_name, r.title AS requisition_title, r.req_no FROM applications a JOIN candidates c ON c.id=a.candidate_id JOIN job_requisitions r ON r.id=a.requisition_id WHERE a.id=$1 AND a.tenant_id=$2`, [id, ctx.tenantId]);
    if (!appRow) throw notFound('应聘申请');
    if (appRow.status !== 'active') throw badRequest('该应聘申请已结束（淘汰/放弃/已录用），不能再推进');
    const body = parse(z.object({ stage: z.enum(['screening', 'interview', 'offer', 'rejected', 'withdrawn']), note: optStr(500), rejection_reason: optStr(300) }), req.body);
    const order: Record<string, number> = { applied: 0, screening: 1, interview: 2, offer: 3 };
    const from = appRow.stage;
    let newStage = body.stage, newStatus = 'active', rejectionStage: string | null = null;
    if (body.stage === 'rejected') {
      if (!body.rejection_reason) throw badRequest('请填写淘汰原因');
      newStatus = 'rejected'; rejectionStage = from;
    } else if (body.stage === 'withdrawn') {
      newStatus = 'withdrawn';
    } else {
      if (!(body.stage in order) || !(from in order) || order[body.stage] <= order[from]) throw badRequest(`不能从「${STAGE_LABEL[from] ?? from}」变更为「${STAGE_LABEL[body.stage] ?? body.stage}」，请按流程逐阶段推进`);
      if (from === 'interview' && body.stage === 'offer') {
        // 进入 Offer 阶段：允许，后续由 Offer 模块创建 Offer 单据
      }
    }
    await db.tx(async (tx) => {
      await tx.query(`UPDATE applications SET stage=$2, status=$3, rejection_reason=$4, rejection_stage=$5, stage_changed_at=now(), updated_at=now() WHERE id=$1`,
        [id, newStage, newStatus, body.stage === 'rejected' ? body.rejection_reason : (body.note ?? null), rejectionStage]);
      await tx.query(`INSERT INTO application_events (tenant_id, application_id, type, from_stage, to_stage, note, actor_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [ctx.tenantId, id, body.stage === 'rejected' ? 'rejected' : body.stage === 'withdrawn' ? 'withdrawn' : 'stage_change', from, newStage, body.stage === 'rejected' ? body.rejection_reason : (body.note ?? null), ctx.userId]);
    });
    const summary = body.stage === 'rejected'
      ? `淘汰候选人「${appRow.candidate_name}」（${appRow.requisition_title} · ${appRow.req_no}），原因：${body.rejection_reason}`
      : body.stage === 'withdrawn'
        ? `将候选人「${appRow.candidate_name}」标记为放弃（${appRow.requisition_title}）`
        : `将候选人「${appRow.candidate_name}」从「${STAGE_LABEL[from]}」推进到「${STAGE_LABEL[newStage]}」（${appRow.requisition_title}）`;
    await audit(db, ctx, { action: 'application.stage', entityType: 'application', entityId: id, summary, detail: { from, to: newStage, status: newStatus, note: body.note ?? null } });
    return { ok: true, stage: newStage, status: newStatus };
  });

  /* ================================================================== 面试 */
  app.post('/api/applications/:id/interviews', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:write');
    const { id } = req.params as any;
    const appRow = await db.one(`SELECT a.*, c.name AS candidate_name, r.title AS requisition_title, r.req_no FROM applications a JOIN candidates c ON c.id=a.candidate_id JOIN job_requisitions r ON r.id=a.requisition_id WHERE a.id=$1 AND a.tenant_id=$2`, [id, ctx.tenantId]);
    if (!appRow) throw notFound('应聘申请');
    if (appRow.status !== 'active') throw badRequest('该应聘申请已结束，不能安排面试');
    if (!['applied', 'screening', 'interview'].includes(appRow.stage)) throw badRequest('仅新简历、筛选或面试阶段的候选人可以安排面试');
    const body = parse(z.object({
      round: optInt(1, 9), title: z.string().min(1, '请填写面试名称').max(60), mode: z.enum(['onsite', 'video', 'phone']).default('onsite'),
      scheduled_at: z.string().min(1, '请选择面试时间'), duration_min: z.coerce.number().int().min(15, '面试时长至少 15 分钟').max(480).default(60),
      location: optStr(120), interviewer_ids: z.array(z.string().uuid()).min(1, '至少选择一位面试官'), notes: optStr(1000),
    }), req.body);
    const when = new Date(body.scheduled_at);
    if (Number.isNaN(when.getTime())) throw badRequest('面试时间格式不正确');
    const users = (await db.query(`SELECT id, name, title, email FROM users WHERE tenant_id=$1 AND status='active' AND id = ANY($2::uuid[])`, [ctx.tenantId, body.interviewer_ids])).rows;
    if (users.length !== new Set(body.interviewer_ids).size) throw badRequest('包含无效或已停用的面试官');
    const last = await db.one(`SELECT max(round) AS r FROM interviews WHERE application_id=$1`, [id]);
    const round = body.round ?? ((last?.r ?? 0) + 1);
    const interviewerIds = Array.from(new Set(body.interviewer_ids));
    const result = await db.tx(async (tx) => {
      const iv = await tx.one(
        `INSERT INTO interviews (tenant_id, application_id, round, title, mode, scheduled_at, duration_min, location, interviewer_ids, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11) RETURNING *`,
        [ctx.tenantId, id, round, body.title, body.mode, when.toISOString(), body.duration_min, body.location ?? null, JSON.stringify(interviewerIds), body.notes ?? null, ctx.userId]);
      if (appRow.stage !== 'interview') {
        await tx.query(`UPDATE applications SET stage='interview', stage_changed_at=now(), updated_at=now() WHERE id=$1`, [id]);
        await tx.query(`INSERT INTO application_events (tenant_id, application_id, type, from_stage, to_stage, note, actor_id) VALUES ($1,$2,'stage_change',$3,'interview',$4,$5)`,
          [ctx.tenantId, id, appRow.stage, `安排面试「${body.title}」，自动进入面试阶段`, ctx.userId]);
      }
      return iv;
    });
    const whenText = formatDateTime(when);
    for (const u of users) {
      await notify(db, ctx.tenantId, u.id, { type: 'interview', title: `面试邀请：${appRow.candidate_name} · ${body.title}`, body: `${whenText} · ${body.location || modeLabel(body.mode)} · 应聘「${appRow.requisition_title}」`, link: `/recruiting/pipeline?application=${id}` });
    }
    await audit(db, ctx, { action: 'interview.schedule', entityType: 'application', entityId: id, summary: `为「${appRow.candidate_name}」安排第 ${round} 轮面试「${body.title}」，时间 ${whenText}，面试官：${users.map((u) => u.name).join('、')}`, detail: { interview_id: result.id, requisition: appRow.req_no } });
    return { ...result, interviewer_ids: interviewerIds, interviewers: users.map((u) => ({ id: u.id, name: u.name, title: u.title })) };
  });

  app.patch('/api/interviews/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'recruiting:write');
    const { id } = req.params as any;
    const cur = await db.one(`SELECT i.*, a.candidate_id, c.name AS candidate_name, r.title AS requisition_title FROM interviews i JOIN applications a ON a.id=i.application_id JOIN candidates c ON c.id=a.candidate_id JOIN job_requisitions r ON r.id=a.requisition_id WHERE i.id=$1 AND i.tenant_id=$2`, [id, ctx.tenantId]);
    if (!cur) throw notFound('面试安排');
    const body = parse(z.object({
      round: optInt(1, 9), title: optStr(60), mode: z.preprocess(nn, z.enum(['onsite', 'video', 'phone']).nullable().optional()), scheduled_at: optStr(50),
      duration_min: optInt(15, 480), location: optStr(120), interviewer_ids: z.array(z.string().uuid()).min(1).optional(), notes: optStr(1000),
      status: z.preprocess(nn, z.enum(['scheduled', 'completed', 'cancelled', 'no_show']).nullable().optional()),
    }), req.body);
    if (body.status && ['completed', 'cancelled', 'no_show'].includes(body.status) && cur.status !== 'scheduled') throw badRequest('仅待面试的安排可以变更状态');
    if (body.status === 'scheduled' && cur.status !== 'cancelled') throw badRequest('仅已取消的面试可以重新安排');
    let scheduledAt = cur.scheduled_at;
    if (body.scheduled_at) { const d = new Date(body.scheduled_at); if (Number.isNaN(d.getTime())) throw badRequest('面试时间格式不正确'); scheduledAt = d.toISOString(); }
    let interviewerIds: string[] = parseJson(cur.interviewer_ids, []);
    let interviewerNames: string[] = [];
    if (body.interviewer_ids) {
      const users = (await db.query(`SELECT id, name FROM users WHERE tenant_id=$1 AND status='active' AND id = ANY($2::uuid[])`, [ctx.tenantId, body.interviewer_ids])).rows;
      if (users.length !== new Set(body.interviewer_ids).size) throw badRequest('包含无效或已停用的面试官');
      interviewerIds = Array.from(new Set(body.interviewer_ids)); interviewerNames = users.map((u) => u.name);
    }
    const row = await db.one(
      `UPDATE interviews SET round=$3, title=$4, mode=$5, scheduled_at=$6, duration_min=$7, location=$8, interviewer_ids=$9::jsonb, notes=$10, status=$11, updated_at=now() WHERE id=$1 AND tenant_id=$2 RETURNING *`,
      [id, ctx.tenantId, body.round ?? cur.round, body.title ?? cur.title, body.mode ?? cur.mode, scheduledAt, body.duration_min ?? cur.duration_min, body.location !== undefined ? body.location : cur.location,
        JSON.stringify(interviewerIds), body.notes !== undefined ? body.notes : cur.notes, body.status ?? cur.status]);
    const action = body.status === 'cancelled' ? '取消面试' : body.status === 'completed' ? '完成面试' : body.status === 'no_show' ? '标记候选人未到场' : body.status === 'scheduled' && cur.status === 'cancelled' ? '重新安排面试' : '调整面试安排';
    await audit(db, ctx, { action: 'interview.update', entityType: 'application', entityId: cur.application_id, summary: `${action}：${cur.candidate_name} · ${row.title}（${cur.requisition_title}）`, detail: { interview_id: id, status: row.status } });
    if (body.status === 'cancelled' && cur.status === 'scheduled') {
      for (const uid of interviewerIds) {
        if (uid === ctx.userId) continue;
        await notify(db, ctx.tenantId, uid, { type: 'interview', title: `面试已取消：${cur.candidate_name} · ${row.title}`, body: `${ctx.userName} 取消了原定于 ${formatDateTime(new Date(cur.scheduled_at))} 的面试`, link: `/recruiting/pipeline?application=${cur.application_id}` });
      }
    }
    return { ...row, interviewer_ids: interviewerIds, interviewer_names: interviewerNames };
  });

  app.post('/api/interviews/:id/evaluations', async (req) => {
    const ctx = req.ctx;
    const { id } = req.params as any;
    const iv = await db.one(`SELECT i.*, a.candidate_id, c.name AS candidate_name, r.title AS requisition_title FROM interviews i JOIN applications a ON a.id=i.application_id JOIN candidates c ON c.id=a.candidate_id JOIN job_requisitions r ON r.id=a.requisition_id WHERE i.id=$1 AND i.tenant_id=$2`, [id, ctx.tenantId]);
    if (!iv) throw notFound('面试安排');
    const ids: string[] = parseJson(iv.interviewer_ids, []);
    if (!ids.includes(ctx.userId) && !ctx.permissions.has('*')) throw badRequest('只有本场面试的面试官可以提交评估');
    if (iv.status === 'cancelled') throw badRequest('面试已取消，不能提交评估');
    const body = parse(z.object({
      overall_score: z.coerce.number().int().min(1, '评分范围 1-5').max(5, '评分范围 1-5'),
      recommendation: z.enum(['strong_yes', 'yes', 'neutral', 'no', 'strong_no']),
      strengths: optStr(2000), concerns: optStr(2000), notes: optStr(2000),
    }), req.body);
    const row = await db.one(
      `INSERT INTO interview_evaluations (tenant_id, interview_id, application_id, interviewer_id, overall_score, recommendation, strengths, concerns, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (interview_id, interviewer_id) DO UPDATE SET overall_score=EXCLUDED.overall_score, recommendation=EXCLUDED.recommendation, strengths=EXCLUDED.strengths, concerns=EXCLUDED.concerns, notes=EXCLUDED.notes, submitted_at=now()
       RETURNING *`,
      [ctx.tenantId, id, iv.application_id, ctx.userId, body.overall_score, body.recommendation, body.strengths ?? null, body.concerns ?? null, body.notes ?? null]);
    if (iv.status === 'scheduled') await db.query(`UPDATE interviews SET status='completed', updated_at=now() WHERE id=$1`, [id]);
    const recLabel: Record<string, string> = { strong_yes: '强烈推荐', yes: '推荐', neutral: '待定', no: '不推荐', strong_no: '强烈不推荐' };
    await audit(db, ctx, { action: 'interview.evaluate', entityType: 'application', entityId: iv.application_id, summary: `${ctx.userName} 提交「${iv.candidate_name}」第 ${iv.round} 轮面试评估：${body.overall_score} 分（${recLabel[body.recommendation]}）`, detail: { interview_id: id, evaluation_id: row.id } });
    return row;
  });
}

/* ------------------------------------------------------------------ 内部工具 */
function modeLabel(mode: string): string { return mode === 'video' ? '视频面试' : mode === 'phone' ? '电话面试' : '现场面试'; }
function formatDateTime(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function validateReqRefs(db: Db, tenantId: string, body: any): Promise<void> {
  const org = await db.one(`SELECT id FROM org_units WHERE id=$1 AND tenant_id=$2`, [body.org_unit_id, tenantId]);
  if (!org) throw badRequest('所选用人部门不存在');
  const pos = await db.one(`SELECT id FROM positions WHERE id=$1 AND tenant_id=$2`, [body.position_id, tenantId]);
  if (!pos) throw badRequest('所选职位不存在');
  if (body.hiring_manager_id) {
    const hm = await db.one(`SELECT id FROM employees WHERE id=$1 AND tenant_id=$2`, [body.hiring_manager_id, tenantId]);
    if (!hm) throw badRequest('所选用人部门负责人不存在');
  }
  if (body.salary_min != null && body.salary_max != null && Number(body.salary_min) > Number(body.salary_max)) throw badRequest('薪资下限不能高于上限');
}

async function nextReqNo(db: Db, tenantId: string, year: number): Promise<string> {
  const prefix = `REQ-${year}`;
  const rows = (await db.query(`SELECT req_no FROM job_requisitions WHERE tenant_id=$1 AND req_no LIKE $2`, [tenantId, `${prefix}-%`])).rows;
  let max = 0;
  for (const r of rows) { const n = parseInt(String(r.req_no).slice(prefix.length + 1), 10); if (Number.isFinite(n) && n > max) max = n; }
  return `${prefix}-${String(max + 1).padStart(4, '0')}`;
}

async function startReqWorkflow(tx: Db, ctx: any, reqRow: any): Promise<any> {
  const { startWorkflow } = await import('../lib/workflow.js');
  return startWorkflow(tx, ctx, {
    definitionCode: 'requisition_approval', entityType: 'requisition', entityId: reqRow.id,
    title: `招聘需求：${reqRow.title}（${reqRow.headcount} 人）`,
    summary: `${reqRow.org_name ?? ''} · ${reqRow.position_name ?? ''} · ${reqRow.location ?? ''} · 优先级 ${reqRow.priority}`,
    payload: {
      requisition_id: reqRow.id, req_no: reqRow.req_no, title: reqRow.title, hiring_manager_id: reqRow.hiring_manager_id, priority: reqRow.priority,
      org_unit_id: reqRow.org_unit_id, org_name: reqRow.org_name, position_id: reqRow.position_id, position_name: reqRow.position_name,
      headcount: reqRow.headcount, salary_min: reqRow.salary_min, salary_max: reqRow.salary_max, location: reqRow.location,
    },
  });
}

async function addApplication(tx: Db, ctx: any, cand: any, reqRow: any, source: string, ownerId: string, note: string): Promise<any> {
  const appRow = await tx.one(
    `INSERT INTO applications (tenant_id, candidate_id, requisition_id, stage, status, source, owner_id) VALUES ($1,$2,$3,'applied','active',$4,$5) RETURNING *`,
    [ctx.tenantId, cand.id, reqRow.id, source || 'other', ownerId]);
  await tx.query(`INSERT INTO application_events (tenant_id, application_id, type, to_stage, note, actor_id) VALUES ($1,$2,'applied','applied',$3,$4)`, [ctx.tenantId, appRow.id, note, ctx.userId]);
  return appRow;
}
