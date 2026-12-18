import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/driver.js';
import { audit, badRequest, conflict, forbidden, nextDocNo, notFound, notify, requirePerm } from '../lib/util.js';
import { parse } from '../lib/validation.js';
import { round2 } from '../lib/p2.js';

const canManage = (ctx: any) => ctx.permissions.has('*') || ctx.permissions.has('training:manage');
const categories = ['onboarding', 'leadership', 'professional', 'compliance', 'product', 'general'] as const;
const formats = ['online', 'offline', 'blended'] as const;
const covers = ['indigo', 'violet', 'teal', 'amber', 'rose', 'sky', 'emerald', 'slate'] as const;
const dt = z.string().refine((v) => !Number.isNaN(Date.parse(v)), '时间格式无效');

async function enrollmentView(db: Db, tenantId: string, employeeId: string | null, courseId: string) {
  if (!employeeId) return null;
  const e = await db.one<any>(`SELECT * FROM training_enrollments WHERE tenant_id=$1 AND course_id=$2 AND employee_id=$3`, [tenantId, courseId, employeeId]);
  if (!e) return null;
  const prog = (await db.query<any>(`SELECT lesson_id FROM training_lesson_progress WHERE enrollment_id=$1`, [e.id])).rows.map((r) => r.lesson_id);
  return { ...e, completed_lesson_ids: prog };
}

function parseTags(v: any): string[] {
  try { const a = Array.isArray(v) ? v : JSON.parse(v || '[]'); return Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []; } catch { return []; }
}

