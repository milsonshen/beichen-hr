import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/driver.js';
import { addDays, audit, badRequest, conflict, employeeScope, nextSeq, notFound, notify, parseJson, requirePerm, today } from '../lib/util.js';
import { mergeCustomFields, parse, paging } from '../lib/validation.js';

const GENDERS = ['male', 'female', 'other'] as const;
const EMP_TYPES = ['full_time', 'part_time', 'intern', 'dispatch'] as const;
const EMP_TYPE_LABEL: Record<string, string> = { full_time: '全职', part_time: '兼职', intern: '实习', dispatch: '劳务派遣' };
const STATUS_LABEL: Record<string, string> = { probation: '试用期', active: '正式', leave: '休假', terminated: '已离职' };
const CHANGE_LABEL: Record<string, string> = { hire: '入职', transfer: '调岗', promotion: '晋升', demotion: '降职', regularization: '转正', termination: '离职', adjustment: '任职调整' };
const AVATAR_COLORS = ['#4f46e5', '#0891b2', '#059669', '#d97706', '#dc2626', '#7c3aed', '#db2777', '#2563eb', '#0d9488', '#ea580c'];

const nn = (v: any) => (v === '' || v === undefined ? null : v);
const optStr = (max: number) => z.preprocess(nn, z.string().max(max).nullable().optional());

function maskIdNumber(v: string | null): string | null {
  if (!v) return v;
  if (v.length <= 4) return '****';
  return `${v.slice(0, 2)}${'*'.repeat(Math.max(4, v.length - 6))}${v.slice(-4)}`;
}

function presentEmployee(row: any, canSensitive: boolean): any {
  if (canSensitive) return { ...row, sensitive_masked: false };
  return {
    ...row, sensitive_masked: true,
    id_number: maskIdNumber(row.id_number),
    emergency_contact: row.emergency_contact ? '****' : null,
    emergency_phone: row.emergency_phone ? '****' : null,
    birth_date: null,
  };
}

export async function nextEmployeeNo(db: Db, tenantId: string): Promise<string> {
  const rows = (await db.query(`SELECT employee_no FROM employees WHERE tenant_id=$1 AND employee_no ~ '^EMP-[0-9]+$'`, [tenantId])).rows;
  const max = rows.reduce((m, r) => Math.max(m, Number(String(r.employee_no).slice(4)) || 0), 0);
  return `EMP-${String(max + 1).padStart(4, '0')}`;
}

async function loadScopedEmployee(db: Db, ctx: any, id: string): Promise<any> {
  const params: any[] = [ctx.tenantId];
  const scope = employeeScope(ctx, 'e', params);
  params.push(id);
  return db.one(
    `SELECT e.*, o.name AS org_name, o.path AS org_path, p.name AS position_name, p.code AS position_code,
            m.name AS manager_name, m.employee_no AS manager_employee_no
     FROM employees e LEFT JOIN org_units o ON o.id=e.current_org_unit_id LEFT JOIN positions p ON p.id=e.current_position_id
     LEFT JOIN employees m ON m.id=e.current_manager_id
     WHERE e.tenant_id=$1 AND ${scope} AND e.id=$${params.length}`, params);
}

async function validateRefs(db: Db, tenantId: string, refs: { org_unit_id?: string | null; position_id?: string | null; manager_id?: string | null; selfId?: string }): Promise<{ org?: any; pos?: any; manager?: any }> {
  const out: any = {};
  if (refs.org_unit_id) {
    out.org = await db.one(`SELECT * FROM org_units WHERE id=$1 AND tenant_id=$2`, [refs.org_unit_id, tenantId]);
    if (!out.org) throw badRequest('所选部门不存在');
  }
  if (refs.position_id) {
    out.pos = await db.one(`SELECT * FROM positions WHERE id=$1 AND tenant_id=$2`, [refs.position_id, tenantId]);
    if (!out.pos) throw badRequest('所选职位不存在');
  }
  if (refs.manager_id) {
    if (refs.selfId && refs.manager_id === refs.selfId) throw badRequest('直属上级不能是员工本人');
    out.manager = await db.one(`SELECT id, name FROM employees WHERE id=$1 AND tenant_id=$2`, [refs.manager_id, tenantId]);
    if (!out.manager) throw badRequest('所选直属上级不存在');
  }
  return out;
}

function buildListFilter(ctx: any, q: any): { where: string; params: any[] } {
  const params: any[] = [ctx.tenantId];
  const scope = employeeScope(ctx, 'e', params);
  let where = `e.tenant_id=$1 AND ${scope}`;
  if (q.q) {
    params.push(`%${String(q.q).trim()}%`);
    where += ` AND (e.name ILIKE $${params.length} OR e.employee_no ILIKE $${params.length} OR e.phone ILIKE $${params.length} OR e.email ILIKE $${params.length})`;
  }
  if (q.orgUnitId) {
    params.push(q.orgUnitId);
    where += ` AND e.current_org_unit_id IN (SELECT id FROM org_units WHERE tenant_id=$1 AND path LIKE COALESCE((SELECT path FROM org_units WHERE id=$${params.length} AND tenant_id=$1), '###') || '%')`;
  }
  if (q.status && q.status !== 'all') { params.push(q.status); where += ` AND e.status=$${params.length}`; }
  if (q.employmentType && q.employmentType !== 'all') { params.push(q.employmentType); where += ` AND e.employment_type=$${params.length}`; }
  if (q.positionId) { params.push(q.positionId); where += ` AND e.current_position_id=$${params.length}`; }
  return { where, params };
}

const LIST_SELECT = `SELECT e.id, e.employee_no, e.name, e.gender, e.phone, e.email, e.hire_date, e.employment_type, e.status, e.work_location, e.avatar_color, e.grade,
  e.current_org_unit_id, o.name AS org_name, e.current_position_id, p.name AS position_name, e.current_manager_id, m.name AS manager_name, e.user_id
  FROM employees e LEFT JOIN org_units o ON o.id=e.current_org_unit_id LEFT JOIN positions p ON p.id=e.current_position_id LEFT JOIN employees m ON m.id=e.current_manager_id`;

const genderSchema = z.preprocess(nn, z.enum(GENDERS).nullable().optional());
const empTypeSchema = z.preprocess(nn, z.enum(EMP_TYPES).nullable().optional());
const dateSchema = z.preprocess(nn, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD').nullable().optional());

const createSchema = z.object({
  name: z.string().min(1, '姓名不能为空').max(40), employee_no: optStr(20), gender: genderSchema, phone: optStr(30),
  email: z.preprocess(nn, z.string().email('邮箱格式不正确').nullable().optional()), id_type: optStr(20), id_number: optStr(30),
  birth_date: dateSchema, education: optStr(20), school: optStr(80), major: optStr(80),
  hire_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '入职日期格式应为 YYYY-MM-DD'),
  employment_type: z.enum(EMP_TYPES).default('full_time'), status: z.enum(['probation', 'active', 'leave']).default('probation'),
  work_location: optStr(60), avatar_color: optStr(20), emergency_contact: optStr(40), emergency_phone: optStr(30),
  org_unit_id: z.string().uuid('请选择部门'), position_id: z.string().uuid('请选择职位'), manager_id: z.preprocess(nn, z.string().uuid().nullable().optional()),
  grade: optStr(10), custom: z.record(z.string(), z.any()).optional(),
});