export async function trainingRoutes(app: FastifyInstance, db: Db): Promise<void> {
  // ---------- 课程列表 / 学习中心 ----------
  app.get('/api/training/courses', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'training:read');
    const q = req.query as any;
    const params: any[] = [ctx.tenantId];
    let where = `c.tenant_id=$1 AND c.status='published'`;
    if (canManage(ctx) && q.include_all === '1') where = `c.tenant_id=$1 AND c.status<>'archived'`;
    if (q.category && q.category !== 'all') { params.push(String(q.category)); where += ` AND c.category=$${params.length}`; }
    if (q.q) { params.push(`%${String(q.q).trim()}%`); where += ` AND (c.title ILIKE $${params.length} OR c.subtitle ILIKE $${params.length} OR c.instructor_name ILIKE $${params.length} OR c.description ILIKE $${params.length})`; }
    if (q.required === '1') where += ` AND c.is_required=true`;
    const rows = (await db.query<any>(
      `SELECT c.*,
         (SELECT count(*)::int FROM training_lessons l WHERE l.course_id=c.id) AS lesson_count,
         (SELECT count(*)::int FROM training_enrollments e WHERE e.course_id=c.id AND e.status<>'dropped') AS enrolled_count,
         (SELECT count(*)::int FROM training_enrollments e WHERE e.course_id=c.id AND e.status='completed') AS completed_count
       FROM training_courses c WHERE ${where} ORDER BY c.is_required DESC, c.created_at DESC`,
      params,
    )).rows;
    const enrollmentRows = ctx.employeeId
      ? (await db.query<any>(`SELECT * FROM training_enrollments WHERE tenant_id=$1 AND employee_id=$2`, [ctx.tenantId, ctx.employeeId])).rows
      : [];
    const progRows = enrollmentRows.length
      ? (await db.query<any>(`SELECT lesson_id, enrollment_id FROM training_lesson_progress WHERE enrollment_id = ANY($1::uuid[])`, [enrollmentRows.map((e) => e.id)])).rows
      : [];
    const enMap = new Map(enrollmentRows.map((e) => [e.course_id, e]));
    const items = rows.map((c) => {
      const en = enMap.get(c.id);
      return {
        ...c, tags: parseTags(c.tags), lesson_count: Number(c.lesson_count || 0), enrolled_count: Number(c.enrolled_count || 0), completed_count: Number(c.completed_count || 0),
        is_required: !!c.is_required, enrollment: en ? { ...en, progress: Number(en.progress), completed_lesson_ids: progRows.filter((p) => p.enrollment_id === en.id).map((p) => p.lesson_id) } : null,
        can_manage: canManage(ctx),
      };
    });
    const mine = items.filter((c) => c.enrollment && c.enrollment.status !== 'dropped');
    const stats = {
      total: items.length,
      required: items.filter((c) => c.is_required).length,
      enrolled: mine.length,
      in_progress: mine.filter((c) => c.enrollment!.status === 'in_progress' || c.enrollment!.status === 'enrolled').length,
      completed: mine.filter((c) => c.enrollment!.status === 'completed').length,
      required_pending: items.filter((c) => c.is_required && (!c.enrollment || c.enrollment.status !== 'completed')).length,
      completion_rate: mine.length ? Math.round((mine.filter((c) => c.enrollment!.status === 'completed').length / mine.length) * 100) : 0,
      learning_minutes: rows.reduce((sum, c) => {
        const en = enMap.get(c.id);
        if (!en || en.status !== 'completed') return sum;
        return sum + Number(en.learning_minutes ?? c.duration_minutes ?? 0);
      }, 0),
    };
    return { items, stats, categories: categories.map((value) => ({ value })) };
  });

  // ---------- 课程详情 ----------
  app.get('/api/training/courses/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'training:read');
    const { id } = req.params as any;
    const c = await db.one<any>(`SELECT * FROM training_courses WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!c) throw notFound('课程');
    const lessons = (await db.query<any>(`SELECT * FROM training_lessons WHERE course_id=$1 AND tenant_id=$2 ORDER BY sort_order, created_at`, [id, ctx.tenantId])).rows;
    const sessionRows = (await db.query<any>(
      `SELECT s.*,
         (SELECT count(*)::int FROM training_enrollments e WHERE e.session_id=s.id AND e.status<>'dropped') AS enrolled_count
       FROM training_sessions s WHERE s.course_id=$1 AND s.tenant_id=$2 AND s.status='scheduled' ORDER BY s.start_at ASC`,
      [id, ctx.tenantId],
    )).rows.map((s) => ({ ...s, enrolled_count: Number(s.enrolled_count || 0), remaining: Math.max(0, Number(s.capacity) - Number(s.enrolled_count || 0)) }));
    const enrollment = await enrollmentView(db, ctx.tenantId, ctx.employeeId, id);
    const enrolled = Number((await db.one<any>(`SELECT count(*)::int AS c FROM training_enrollments WHERE tenant_id=$1 AND course_id=$2 AND status<>'dropped'`, [ctx.tenantId, id]))?.c ?? 0);
    const roster = (await db.query<any>(
      `SELECT en.id, en.employee_id, en.status, en.progress, en.source, en.due_date, en.note, en.enrolled_at, en.last_activity_at,
              e.name AS employee_name, e.employee_no, e.avatar_color
       FROM training_enrollments en JOIN employees e ON e.id=en.employee_id
       WHERE en.tenant_id=$1 AND en.course_id=$2 AND en.status<>'dropped'
       ORDER BY en.enrolled_at DESC`,
      [ctx.tenantId, id],
    )).rows.map((r) => ({ ...r, progress: Number(r.progress || 0) }));
    const enrollments = canManage(ctx) ? roster : roster.filter((r) => r.employee_id === ctx.employeeId);
    return { ...c, tags: parseTags(c.tags), is_required: !!c.is_required, lessons, sessions: sessionRows, enrollment, enrollments, enrolled_count: enrolled, can_manage: canManage(ctx) };
  });

  // ---------- 课程管理 ----------
  app.post('/api/training/courses', async (req) => {
    const ctx = req.ctx; if (!canManage(ctx)) throw forbidden('仅培训管理员可以创建课程');
    const lessonSchema = z.object({
      title: z.string().trim().min(2, '课时标题至少 2 个字').max(120),
      content: z.string().trim().max(2000).optional(),
      duration_minutes: z.coerce.number().int().min(1).max(600).default(15),
    });
    const body = parse(z.object({
      title: z.string().trim().min(2, '课程标题至少 2 个字').max(100), subtitle: z.string().trim().max(120).optional(), description: z.string().trim().min(5, '课程简介至少 5 个字').max(1000),
      category: z.enum(categories).default('general'), instructor_name: z.string().trim().min(2, '请填写讲师姓名').max(40), instructor_title: z.string().trim().max(80).optional(),
      format: z.enum(formats).default('online'), level: z.string().trim().max(20).default('通用'), duration_minutes: z.coerce.number().int().min(5).max(6000).default(60),
      tags: z.array(z.string().trim().max(20)).max(8).default([]), cover: z.enum(covers).default('indigo'), is_required: z.boolean().default(false),
      status: z.enum(['draft', 'published']).default('published'), lessons: z.array(lessonSchema).max(30).default([]),
    }), req.body);
    const code = await nextDocNo(db, ctx.tenantId, 'training_courses', 'code', 'TR');
    const course = await db.tx(async (tx) => {
      const created = await tx.one<any>(
        `INSERT INTO training_courses (tenant_id, code, title, subtitle, description, category, instructor_name, instructor_title, format, level, duration_minutes, tags, cover, is_required, status, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16) RETURNING *`,
        [ctx.tenantId, code, body.title, body.subtitle || null, body.description, body.category, body.instructor_name, body.instructor_title || null, body.format, body.level, body.duration_minutes, JSON.stringify(body.tags), body.cover, body.is_required, body.status, ctx.userId],
      );
      let i = 0;
      for (const l of body.lessons) {
        await tx.query(`INSERT INTO training_lessons (tenant_id, course_id, title, content, duration_minutes, sort_order) VALUES ($1,$2,$3,$4,$5,$6)`, [ctx.tenantId, created.id, l.title, l.content || null, l.duration_minutes, i++]);
      }
      return created;
    });
    await audit(db, ctx, { action: 'training.course_create', entityType: 'training_course', entityId: course.id, summary: `创建课程「${course.title}」${course.is_required ? '（必修）' : ''}` });
    return { ...course, tags: parseTags(course.tags), is_required: !!course.is_required };
  });

  app.patch('/api/training/courses/:id', async (req) => {
    const ctx = req.ctx; if (!canManage(ctx)) throw forbidden('仅培训管理员可以编辑课程');
    const { id } = req.params as any;
    const c = await db.one<any>(`SELECT * FROM training_courses WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!c) throw notFound('课程');
    const body = parse(z.object({
      title: z.string().trim().min(2).max(100).optional(), subtitle: z.string().trim().max(120).nullable().optional(), description: z.string().trim().min(5).max(1000).optional(),
      category: z.enum(categories).optional(), instructor_name: z.string().trim().min(2).max(40).optional(), instructor_title: z.string().trim().max(80).nullable().optional(),
      format: z.enum(formats).optional(), level: z.string().trim().max(20).optional(), duration_minutes: z.coerce.number().int().min(5).max(6000).optional(),
      tags: z.array(z.string().trim().max(20)).max(8).optional(), cover: z.enum(covers).optional(), is_required: z.boolean().optional(),
      status: z.enum(['draft', 'published', 'archived']).optional(),
    }), req.body);
    const row = await db.one<any>(
      `UPDATE training_courses SET
         title=COALESCE($3,title), subtitle=CASE WHEN $4::boolean THEN $5 ELSE subtitle END, description=COALESCE($6,description),
         category=COALESCE($7,category), instructor_name=COALESCE($8,instructor_name), instructor_title=CASE WHEN $9::boolean THEN $10 ELSE instructor_title END,
         format=COALESCE($11,format), level=COALESCE($12,level), duration_minutes=COALESCE($13,duration_minutes),
         tags=CASE WHEN $14::boolean THEN $15::jsonb ELSE tags END, cover=COALESCE($16,cover), is_required=COALESCE($17,is_required), status=COALESCE($18,status), updated_at=now()
       WHERE id=$1 AND tenant_id=$2 RETURNING *`,
      [id, ctx.tenantId, body.title ?? null, body.subtitle !== undefined, body.subtitle ?? null, body.description ?? null, body.category ?? null, body.instructor_name ?? null,
        body.instructor_title !== undefined, body.instructor_title ?? null, body.format ?? null, body.level ?? null, body.duration_minutes ?? null,
        body.tags !== undefined, body.tags ? JSON.stringify(body.tags) : null, body.cover ?? null, body.is_required ?? null, body.status ?? null],
    );
    if (body.status === 'archived' || body.status === 'draft') {
      await db.query(`UPDATE training_sessions SET status='cancelled' WHERE course_id=$1 AND tenant_id=$2 AND status='scheduled'`, [id, ctx.tenantId]);
    }
    await audit(db, ctx, { action: 'training.course_update', entityType: 'training_course', entityId: id, summary: `更新课程「${row.title}」` });
    return { ...row, tags: parseTags(row.tags), is_required: !!row.is_required };
  });

  app.post('/api/training/courses/:id/lessons', async (req) => {
    const ctx = req.ctx; if (!canManage(ctx)) throw forbidden('仅培训管理员可以维护课时');
    const { id } = req.params as any;
    const c = await db.one<any>(`SELECT id FROM training_courses WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!c) throw notFound('课程');
    const body = parse(z.object({
      title: z.string().trim().min(2, '课时标题至少 2 个字').max(120),
      content: z.string().trim().max(2000).optional(),
      duration_minutes: z.coerce.number().int().min(1).max(600).default(15),
    }), req.body);
    const max = await db.one<any>(`SELECT COALESCE(max(sort_order),-1)::int AS m FROM training_lessons WHERE course_id=$1`, [id]);
    const row = await db.one<any>(
      `INSERT INTO training_lessons (tenant_id, course_id, title, content, duration_minutes, sort_order) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [ctx.tenantId, id, body.title, body.content || null, body.duration_minutes, (max?.m ?? -1) + 1],
    );
    return row;
  });

  app.delete('/api/training/lessons/:id', async (req) => {
    const ctx = req.ctx; if (!canManage(ctx)) throw forbidden('仅培训管理员可以维护课时');
    const { id } = req.params as any;
    const l = await db.one<any>(`SELECT * FROM training_lessons WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!l) throw notFound('课时');
    const total = Number((await db.one<any>(`SELECT count(*)::int AS c FROM training_lessons WHERE course_id=$1`, [l.course_id]))?.c ?? 0);
    if (total <= 1) throw conflict('课程至少保留一个课时');
    await db.query(`DELETE FROM training_lessons WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    // 重新计算所有在学进度
    const ens = (await db.query<any>(`SELECT * FROM training_enrollments WHERE course_id=$1 AND tenant_id=$2`, [l.course_id, ctx.tenantId])).rows;
    for (const e of ens) if (e.status !== 'dropped') await syncProgress(db, ctx.tenantId, e.id);
    return { ok: true };
  });

  // ---------- 报名 / 指派 / 上课 ----------
  app.post('/api/training/courses/:id/enroll', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'training:read');
    if (!ctx.employeeId) throw badRequest('NO_EMPLOYEE_LINK', '当前账号未关联员工档案，无法报名课程');
    const { id } = req.params as any;
    const c = await db.one<any>(`SELECT * FROM training_courses WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!c) throw notFound('课程');
    if (c.status !== 'published') throw conflict('该课程当前未发布，暂不可报名');
    const existing = await db.one<any>(`SELECT * FROM training_enrollments WHERE tenant_id=$1 AND course_id=$2 AND employee_id=$3`, [ctx.tenantId, id, ctx.employeeId]);
    if (existing && existing.status !== 'dropped') throw conflict('你已报名该课程，可直接开始学习');
    let sessionId: string | null = null;
    if (req.body && (req.body as any).session_id) {
      const s = await db.one<any>(`SELECT * FROM training_sessions WHERE id=$1 AND course_id=$2 AND tenant_id=$3 AND status='scheduled'`, [(req.body as any).session_id, id, ctx.tenantId]);
      if (!s) throw notFound('培训场次');
      const booked = Number((await db.one<any>(`SELECT count(*)::int AS c FROM training_enrollments WHERE session_id=$1 AND status<>'dropped'`, [s.id]))?.c ?? 0);
      if (booked >= s.capacity) throw conflict('该场次名额已满，请选择其他场次');
      sessionId = s.id;
    }
    let row;
    if (existing) {
      row = await db.one<any>(`UPDATE training_enrollments SET status='enrolled', progress=0, source='self', session_id=$2, enrolled_at=now(), started_at=NULL, completed_at=NULL, last_activity_at=NULL, learning_minutes=0 WHERE id=$1 RETURNING *`, [existing.id, sessionId]);
    } else {
      row = await db.one<any>(`INSERT INTO training_enrollments (tenant_id, course_id, employee_id, session_id, source) VALUES ($1,$2,$3,$4,'self') RETURNING *`, [ctx.tenantId, id, ctx.employeeId, sessionId]);
    }
    await audit(db, ctx, { action: 'training.enroll', entityType: 'training_enrollment', entityId: row.id, summary: `${ctx.userName} 报名课程「${c.title}」` });
    return row;
  });

  app.post('/api/training/sessions/:id/enroll', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'training:read');
    if (!ctx.employeeId) throw badRequest('NO_EMPLOYEE_LINK', '当前账号未关联员工档案，无法预约场次');
    const { id } = req.params as any;
    const s = await db.one<any>(`SELECT s.*, c.title AS course_title, c.status AS course_status FROM training_sessions s JOIN training_courses c ON c.id=s.course_id WHERE s.id=$1 AND s.tenant_id=$2`, [id, ctx.tenantId]);
    if (!s) throw notFound('培训场次');
    if (s.status !== 'scheduled' || s.course_status !== 'published') throw conflict('该场次不可预约');
    const booked = Number((await db.one<any>(`SELECT count(*)::int AS c FROM training_enrollments WHERE session_id=$1 AND status<>'dropped'`, [s.id]))?.c ?? 0);
    const existing = await db.one<any>(`SELECT * FROM training_enrollments WHERE tenant_id=$1 AND course_id=$2 AND employee_id=$3`, [ctx.tenantId, s.course_id, ctx.employeeId]);
    if (existing?.session_id === s.id && existing.status !== 'dropped') throw conflict('你已预约该场次');
    if (booked >= s.capacity) throw conflict('该场次名额已满，请选择其他场次');
    if (existing) {
      if (existing.status === 'dropped') await db.query(`UPDATE training_enrollments SET status='enrolled', progress=0, session_id=$2, source='self', enrolled_at=now(), completed_at=NULL, started_at=NULL, learning_minutes=0 WHERE id=$1`, [existing.id, s.id]);
      else await db.query(`UPDATE training_enrollments SET session_id=$2 WHERE id=$1`, [existing.id, s.id]);
    } else {
      await db.query(`INSERT INTO training_enrollments (tenant_id, course_id, employee_id, session_id, source) VALUES ($1,$2,$3,$4,'self')`, [ctx.tenantId, s.course_id, ctx.employeeId, s.id]);
    }
    await audit(db, ctx, { action: 'training.session_book', entityType: 'training_session', entityId: id, summary: `${ctx.userName} 预约「${s.course_title}」场次 ${s.title}` });
    return { ok: true };
  });

  app.post('/api/training/courses/:id/assign', async (req) => {
    const ctx = req.ctx; if (!canManage(ctx)) throw forbidden('仅培训管理员可以指派课程');
    const { id } = req.params as any;
    const c = await db.one<any>(`SELECT * FROM training_courses WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!c) throw notFound('课程');
    if (c.status !== 'published') throw conflict('只有已发布的课程可以指派');
    const body = parse(z.object({
      employee_ids: z.union([z.array(z.string().uuid()), z.literal('all')]),
      session_id: z.string().uuid().nullable().optional(),
      due_date: z.string().trim().max(40).nullable().optional(),
      note: z.string().trim().max(500).nullable().optional(),
    }), req.body);
    let ids: string[];
    if (body.employee_ids === 'all') ids = (await db.query<any>(`SELECT id FROM employees WHERE tenant_id=$1 AND status IN ('active','probation','leave')`, [ctx.tenantId])).rows.map((r) => r.id);
    else ids = Array.from(new Set(body.employee_ids));
    if (!ids.length) throw badRequest('VALIDATION_ERROR', '请至少选择一位员工');
    // 显式传 null 表示清空该字段；不传则保持原值
    const hasDue = body.due_date !== undefined;
    const hasNote = body.note !== undefined;
    const hasSession = body.session_id !== undefined;
    let dueDate: string | null = null;
    if (hasDue && body.due_date) {
      const parsed = new Date(body.due_date);
      if (Number.isNaN(parsed.getTime())) throw badRequest('VALIDATION_ERROR', '截止日期格式不正确');
      dueDate = parsed.toISOString();
    }
    if (hasSession && body.session_id) {
      const s = await db.one<any>(`SELECT id FROM training_sessions WHERE id=$1 AND course_id=$2 AND tenant_id=$3`, [body.session_id, id, ctx.tenantId]);
      if (!s) throw badRequest('VALIDATION_ERROR', '所选线下场次不属于该课程');
    }
    const rows = (await db.query<any>(`SELECT e.id, e.user_id, e.name FROM employees e WHERE e.tenant_id=$1 AND e.id = ANY($2::uuid[])`, [ctx.tenantId, ids])).rows;
    let assigned = 0; let skipped = 0;
    for (const e of rows) {
      const ex = await db.one<any>(`SELECT id FROM training_enrollments WHERE tenant_id=$1 AND course_id=$2 AND employee_id=$3`, [ctx.tenantId, id, e.id]);
      if (ex) {
        skipped++;
        const sets: string[] = []; const params: any[] = [];
        if (hasDue) { params.push(dueDate); sets.push(`due_date=$${params.length}::timestamptz`); }
        if (hasNote) { params.push(body.note); sets.push(`note=$${params.length}`); }
        if (hasSession) { params.push(body.session_id); sets.push(`session_id=$${params.length}::uuid`); }
        if (sets.length) {
          params.push(ex.id);
          await db.query(`UPDATE training_enrollments SET ${sets.join(', ')} WHERE id=$${params.length}`, params);
        }
        continue;
      }
      await db.query(
        `INSERT INTO training_enrollments (tenant_id, course_id, employee_id, session_id, source, due_date, note) VALUES ($1,$2,$3,$4,'assigned',$5::timestamptz,$6)`,
        [ctx.tenantId, id, e.id, body.session_id || null, dueDate, body.note || null],
      );
      assigned++;
      if (e.user_id && e.user_id !== ctx.userId) await notify(db, ctx.tenantId, e.user_id, { type: 'training', title: '新的学习任务', body: `「${c.title}」已指派给你${c.is_required ? '（必修）' : ''}，请及时完成学习`, link: `/training/${c.id}` });
    }
    await audit(db, ctx, { action: 'training.assign', entityType: 'training_course', entityId: id, summary: `指派课程「${c.title}」：新增 ${assigned} 人，已存在跳过 ${skipped} 人` });
    return { assigned, skipped };
  });

  // ---------- 课时完成 / 学习进度 ----------
  app.post('/api/training/enrollments/:id/lessons/:lessonId/complete', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'training:read');
    const { id, lessonId } = req.params as any;
    const en = await db.one<any>(`SELECT e.*, c.title AS course_title FROM training_enrollments e JOIN training_courses c ON c.id=e.course_id WHERE e.id=$1 AND e.tenant_id=$2`, [id, ctx.tenantId]);
    if (!en) throw notFound('学习记录');
    if (!ctx.employeeId || (en.employee_id !== ctx.employeeId && !canManage(ctx))) throw forbidden('只能操作本人的学习记录');
    if (en.status === 'dropped') throw conflict('该报名已取消，请重新报名后学习');
    const lesson = await db.one<any>(`SELECT * FROM training_lessons WHERE id=$1 AND course_id=$2 AND tenant_id=$3`, [lessonId, en.course_id, ctx.tenantId]);
    if (!lesson) throw notFound('课时');
    if (en.status === 'completed') throw conflict('该课程已完成，无需重复学习');
    const existing = await db.one<any>(`SELECT id FROM training_lesson_progress WHERE enrollment_id=$1 AND lesson_id=$2`, [id, lessonId]);
    if (!existing) {
      await db.query(`INSERT INTO training_lesson_progress (tenant_id, enrollment_id, lesson_id) VALUES ($1,$2,$3)`, [ctx.tenantId, id, lessonId]);
    } else {
      return { enrollment: await enrollmentView(db, ctx.tenantId, en.employee_id, en.course_id), already_done: true };
    }
    const updated = await syncProgress(db, ctx.tenantId, id, lesson.duration_minutes);
    if (updated.status === 'completed') {
      await audit(db, ctx, { action: 'training.complete', entityType: 'training_enrollment', entityId: id, summary: `${ctx.userName} 完成课程「${en.course_title}」` });
      if (en.source === 'assigned') {
        const emp = await db.one<any>(`SELECT current_manager_id FROM employees WHERE id=$1`, [en.employee_id]);
        if (emp?.current_manager_id) {
          const m = await db.one<any>(`SELECT user_id FROM employees WHERE id=$1`, [emp.current_manager_id]);
          if (m?.user_id) await notify(db, ctx.tenantId, m.user_id, { type: 'training', title: '团队成员完成学习任务', body: `${ctx.userName} 已完成课程「${en.course_title}」`, link: '/training' });
        }
      }
    }
    return { enrollment: await enrollmentView(db, ctx.tenantId, en.employee_id, en.course_id) };
  });
}