export async function employeeRoutes(app: FastifyInstance, db: Db): Promise<void> {
  /* ------------------------------------------------------------------ 列表 */
  app.get('/api/employees', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'employee:read');
    const q = req.query as any; const { page, pageSize, offset } = paging(q);
    const { where, params } = buildListFilter(ctx, q);
    const total = (await db.one(`SELECT count(*)::int AS c FROM employees e WHERE ${where}`, params))!.c;
    const p2 = [...params, pageSize, offset];
    const rows = (await db.query(
      `${LIST_SELECT} WHERE ${where}
       ORDER BY CASE e.status WHEN 'probation' THEN 1 WHEN 'active' THEN 2 WHEN 'leave' THEN 3 ELSE 4 END, e.employee_no ASC
       LIMIT $${p2.length - 1} OFFSET $${p2.length}`, p2)).rows;
    const summaryParams = [...params];
    const summary = await db.one(
      `SELECT count(*)::int AS total, count(*) FILTER (WHERE e.status='probation')::int AS probation, count(*) FILTER (WHERE e.status='active')::int AS active,
              count(*) FILTER (WHERE e.status='leave')::int AS leave, count(*) FILTER (WHERE e.status='terminated')::int AS terminated
       FROM employees e WHERE ${where}`, summaryParams);
    return { items: rows, total, page, pageSize, summary };
  });

  /* ------------------------------------------------------------------ 导出 CSV */
  app.get('/api/employees/export', async (req, reply) => {
    const ctx = req.ctx; requirePerm(ctx, 'employee:read');
    const q = req.query as any;
    const { where, params } = buildListFilter(ctx, q);
    const canSensitive = ctx.permissions.has('*') || ctx.permissions.has('employee:sensitive');
    const rows = (await db.query(
      `SELECT e.employee_no, e.name, e.gender, e.phone, e.email, o.name AS org_name, p.name AS position_name, m.name AS manager_name,
              e.hire_date, e.employment_type, e.status, e.work_location, e.education, e.school, e.major, e.id_number, e.custom
       FROM employees e LEFT JOIN org_units o ON o.id=e.current_org_unit_id LEFT JOIN positions p ON p.id=e.current_position_id LEFT JOIN employees m ON m.id=e.current_manager_id
       WHERE ${where} ORDER BY e.employee_no ASC`, params)).rows;
    const defs = (await db.query(`SELECT key, label FROM custom_fields WHERE tenant_id=$1 AND entity_type='employee' AND is_active=true ORDER BY sort_order`, [ctx.tenantId])).rows;
    const header = ['工号', '姓名', '性别', '手机', '邮箱', '部门', '职位', '直属上级', '入职日期', '用工类型', '状态', '工作地点', '学历', '毕业院校', '专业'];
    if (canSensitive) header.push('身份证号');
    for (const d of defs) header.push(d.label);
    const esc = (v: any): string => {
      if (v === null || v === undefined) return '';
      let s = String(v);
      if (/^[=+\-@]/.test(s)) s = `'${s}`;
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [header.map(esc).join(',')];
    for (const r of rows) {
      const custom = parseJson<Record<string, any>>(r.custom, {});
      const line = [r.employee_no, r.name, r.gender === 'male' ? '男' : r.gender === 'female' ? '女' : r.gender === 'other' ? '其他' : '', r.phone, r.email, r.org_name, r.position_name, r.manager_name,
        r.hire_date, EMP_TYPE_LABEL[r.employment_type] ?? r.employment_type, STATUS_LABEL[r.status] ?? r.status, r.work_location, r.education, r.school, r.major];
      if (canSensitive) line.push(r.id_number);
      for (const d of defs) {
        const v = custom[d.key];
        line.push(typeof v === 'boolean' ? (v ? '是' : '否') : v);
      }
      lines.push(line.map(esc).join(','));
    }
    const csv = '\uFEFF' + lines.join('\r\n');
    const filename = `员工花名册_${today()}.csv`;
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="employees.csv"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    return reply.send(csv);
  });

  /* ------------------------------------------------------------------ 导入 CSV */
  app.post('/api/employees/import', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'employee:write');
    const body = parse(z.object({ csv: z.string().min(1, 'CSV 内容为空').max(2_000_000), dryRun: z.boolean().default(false) }), req.body);
    const table = parseCsv(body.csv);
    if (table.length < 2) throw badRequest('CSV 至少需要表头与一行数据');
    const headers = table[0].map((h) => h.trim());
    const required = ['姓名', '部门编码', '职位编码', '入职日期'];
    for (const h of required) if (!headers.includes(h)) throw badRequest(`CSV 缺少必需列：${h}`);
    const col = (name: string) => headers.indexOf(name);
    const orgs = (await db.query(`SELECT id, code, name FROM org_units WHERE tenant_id=$1`, [ctx.tenantId])).rows;
    const positions = (await db.query(`SELECT id, code, name FROM positions WHERE tenant_id=$1`, [ctx.tenantId])).rows;
    const orgByCode = new Map(orgs.map((o) => [o.code, o]));
    const posByCode = new Map(positions.map((p) => [p.code, p]));
    const errors: Array<{ row: number; message: string }> = [];
    const records: any[] = [];
    const genderMap: Record<string, string> = { 男: 'male', 女: 'female', 其他: 'other', male: 'male', female: 'female', other: 'other' };
    const typeMap: Record<string, string> = { 全职: 'full_time', 兼职: 'part_time', 实习: 'intern', 劳务派遣: 'dispatch', 派遣: 'dispatch', ...Object.fromEntries(EMP_TYPES.map((t) => [t, t])) };
    for (let i = 1; i < table.length; i++) {
      const r = table[i];
      if (r.every((c) => !c.trim())) continue;
      const rowNo = i + 1;
      const get = (name: string) => (col(name) >= 0 ? String(r[col(name)] ?? '').trim() : '');
      const rowErrors: string[] = [];
      const name = get('姓名'); if (!name) rowErrors.push('姓名不能为空');
      const orgCode = get('部门编码'); const org = orgByCode.get(orgCode); if (!org) rowErrors.push(`部门编码「${orgCode}」不存在`);
      const posCode = get('职位编码'); const pos = posByCode.get(posCode); if (!pos) rowErrors.push(`职位编码「${posCode}」不存在`);
      const hire = get('入职日期'); if (!/^\d{4}-\d{2}-\d{2}$/.test(hire) || Number.isNaN(Date.parse(`${hire}T00:00:00Z`))) rowErrors.push('入职日期格式应为 YYYY-MM-DD');
      const genderRaw = get('性别'); const gender = genderRaw ? genderMap[genderRaw] : null; if (genderRaw && !gender) rowErrors.push('性别应为 男/女/其他');
      const typeRaw = get('用工类型'); const empType = typeRaw ? typeMap[typeRaw] : 'full_time'; if (!empType) rowErrors.push('用工类型应为 全职/兼职/实习/劳务派遣');
      const email = get('邮箱'); if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) rowErrors.push('邮箱格式不正确');
      if (rowErrors.length) { errors.push({ row: rowNo, message: rowErrors.join('；') }); continue; }
      records.push({ rowNo, name, gender, phone: get('手机') || null, email: email || null, org_unit_id: org.id, org_name: org.name, position_id: pos.id, position_name: pos.name,
        hire_date: hire, employment_type: empType, work_location: get('工作地点') || null, education: get('学历') || null });
    }
    if (body.dryRun) return { total: records.length + errors.length, valid: records.length, invalid: errors.length, errors: errors.slice(0, 50), preview: records.slice(0, 20) };
    if (errors.length) throw badRequest('CSV_VALIDATION_FAILED', 'CSV 校验未通过，请修正后重新导入', errors.slice(0, 50));
    if (records.length === 0) throw badRequest('没有可导入的数据行');
    if (records.length > 500) throw badRequest('单次最多导入 500 名员工');
    const t0 = today();
    const imported = await db.tx(async (tx) => {
      let seq = Number((await nextEmployeeNo(tx, ctx.tenantId)).slice(4)) - 1;
      const out: any[] = [];
      for (const r of records) {
        seq += 1;
        const no = `EMP-${String(seq).padStart(4, '0')}`;
        const status = r.hire_date <= addDays(t0, -90) ? 'active' : 'probation';
        const color = AVATAR_COLORS[seq % AVATAR_COLORS.length];
        const emp = await tx.one(
          `INSERT INTO employees (tenant_id, employee_no, name, gender, phone, email, hire_date, employment_type, status, work_location, education, avatar_color, current_org_unit_id, current_position_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
          [ctx.tenantId, no, r.name, r.gender, r.phone, r.email, r.hire_date, r.employment_type, status, r.work_location, r.education, color, r.org_unit_id, r.position_id]);
        await tx.query(
          `INSERT INTO employee_assignments (tenant_id, employee_id, org_unit_id, position_id, job_title, employment_type, effective_from, change_type, change_reason, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'hire','批量导入', $8)`,
          [ctx.tenantId, emp.id, r.org_unit_id, r.position_id, r.position_name, r.employment_type, r.hire_date, ctx.userId]);
        await tx.query(`INSERT INTO employee_events (tenant_id, employee_id, event_type, title, description, effective_date, actor_id) VALUES ($1,$2,'hire','入职','通过花名册批量导入', $3, $4)`,
          [ctx.tenantId, emp.id, r.hire_date, ctx.userId]);
        out.push({ id: emp.id, employee_no: no, name: r.name });
      }
      return out;
    });
    await audit(db, ctx, { action: 'employee.import', entityType: 'employee', summary: `批量导入员工 ${imported.length} 人`, detail: { count: imported.length, employees: imported.map((e) => `${e.employee_no} ${e.name}`) } });
    return { imported: imported.length, items: imported };
  });

  /* ------------------------------------------------------------------ 详情 */
  app.get('/api/employees/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'employee:read');
    const { id } = req.params as any;
    const emp = await loadScopedEmployee(db, ctx, id);
    if (!emp) throw notFound('员工档案');
    const canSensitive = ctx.permissions.has('*') || ctx.permissions.has('employee:sensitive');
    const assignments = (await db.query(
      `SELECT a.*, o.name AS org_name, p.name AS position_name, m.name AS manager_name, u.name AS created_by_name
       FROM employee_assignments a LEFT JOIN org_units o ON o.id=a.org_unit_id LEFT JOIN positions p ON p.id=a.position_id LEFT JOIN employees m ON m.id=a.manager_id LEFT JOIN users u ON u.id=a.created_by
       WHERE a.employee_id=$1 AND a.tenant_id=$2 ORDER BY a.effective_from DESC, a.created_at DESC`, [id, ctx.tenantId])).rows;
    const events = (await db.query(
      `SELECT ev.*, u.name AS actor_name FROM employee_events ev LEFT JOIN users u ON u.id=ev.actor_id WHERE ev.employee_id=$1 AND ev.tenant_id=$2 ORDER BY ev.effective_date DESC NULLS LAST, ev.created_at DESC`, [id, ctx.tenantId])).rows;
    const defs = (await db.query(`SELECT * FROM custom_fields WHERE tenant_id=$1 AND entity_type='employee' ORDER BY sort_order, created_at`, [ctx.tenantId])).rows;
    return {
      employee: presentEmployee({ ...emp, custom: parseJson(emp.custom, {}) }, canSensitive),
      assignments, events: events.map((e) => ({ ...e, payload: parseJson(e.payload, {}) })),
      custom_fields: defs.map((d) => ({ ...d, options: parseJson(d.options, []) })),
    };
  });

  /* ------------------------------------------------------------------ 新建 */
  app.post('/api/employees', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'employee:write');
    const body = parse(createSchema, req.body);
    const refs = await validateRefs(db, ctx.tenantId, { org_unit_id: body.org_unit_id, position_id: body.position_id, manager_id: body.manager_id });
    const custom = await mergeCustomFields(db, ctx.tenantId, 'employee', body.custom ?? {}, {}, 'create');
    let empNo = body.employee_no || await nextEmployeeNo(db, ctx.tenantId);
    if (body.employee_no) {
      const dupNo = await db.one(`SELECT id FROM employees WHERE tenant_id=$1 AND employee_no=$2`, [ctx.tenantId, empNo]);
      if (dupNo) throw conflict(`工号「${empNo}」已存在`);
    }
    if (body.hire_date > addDays(today(), 365)) throw badRequest('入职日期超出合理范围');
    const color = body.avatar_color || AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
    const created = await db.tx(async (tx) => {
      const emp = await tx.one(
        `INSERT INTO employees (tenant_id, employee_no, name, gender, phone, email, id_type, id_number, birth_date, education, school, major, hire_date, employment_type, status, work_location, avatar_color, emergency_contact, emergency_phone, current_org_unit_id, current_position_id, current_manager_id, grade, custom)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::date,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24::jsonb) RETURNING id`,
        [ctx.tenantId, empNo, body.name, body.gender ?? null, body.phone ?? null, body.email ?? null, body.id_type ?? null, body.id_number ?? null, body.birth_date ?? null,
          body.education ?? null, body.school ?? null, body.major ?? null, body.hire_date, body.employment_type, body.status, body.work_location ?? null, color,
          body.emergency_contact ?? null, body.emergency_phone ?? null, body.org_unit_id, body.position_id, body.manager_id ?? null, body.grade ?? null, JSON.stringify(custom)]);
      await tx.query(
        `INSERT INTO employee_assignments (tenant_id, employee_id, org_unit_id, position_id, manager_id, job_title, grade, employment_type, effective_from, change_type, change_reason, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'hire','入职',$10)`,
        [ctx.tenantId, emp.id, body.org_unit_id, body.position_id, body.manager_id ?? null, refs.pos.name, body.grade ?? null, body.employment_type, body.hire_date, ctx.userId]);
      await tx.query(
        `INSERT INTO employee_events (tenant_id, employee_id, event_type, title, description, effective_date, payload, actor_id)
         VALUES ($1,$2,'hire','入职','加入' || $3 || '，担任' || $4, $5, $6::jsonb, $7)`,
        [ctx.tenantId, emp.id, refs.org.name, refs.pos.name, body.hire_date, JSON.stringify({ org_unit_id: body.org_unit_id, org_name: refs.org.name, position_id: body.position_id, position_name: refs.pos.name }), ctx.userId]);
      return emp;
    });
    await audit(db, ctx, { action: 'employee.create', entityType: 'employee', entityId: created.id, summary: `新建员工档案「${body.name}」（${empNo}），部门「${refs.org.name}」、职位「${refs.pos.name}」` });
    return loadScopedEmployee(db, ctx, created.id);
  });

  /* ------------------------------------------------------------------ 更新基本信息 */
  app.patch('/api/employees/:id', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'employee:write');
    const { id } = req.params as any;
    const emp = await loadScopedEmployee(db, ctx, id);
    if (!emp) throw notFound('员工档案');
    const body = parse(z.object({
      name: z.string().min(1).max(40).optional(), gender: genderSchema, phone: optStr(30), email: z.preprocess(nn, z.string().email('邮箱格式不正确').nullable().optional()),
      id_type: optStr(20), id_number: optStr(30), birth_date: dateSchema, education: optStr(20), school: optStr(80), major: optStr(80),
      work_location: optStr(60), emergency_contact: optStr(40), emergency_phone: optStr(30), avatar_color: optStr(20), grade: optStr(10),
      custom: z.record(z.string(), z.any()).optional(),
    }), req.body);
    const existingCustom = parseJson<Record<string, any>>(emp.custom, {});
    let custom = existingCustom;
    if (body.custom !== undefined) custom = await mergeCustomFields(db, ctx.tenantId, 'employee', body.custom, existingCustom, 'update');
    // 敏感字段仅允许具备 employee:sensitive 权限的账号修改
    const canSensitive = ctx.permissions.has('*') || ctx.permissions.has('employee:sensitive');
    const pick = (key: keyof typeof emp, val: any, fallback: any) => (val !== undefined ? val : fallback);
    const sensitiveTouched = body.id_type !== undefined || body.id_number !== undefined || body.birth_date !== undefined || body.emergency_contact !== undefined || body.emergency_phone !== undefined;
    if (sensitiveTouched && !canSensitive) throw badRequest('当前账号无权修改证件号、出生日期或紧急联系人等敏感信息');
    await db.query(
      `UPDATE employees SET name=$3, gender=$4, phone=$5, email=$6, id_type=$7, id_number=$8, birth_date=$9::date, education=$10, school=$11, major=$12,
              work_location=$13, emergency_contact=$14, emergency_phone=$15, avatar_color=$16, grade=$17, custom=$18::jsonb, updated_at=now()
       WHERE id=$1 AND tenant_id=$2`,
      [id, ctx.tenantId, body.name ?? emp.name, body.gender !== undefined ? body.gender : emp.gender, body.phone !== undefined ? body.phone : emp.phone, body.email !== undefined ? body.email : emp.email,
        body.id_type !== undefined ? body.id_type : emp.id_type, body.id_number !== undefined ? body.id_number : emp.id_number, body.birth_date !== undefined ? body.birth_date : emp.birth_date,
        body.education !== undefined ? body.education : emp.education, body.school !== undefined ? body.school : emp.school, body.major !== undefined ? body.major : emp.major,
        body.work_location !== undefined ? body.work_location : emp.work_location, body.emergency_contact !== undefined ? body.emergency_contact : emp.emergency_contact,
        body.emergency_phone !== undefined ? body.emergency_phone : emp.emergency_phone, body.avatar_color !== undefined ? (body.avatar_color ?? emp.avatar_color) : emp.avatar_color,
        body.grade !== undefined ? body.grade : emp.grade, JSON.stringify(custom)]);
    await audit(db, ctx, { action: 'employee.update', entityType: 'employee', entityId: id, summary: `更新员工「${body.name ?? emp.name}」的基本信息` });
    return loadScopedEmployee(db, ctx, id);
  });

  /* ------------------------------------------------------------------ 调岗 / 晋升 / 转正 */
  app.post('/api/employees/:id/assignments', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'employee:write');
    const { id } = req.params as any;
    const emp = await loadScopedEmployee(db, ctx, id);
    if (!emp) throw notFound('员工档案');
    if (emp.status === 'terminated') throw badRequest('已离职员工不能办理任职变更');
    const body = parse(z.object({
      change_type: z.enum(['transfer', 'promotion', 'demotion', 'adjustment', 'regularization']),
      effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '生效日期格式应为 YYYY-MM-DD'),
      org_unit_id: z.preprocess(nn, z.string().uuid().nullable().optional()), position_id: z.preprocess(nn, z.string().uuid().nullable().optional()),
      manager_id: z.preprocess(nn, z.string().uuid().nullable().optional()), grade: optStr(10),
      employment_type: empTypeSchema, change_reason: optStr(300),
    }), req.body);
    if (body.effective_from < emp.hire_date) throw badRequest('生效日期不能早于入职日期');
    const latest = await db.one(`SELECT max(effective_from) AS d FROM employee_assignments WHERE employee_id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (latest?.d && body.effective_from < String(latest.d)) throw badRequest(`生效日期不能早于当前任职的生效日期（${latest.d}）`);
    if (body.change_type === 'regularization' && emp.status !== 'probation') throw badRequest('仅试用期员工可以办理转正');
    const target = {
      org_unit_id: body.org_unit_id !== undefined ? body.org_unit_id : emp.current_org_unit_id,
      position_id: body.position_id !== undefined ? body.position_id : emp.current_position_id,
      manager_id: body.manager_id !== undefined ? body.manager_id : emp.current_manager_id,
      grade: body.grade !== undefined ? body.grade : emp.grade,
      employment_type: body.employment_type ?? emp.employment_type,
    };
    if (!target.org_unit_id || !target.position_id) throw badRequest('部门与职位不能为空');
    const refs = await validateRefs(db, ctx.tenantId, { ...target, selfId: id });
    const changed = target.org_unit_id !== emp.current_org_unit_id || target.position_id !== emp.current_position_id || (target.manager_id ?? null) !== (emp.current_manager_id ?? null) || (target.grade ?? null) !== (emp.grade ?? null) || target.employment_type !== emp.employment_type;
    if (body.change_type !== 'regularization' && !changed) throw badRequest('未检测到任何任职信息变化');
    const before = { org_name: emp.org_name, position_name: emp.position_name, manager_name: emp.manager_name, grade: emp.grade, employment_type: emp.employment_type, status: emp.status };
    const after = { org_name: refs.org.name, position_name: refs.pos.name, manager_name: refs.manager?.name ?? null, grade: target.grade, employment_type: target.employment_type, status: body.change_type === 'regularization' ? 'active' : emp.status };
    const parts: string[] = [];
    if (body.change_type === 'regularization') parts.push('试用期转正');
    else {
      if (before.org_name !== after.org_name) parts.push(`部门「${before.org_name ?? '—'}」→「${after.org_name}」`);
      if (before.position_name !== after.position_name) parts.push(`职位「${before.position_name ?? '—'}」→「${after.position_name}」`);
      if ((before.manager_name ?? null) !== (after.manager_name ?? null)) parts.push(`直属上级「${before.manager_name ?? '—'}」→「${after.manager_name ?? '—'}」`);
      if ((before.grade ?? null) !== (after.grade ?? null)) parts.push(`职级「${before.grade ?? '—'}」→「${after.grade ?? '—'}」`);
      if (before.employment_type !== after.employment_type) parts.push(`用工类型「${EMP_TYPE_LABEL[before.employment_type]}」→「${EMP_TYPE_LABEL[after.employment_type]}」`);
    }
    const description = body.change_reason || parts.join('；');
    const title = `${CHANGE_LABEL[body.change_type]}：${parts.join('；')}`;
    const newStatus = body.change_type === 'regularization' ? 'active' : emp.status;
    const result = await db.tx(async (tx) => {
      await tx.query(`UPDATE employee_assignments SET effective_to = ($3::date - interval '1 day')::date WHERE employee_id=$1 AND tenant_id=$2 AND effective_to IS NULL`, [id, ctx.tenantId, body.effective_from]);
      const assignment = await tx.one(
        `INSERT INTO employee_assignments (tenant_id, employee_id, org_unit_id, position_id, manager_id, job_title, grade, employment_type, effective_from, effective_to, change_type, change_reason, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NULL,$10,$11,$12) RETURNING *`,
        [ctx.tenantId, id, target.org_unit_id, target.position_id, target.manager_id ?? null, refs.pos.name, target.grade ?? null, target.employment_type, body.effective_from, body.change_type, body.change_reason ?? null, ctx.userId]);
      const updated = await tx.one(
        `UPDATE employees SET current_org_unit_id=$3, current_position_id=$4, current_manager_id=$5, grade=$6, employment_type=$7, status=$8, updated_at=now() WHERE id=$1 AND tenant_id=$2 RETURNING id`,
        [id, ctx.tenantId, target.org_unit_id, target.position_id, target.manager_id ?? null, target.grade ?? null, target.employment_type, newStatus]);
      await tx.query(
        `INSERT INTO employee_events (tenant_id, employee_id, event_type, title, description, effective_date, payload, actor_id) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)`,
        [ctx.tenantId, id, body.change_type, title, description, body.effective_from, JSON.stringify({ before, after, change_type: body.change_type, reason: body.change_reason ?? null }), ctx.userId]);
      return { assignment, updated };
    });
    await audit(db, ctx, { action: `employee.${body.change_type}`, entityType: 'employee', entityId: id, summary: `「${emp.name}」${title}（生效 ${body.effective_from}）`, detail: { before, after, reason: body.change_reason ?? null } });
    if (emp.user_id) {
      await notify(db, ctx.tenantId, emp.user_id, { type: 'employee', title: `任职信息变更：${CHANGE_LABEL[body.change_type]}`, body: `${title}，生效日期 ${body.effective_from}`, link: `/employees/${id}` });
    }
    return { ok: true, assignment: result.assignment, employee: await loadScopedEmployee(db, ctx, id) };
  });

  /* ------------------------------------------------------------------ 离职 */
  app.post('/api/employees/:id/terminate', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'employee:write');
    const { id } = req.params as any;
    const emp = await loadScopedEmployee(db, ctx, id);
    if (!emp) throw notFound('员工档案');
    if (emp.status === 'terminated') throw badRequest('该员工已办理离职');
    const body = parse(z.object({ effective_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '离职日期格式应为 YYYY-MM-DD').optional(), reason: z.string().min(2, '请填写离职原因').max(200) }), req.body);
    const date = body.effective_date ?? today();
    if (date > today()) throw badRequest('离职生效日期不能晚于今天');
    if (date < emp.hire_date) throw badRequest('离职日期不能早于入职日期');
    await db.tx(async (tx) => {
      await tx.query(`UPDATE employees SET status='terminated', terminated_at=$3::date, termination_reason=$4, updated_at=now() WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId, date, body.reason]);
      await tx.query(`UPDATE employee_assignments SET effective_to=$3::date WHERE employee_id=$1 AND tenant_id=$2 AND effective_to IS NULL`, [id, ctx.tenantId, date]);
      await tx.query(
        `INSERT INTO employee_events (tenant_id, employee_id, event_type, title, description, effective_date, payload, actor_id) VALUES ($1,$2,'termination','办理离职',$3,$4,$5::jsonb,$6)`,
        [ctx.tenantId, id, body.reason, date, JSON.stringify({ reason: body.reason, effective_date: date, org_name: emp.org_name, position_name: emp.position_name }), ctx.userId]);
      if (emp.user_id) {
        await tx.query(`UPDATE users SET status='disabled', updated_at=now() WHERE id=$1 AND tenant_id=$2`, [emp.user_id, ctx.tenantId]);
        await tx.query(`DELETE FROM sessions WHERE user_id=$1`, [emp.user_id]);
      }
    });
    await audit(db, ctx, { action: 'employee.termination', entityType: 'employee', entityId: id, summary: `为「${emp.name}」（${emp.employee_no}）办理离职，离职日期 ${date}，原因：${body.reason}`, detail: { reason: body.reason, effective_date: date } });
    return { ok: true, employee: await loadScopedEmployee(db, ctx, id) };
  });
}

/** 轻量 CSV 解析：支持引号、转义引号、字段内换行与 CRLF */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = []; let cell = ''; let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++; } else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch === '\r') { /* skip */ }
    else cell += ch;
  }
  if (cell.length > 0 || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}