async function syncProgress(db: Db, tenantId: string, enrollmentId: string, addMinutes = 0) {
  const en = await db.one<any>(`SELECT * FROM training_enrollments WHERE id=$1 AND tenant_id=$2`, [enrollmentId, tenantId]);
  if (!en) throw notFound('学习记录');
  const total = Number((await db.one<any>(`SELECT count(*)::int AS c FROM training_lessons WHERE course_id=$1 AND tenant_id=$2`, [en.course_id, tenantId]))?.c ?? 0);
  const done = Number((await db.one<any>(
    `SELECT count(*)::int AS c FROM training_lesson_progress p JOIN training_lessons l ON l.id=p.lesson_id WHERE p.enrollment_id=$1 AND l.course_id=$2`, [enrollmentId, en.course_id],
  ))?.c ?? 0);
  const progress = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  const completed = total > 0 && done >= total;
  const minutes = Math.max(0, Number(en.learning_minutes || 0) + Number(addMinutes || 0));
  return db.one<any>(
    // dropped 状态保持不变；无进度时保持 enrolled，避免改课时把已取消的报名"复活"
    `UPDATE training_enrollments SET progress=$2,
       status=CASE WHEN status='dropped' THEN 'dropped'
                   WHEN $3::boolean THEN 'completed'
                   WHEN $2 > 0 THEN 'in_progress' ELSE 'enrolled' END,
       started_at=CASE WHEN $2 > 0 THEN COALESCE(started_at, now()) ELSE started_at END,
       completed_at=CASE WHEN $3::boolean THEN COALESCE(completed_at, now()) ELSE NULL END,
       last_activity_at=now(), learning_minutes=$4 WHERE id=$1 RETURNING *`,
    [enrollmentId, progress, completed, minutes],
  );
}
