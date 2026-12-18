import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/driver.js';
import { audit, badRequest, conflict, employeeScope, forbidden, nextDocNo, notFound, notify, parseJson, requirePerm, toDateOnly } from '../lib/util.js';
import { parse } from '../lib/validation.js';
import {
  addDaysStr, countWorkdays, isoWeekday, localDate, mondayOf, minutesOfLocalDay, timeToMinutes, round2,
} from '../lib/p2.js';

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD').refine((v) => !Number.isNaN(Date.parse(v)), '日期无效');
const leaveTypes = ['annual', 'sick', 'personal', 'marriage', 'maternity', 'compensatory', 'other'] as const;
const LEAVE_TYPE_LABEL: Record<string, string> = {
  annual: '年假', sick: '病假', personal: '事假', marriage: '婚假', maternity: '产假/陪产假', compensatory: '调休', other: '其他',
};
const PRESENT_STATUSES = ['normal', 'late', 'early_leave', 'remote', 'overtime'];

type Shift = { id: string; code: string; name: string; start_time: string; end_time: string; break_minutes: number; grace_minutes: number; color: string; is_default: boolean; is_rest: boolean };

async function allShifts(db: Db, tenantId: string): Promise<Shift[]> {
  return (await db.query<Shift>(`SELECT * FROM attendance_shifts WHERE tenant_id=$1 ORDER BY is_rest ASC, is_default DESC, start_time ASC`, [tenantId])).rows;
}

function virtualShift(date: string, shifts: Shift[]): Shift | undefined {
  const wd = isoWeekday(date);
  return wd <= 5 ? (shifts.find((s) => s.is_default) ?? shifts[0]) : (shifts.find((s) => s.is_rest) ?? shifts[shifts.length - 1]);
}

/** 解析某员工某日的班次：显式排班优先，否则周一至五默认班、周末休息班。 */
export async function resolveShift(db: Db, tenantId: string, employeeId: string, date: string, cached?: Shift[]): Promise<{ shift: Shift | undefined; explicit: boolean; note: string | null }> {
  const row = await db.one<any>(
    `SELECT s.*, sc.note AS schedule_note FROM attendance_schedules sc JOIN attendance_shifts s ON s.id=sc.shift_id
     WHERE sc.tenant_id=$1 AND sc.employee_id=$2 AND sc.work_date=$3::date`,
    [tenantId, employeeId, date],
  );
  if (row) return { shift: row, explicit: true, note: row.schedule_note ?? null };
  const shifts = cached ?? await allShifts(db, tenantId);
  return { shift: virtualShift(date, shifts), explicit: false, note: null };
}

function requireEmployee(ctx: { employeeId: string | null }): string {
  if (!ctx.employeeId) throw badRequest('NO_EMPLOYEE_LINK', '当前账号未关联员工档案，无法使用员工自助功能');
  return ctx.employeeId;
}

async function balancesFor(db: Db, tenantId: string, employeeId: string, year: number) {
  const bal = await db.one<any>(`SELECT * FROM employee_leave_balances WHERE tenant_id=$1 AND employee_id=$2 AND year=$3`, [tenantId, employeeId, year]);
  const reqs = (await db.query<any>(
    `SELECT leave_type, status, days, start_date, end_date FROM attendance_leave_requests
     WHERE tenant_id=$1 AND employee_id=$2 AND status IN ('approved','pending') AND extract(year from start_date)::int=$3`,
    [tenantId, employeeId, year],
  )).rows;
  const used: Record<string, number> = {};
  const pending: Record<string, number> = {};
  for (const r of reqs) {
    const map = r.status === 'approved' ? used : pending;
    map[r.leave_type] = round2((map[r.leave_type] ?? 0) + Number(r.days));
  }
  const defs = [
    { type: 'annual', label: '年假', total: Number(bal?.annual_total ?? 10) },
    { type: 'compensatory', label: '调休', total: Number(bal?.comp_total ?? 2) },
    { type: 'sick', label: '病假', total: Number(bal?.sick_total ?? 6) },
  ];
  return defs.map((d) => {
    const u = round2(used[d.type] ?? 0); const p = round2(pending[d.type] ?? 0);
    return { ...d, used: u, pending: p, remaining: round2(d.total - u - p) };
  });
}

export async function attendanceRoutes(app: FastifyInstance, db: Db): Promise<void> {
  // ---------- 今日打卡 / 我的考勤 ----------
  app.post('/api/attendance/clock', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'attendance:read');
    const employeeId = requireEmployee(ctx);
    const emp = await db.one<any>(`SELECT id, name, status FROM employees WHERE id=$1 AND tenant_id=$2`, [employeeId, ctx.tenantId]);
    if (!emp || emp.status === 'terminated') throw badRequest('EMPLOYEE_INACTIVE', '员工档案已离职，无法打卡');
    const now = new Date();
    const date = localDate(now);
    const leave = await db.one<any>(
      `SELECT request_no, leave_type FROM attendance_leave_requests WHERE tenant_id=$1 AND employee_id=$2 AND status='approved' AND start_date<=$3::date AND end_date>=$3::date LIMIT 1`,
      [ctx.tenantId, employeeId, date],
    );
    if (leave) throw conflict(`今日为已批准的${LEAVE_TYPE_LABEL[leave.leave_type] || '休假'}（${leave.request_no}），无需打卡`);
    const { shift } = await resolveShift(db, ctx.tenantId, employeeId, date);
    const rec = await db.one<any>(`SELECT * FROM attendance_records WHERE tenant_id=$1 AND employee_id=$2 AND work_date=$3::date`, [ctx.tenantId, employeeId, date]);
    const mins = minutesOfLocalDay(now);
    if (!rec) {
      let status = 'normal';
      if (shift?.is_rest) status = 'overtime';
      else if (shift && mins > timeToMinutes(shift.start_time) + (shift.grace_minutes ?? 0)) status = 'late';
      const row = await db.one<any>(
        `INSERT INTO attendance_records (tenant_id, employee_id, work_date, clock_in, status, source, note)
         VALUES ($1,$2,$3::date,$4,$5,'clock',$6) RETURNING *`,
        [ctx.tenantId, employeeId, date, now.toISOString(), status, shift?.is_rest ? '休息日加班打卡' : null],
      );
      await audit(db, ctx, { action: 'attendance.clock_in', entityType: 'attendance_record', entityId: row.id, summary: `${emp.name} ${date} 上班打卡（${status === 'late' ? '迟到' : shift?.is_rest ? '休息日加班' : '正常'}）` });
      return { action: 'clock_in', record: { ...row, work_date: date }, shift, message: status === 'late' ? '已打卡，本次记为迟到' : shift?.is_rest ? '已记录休息日加班打卡' : '上班打卡成功' };
    }
    if (rec.clock_out) throw conflict('今日已完成上下班打卡，无需重复操作');
    if (!rec.clock_in) throw conflict('今日没有可用的上班打卡记录');
    let status = rec.status;
    if (shift && !shift.is_rest) {
      const end = timeToMinutes(shift.end_time);
      if (mins + 1 < end && status !== 'late') status = 'early_leave';
    }
    const row = await db.one<any>(
      `UPDATE attendance_records SET clock_out=$4, status=$5, updated_at=now() WHERE id=$1 AND tenant_id=$2 RETURNING *`,
      [rec.id, ctx.tenantId, ctx.userId, now.toISOString(), status],
    );
    await audit(db, ctx, { action: 'attendance.clock_out', entityType: 'attendance_record', entityId: row.id, summary: `${emp.name} ${date} 下班打卡` });
    return { action: 'clock_out', record: { ...row, work_date: date }, shift, message: '下班打卡成功，今天辛苦了' };
  });

  app.get('/api/attendance/me', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'attendance:read');
    const employeeId = requireEmployee(ctx);
    const q = req.query as any;
    const period = /^\d{4}-\d{2}$/.test(String(q.month || '')) ? String(q.month) : localDate().slice(0, 7);
    const [y, m] = period.split('-').map(Number);
    const end = `${period}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
    const records = (await db.query<any>(
      `SELECT * FROM attendance_records WHERE tenant_id=$1 AND employee_id=$2 AND work_date BETWEEN $3::date AND $4::date ORDER BY work_date ASC`,
      [ctx.tenantId, employeeId, `${period}-01`, end],
    )).rows.map((r) => ({ ...r, work_date: toDateOnly(r.work_date) }));
    const leaves = (await db.query<any>(
      `SELECT lr.*, u.name AS approver_name FROM attendance_leave_requests lr LEFT JOIN users u ON u.id=lr.approver_id
       WHERE lr.tenant_id=$1 AND lr.employee_id=$2 AND lr.status IN ('approved','pending') AND lr.start_date<=$4::date AND lr.end_date>=$3::date ORDER BY lr.start_date`,
      [ctx.tenantId, employeeId, `${period}-01`, end],
    )).rows.map((r) => ({ ...r, start_date: toDateOnly(r.start_date), end_date: toDateOnly(r.end_date), days: Number(r.days) }));
    const explicitSchedules = (await db.query<any>(
      `SELECT employee_id, work_date, shift_id, note FROM attendance_schedules WHERE tenant_id=$1 AND employee_id=$2 AND work_date BETWEEN $3::date AND $4::date`,
      [ctx.tenantId, employeeId, `${period}-01`, end],
    )).rows.map((r) => ({ ...r, work_date: toDateOnly(r.work_date) }));
    const shifts = await allShifts(db, ctx.tenantId);
    const balances = await balancesFor(db, ctx.tenantId, employeeId, y);
    const approvedLeaves = leaves.filter((l) => l.status === 'approved');
    let leaveDaysInMonth = 0;
    for (const l of approvedLeaves) {
      const s = l.start_date > `${period}-01` ? l.start_date : `${period}-01`;
      const e = l.end_date < end ? l.end_date : end;
      if (s <= e) leaveDaysInMonth += countWorkdays(s, e);
    }
    const stats = {
      attendance_days: records.filter((r) => PRESENT_STATUSES.includes(r.status)).length,
      normal_days: records.filter((r) => r.status === 'normal' || r.status === 'remote').length,
      late_count: records.filter((r) => r.status === 'late').length,
      early_leave_count: records.filter((r) => r.status === 'early_leave').length,
      absent_count: records.filter((r) => r.status === 'absent').length,
      overtime_days: records.filter((r) => r.status === 'overtime').length,
      leave_days: leaveDaysInMonth,
    };
    const today = localDate();
    const todayShift = await resolveShift(db, ctx.tenantId, employeeId, today, shifts);
    const now = new Date();
    return { month: period, today, records, leaves, schedules: explicitSchedules, shifts, balances, stats, today_shift: todayShift.shift ?? null, today_explicit: todayShift.explicit, now: now.toISOString() };
  });

  // ---------- 团队出勤总览 ----------
  app.get('/api/attendance/overview', async (req) => {
    const ctx = req.ctx;
    if (!ctx.permissions.has('*') && !ctx.permissions.has('attendance:manage') && !ctx.permissions.has('attendance:approve')) throw forbidden('当前账号没有查看团队考勤的权限');
    const q = req.query as any;
    const date = dateStr.safeParse(q.date).success ? String(q.date) : localDate();
    const params: any[] = [ctx.tenantId, date];
    const scope = employeeScope(ctx, 'e', params);
    const employees = (await db.query<any>(
      `SELECT e.id, e.employee_no, e.name, e.avatar_color, e.status AS employee_status, e.hire_date, e.current_org_unit_id, o.name AS org_name, p.name AS position_name, e.current_manager_id
       FROM employees e LEFT JOIN org_units o ON o.id=e.current_org_unit_id LEFT JOIN positions p ON p.id=e.current_position_id
       WHERE e.tenant_id=$1 AND e.status IN ('active','probation','leave') AND e.hire_date<=$2::date AND ${scope} ORDER BY o.sort_order NULLS LAST, e.employee_no`,
      params,
    )).rows;
    const ids = employees.map((e) => e.id);
    if (!ids.length) return { date, items: [], summary: { total: 0, present: 0, late: 0, early_leave: 0, leave: 0, absent: 0, rest: 0, pending_clockout: 0, attendance_rate: 0 }, by_org: [], trend: [] };
    const records = (await db.query<any>(`SELECT * FROM attendance_records WHERE tenant_id=$1 AND work_date=$2::date AND employee_id = ANY($3::uuid[])`, [ctx.tenantId, date, ids])).rows;
    const leaves = (await db.query<any>(
      `SELECT employee_id, leave_type FROM attendance_leave_requests WHERE tenant_id=$1 AND status='approved' AND start_date<=$2::date AND end_date>=$2::date AND employee_id = ANY($3::uuid[])`,
      [ctx.tenantId, date, ids],
    )).rows;
    const schedules = (await db.query<any>(`SELECT employee_id, shift_id, note FROM attendance_schedules WHERE tenant_id=$1 AND work_date=$2::date AND employee_id = ANY($3::uuid[])`, [ctx.tenantId, date, ids])).rows;
    const shifts = await allShifts(db, ctx.tenantId);
    const recMap = new Map(records.map((r) => [r.employee_id, r]));
    const leaveMap = new Map(leaves.map((l) => [l.employee_id, l]));
    const schMap = new Map(schedules.map((s) => [s.employee_id, s]));
    const items = employees.map((e) => {
      const rec = recMap.get(e.id);
      const sch = schMap.get(e.id);
      const shift = sch ? shifts.find((s) => s.id === sch.shift_id) : virtualShift(date, shifts);
      const leave = leaveMap.get(e.id);
      let status = 'absent';
      if (rec) status = rec.status;
      else if (leave) status = 'leave';
      else if (shift?.is_rest) status = 'rest';
      const leaveType = leave?.leave_type;
      return {
        employee_id: e.id, employee_no: e.employee_no, name: e.name, avatar_color: e.avatar_color, org_name: e.org_name, position_name: e.position_name,
        status, leave_type: leaveType, leave_label: leaveType ? LEAVE_TYPE_LABEL[leaveType] : null,
        clock_in: rec?.clock_in ?? null, clock_out: rec?.clock_out ?? null,
        shift_name: shift?.name ?? null, shift_color: shift?.color ?? null, shift_start: shift?.start_time ?? null, shift_end: shift?.end_time ?? null,
        note: rec?.note ?? sch?.note ?? null,
      };
    });
    const count = (pred: (i: any) => boolean) => items.filter(pred).length;
    const summary: any = {
      total: items.length,
      present: count((i) => PRESENT_STATUSES.includes(i.status)),
      late: count((i) => i.status === 'late'),
      early_leave: count((i) => i.status === 'early_leave'),
      leave: count((i) => i.status === 'leave'),
      absent: count((i) => i.status === 'absent'),
      rest: count((i) => i.status === 'rest'),
      overtime: count((i) => i.status === 'overtime'),
      pending_clockout: count((i) => PRESENT_STATUSES.includes(i.status) && !!i.clock_in && !i.clock_out),
    };
    const shouldAttend = summary.total - summary.leave - summary.rest;
    summary.attendance_rate = shouldAttend > 0 ? Math.round((summary.present / shouldAttend) * 100) : 0;
    const orgMap = new Map<string, any>();
    for (const i of items) {
      const key = i.org_name || '未分配部门';
      if (!orgMap.has(key)) orgMap.set(key, { name: key, total: 0, present: 0, late: 0, leave: 0, absent: 0 });
      const o = orgMap.get(key); o.total++;
      if (PRESENT_STATUSES.includes(i.status)) o.present++;
      if (i.status === 'late') o.late++;
      if (i.status === 'leave') o.leave++;
      if (i.status === 'absent') o.absent++;
    }
    const by_org = Array.from(orgMap.values()).sort((a, b) => b.total - a.total);
    // 近 7 个工作日的出勤率
    const dates: string[] = [];
    for (let d = date; dates.length < 7; d = addDaysStr(d, -1)) if (isoWeekday(d) <= 5) dates.push(d);
    const trend: any[] = [];
    for (const d of dates.reverse()) {
      const rs = (await db.query<any>(`SELECT status, count(*)::int AS c FROM attendance_records WHERE tenant_id=$1 AND work_date=$2::date AND employee_id = ANY($3::uuid[]) GROUP BY status`, [ctx.tenantId, d, ids])).rows;
      const present = rs.filter((r) => PRESENT_STATUSES.includes(r.status)).reduce((n, r) => n + r.c, 0);
      trend.push({ date: d, label: `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`, present, rate: items.length ? Math.round((present / items.length) * 100) : 0 });
    }
    return { date, items, summary, by_org, trend };
  });

  // ---------- 排班日历 ----------
  app.get('/api/attendance/schedule', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'attendance:read');
    const q = req.query as any;
    const start = mondayOf(dateStr.safeParse(q.start).success ? String(q.start) : localDate());
    const days = Array.from({ length: 7 }, (_, i) => {
      const date = addDaysStr(start, i);
      return { date, weekday: ['周一', '周二', '周三', '周四', '周五', '周六', '周日'][i], is_today: date === localDate() };
    });
    const params: any[] = [ctx.tenantId];
    let scope = '';
    const manage = ctx.permissions.has('*') || ctx.permissions.has('attendance:manage');
    const approve = ctx.permissions.has('attendance:approve');
    if (manage) scope = 'TRUE';
    else if (approve) scope = employeeScope(ctx, 'e', params);
    else if (ctx.employeeId) { params.push(ctx.employeeId); scope = `e.id=$${params.length}`; }
    else scope = 'FALSE';
    const employees = (await db.query<any>(
      `SELECT e.id, e.employee_no, e.name, e.avatar_color, o.name AS org_name, p.name AS position_name
       FROM employees e LEFT JOIN org_units o ON o.id=e.current_org_unit_id LEFT JOIN positions p ON p.id=e.current_position_id
       WHERE e.tenant_id=$1 AND e.status IN ('active','probation','leave') AND ${scope} ORDER BY o.sort_order NULLS LAST, e.employee_no`,
      params,
    )).rows;
    const shifts = await allShifts(db, ctx.tenantId);
    const explicitRows = (await db.query<any>(
      `SELECT employee_id, work_date, shift_id, note FROM attendance_schedules WHERE tenant_id=$1 AND work_date BETWEEN $2::date AND $3::date`,
      [ctx.tenantId, start, addDaysStr(start, 6)],
    )).rows;
    const explicitMap = new Map(explicitRows.map((r) => [`${r.employee_id}:${toDateOnly(r.work_date)}`, r]));
    const assignments: any[] = [];
    for (const e of employees) for (const d of days) {
      const ex = explicitMap.get(`${e.id}:${d.date}`);
      const shift = ex ? shifts.find((s) => s.id === ex.shift_id) : virtualShift(d.date, shifts);
      assignments.push({ employee_id: e.id, work_date: d.date, shift_id: shift?.id ?? null, shift_code: shift?.code ?? null, explicit: !!ex, note: ex?.note ?? null });
    }
    return { start, end: addDaysStr(start, 6), days, employees, shifts, assignments, can_manage: manage };
  });

  app.put('/api/attendance/schedule', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'attendance:manage');
    const body = parse(z.object({ employee_id: z.string().uuid('员工无效'), work_date: dateStr, shift_id: z.string().uuid('班次无效'), note: z.string().max(120).nullable().optional() }), req.body);
    await assertEmployeeAndShift(db, ctx.tenantId, body.employee_id, body.shift_id);
    const row = await db.one<any>(
      `INSERT INTO attendance_schedules (tenant_id, employee_id, work_date, shift_id, note, created_by)
       VALUES ($1,$2,$3::date,$4,$5,$6)
       ON CONFLICT (employee_id, work_date) DO UPDATE SET shift_id=EXCLUDED.shift_id, note=EXCLUDED.note, created_by=EXCLUDED.created_by, updated_at=now()
       RETURNING *`,
      [ctx.tenantId, body.employee_id, body.work_date, body.shift_id, body.note ?? null, ctx.userId],
    );
    return { ...row, work_date: toDateOnly(row.work_date) };
  });

  app.post('/api/attendance/schedule/bulk', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'attendance:manage');
    const body = parse(z.object({
      employee_ids: z.union([z.array(z.string().uuid()), z.literal('all')]),
      dates: z.array(dateStr).min(1, '请选择排班日期').max(14, '一次最多排 14 天'),
      shift_id: z.string().uuid('班次无效'),
      note: z.string().max(120).nullable().optional(),
    }), req.body);
    const shift = await db.one<any>(`SELECT id FROM attendance_shifts WHERE id=$1 AND tenant_id=$2`, [body.shift_id, ctx.tenantId]);
    if (!shift) throw notFound('班次');
    let ids: string[];
    if (body.employee_ids === 'all') {
      ids = (await db.query<any>(`SELECT id FROM employees WHERE tenant_id=$1 AND status IN ('active','probation','leave')`, [ctx.tenantId])).rows.map((r) => r.id);
    } else {
      ids = Array.from(new Set(body.employee_ids));
      if (!ids.length) throw badRequest('VALIDATION_ERROR', '请至少选择一位员工');
      const found = (await db.query<any>(`SELECT id FROM employees WHERE tenant_id=$1 AND id = ANY($2::uuid[])`, [ctx.tenantId, ids])).rows;
      if (found.length !== ids.length) throw badRequest('VALIDATION_ERROR', '包含无效员工');
    }
    const dates = Array.from(new Set(body.dates));
    let count = 0;
    await db.tx(async (tx) => {
      for (const employeeId of ids) for (const d of dates) {
        await tx.query(
          `INSERT INTO attendance_schedules (tenant_id, employee_id, work_date, shift_id, note, created_by)
           VALUES ($1,$2,$3::date,$4,$5,$6)
           ON CONFLICT (employee_id, work_date) DO UPDATE SET shift_id=EXCLUDED.shift_id, note=EXCLUDED.note, created_by=EXCLUDED.created_by, updated_at=now()`,
          [ctx.tenantId, employeeId, d, body.shift_id, body.note ?? null, ctx.userId],
        );
        count++;
      }
    });
    await audit(db, ctx, { action: 'attendance.schedule_bulk', entityType: 'attendance_schedule', entityId: null, summary: `批量排班 ${count} 个班次（${ids.length} 人 × ${dates.length} 天）`, detail: { shift_id: body.shift_id, dates, employee_count: ids.length } });
    return { count };
  });

  // ---------- 休假申请与审批 ----------
  app.get('/api/attendance/leaves', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'attendance:read');
    const q = req.query as any;
    const params: any[] = [ctx.tenantId];
    let where = 'lr.tenant_id=$1';
    const scope = String(q.scope || 'mine');
    if (scope === 'mine') {
      if (!ctx.employeeId) return { items: [], counts: { pending: 0, approved: 0, rejected: 0, cancelled: 0 } };
      params.push(ctx.employeeId); where += ` AND lr.employee_id=$${params.length}`;
    } else {
      if (!ctx.permissions.has('*') && !ctx.permissions.has('attendance:manage') && !ctx.permissions.has('attendance:approve')) throw forbidden('当前账号没有查看团队休假的权限');
      const empScope = employeeScope(ctx, 'e', params);
      where += ` AND ${empScope}`;
    }
    if (q.status && q.status !== 'all') { params.push(String(q.status)); where += ` AND lr.status=$${params.length}`; }
    const items = (await db.query<any>(
      `SELECT lr.*, e.name AS employee_name, e.employee_no, e.avatar_color, e.current_manager_id, e.current_org_unit_id, o.name AS org_name, p.name AS position_name, u.name AS approver_name
       FROM attendance_leave_requests lr JOIN employees e ON e.id=lr.employee_id LEFT JOIN org_units o ON o.id=e.current_org_unit_id LEFT JOIN positions p ON p.id=e.current_position_id
       LEFT JOIN users u ON u.id=lr.approver_id
       WHERE ${where} ORDER BY (lr.status='pending') DESC, lr.created_at DESC`,
      params,
    )).rows.map((r) => ({
      ...r, start_date: toDateOnly(r.start_date), end_date: toDateOnly(r.end_date), days: Number(r.days),
      leave_label: LEAVE_TYPE_LABEL[r.leave_type] || '请假', can_decide: r.status === 'pending' && r.employee_id !== ctx.employeeId,
    }));
    const counts: Record<string, number> = { pending: 0, approved: 0, rejected: 0, cancelled: 0 };
    for (const it of items) counts[it.status] = (counts[it.status] ?? 0) + 1;
    return { items, counts };
  });

  app.post('/api/attendance/leaves', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'attendance:read');
    const employeeId = requireEmployee(ctx);
    const body = parse(z.object({
      leave_type: z.enum(leaveTypes),
      start_date: dateStr, end_date: dateStr,
      reason: z.string().trim().min(3, '请填写至少 3 个字的请假事由').max(300, '事由不能超过 300 字'),
    }), req.body);
    if (body.start_date > body.end_date) throw badRequest('VALIDATION_ERROR', '结束日期不能早于开始日期');
    const days = countWorkdays(body.start_date, body.end_date);
    if (days <= 0) throw badRequest('NO_WORKDAY', '所选日期均为周末，无需请假');
    const emp = await db.one<any>(`SELECT id, name, current_manager_id, current_org_unit_id, user_id FROM employees WHERE id=$1 AND tenant_id=$2`, [employeeId, ctx.tenantId]);
    if (!emp) throw notFound('员工');
    const overlap = await db.one<any>(
      `SELECT request_no FROM attendance_leave_requests WHERE tenant_id=$1 AND employee_id=$2 AND status IN ('pending','approved') AND start_date<=$4::date AND end_date>=$3::date LIMIT 1`,
      [ctx.tenantId, employeeId, body.start_date, body.end_date],
    );
    if (overlap) throw conflict(`与已有申请 ${overlap.request_no} 日期重叠，请调整后重试`);
    if (['annual', 'compensatory', 'sick'].includes(body.leave_type)) {
      const year = Number(body.start_date.slice(0, 4));
      const balances = await balancesFor(db, ctx.tenantId, employeeId, year);
      const b = balances.find((x) => x.type === body.leave_type);
      if (b && days > b.remaining) throw conflict(`${b.label}余额不足：本次需 ${days} 天，可用 ${b.remaining} 天`);
    }
    const requestNo = await nextDocNo(db, ctx.tenantId, 'attendance_leave_requests', 'request_no', `LV-${body.start_date.slice(0, 4)}`);
    const row = await db.one<any>(
      `INSERT INTO attendance_leave_requests (tenant_id, request_no, employee_id, leave_type, start_date, end_date, days, reason)
       VALUES ($1,$2,$3,$4,$5::date,$6::date,$7,$8) RETURNING *`,
      [ctx.tenantId, requestNo, employeeId, body.leave_type, body.start_date, body.end_date, days, body.reason.trim()],
    );
    // 通知直属负责人账号与人力资源审批人
    const targets = new Set<string>();
    if (emp.current_manager_id) {
      const m = await db.one<any>(`SELECT user_id FROM employees WHERE id=$1 AND tenant_id=$2`, [emp.current_manager_id, ctx.tenantId]);
      if (m?.user_id && m.user_id !== ctx.userId) targets.add(m.user_id);
    }
    for (const u of (await db.query<any>(`SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id WHERE u.tenant_id=$1 AND r.code='hr_admin' AND u.id<>$2`, [ctx.tenantId, ctx.userId])).rows) targets.add(u.id);
    for (const uid of targets) {
      await notify(db, ctx.tenantId, uid, { type: 'attendance', title: `新的休假申请 · ${emp.name}`, body: `${LEAVE_TYPE_LABEL[body.leave_type]} ${body.start_date} 至 ${body.end_date}，共 ${days} 天`, link: '/attendance?tab=leaves' });
    }
    await audit(db, ctx, { action: 'attendance.leave_apply', entityType: 'attendance_leave_request', entityId: row.id, summary: `${emp.name} 提交${LEAVE_TYPE_LABEL[body.leave_type]}申请 ${requestNo}（${days} 天）` });
    return { ...row, start_date: body.start_date, end_date: body.end_date, days };
  });

  app.patch('/api/attendance/leaves/:id/decision', async (req) => {
    const ctx = req.ctx;
    if (!ctx.permissions.has('*') && !ctx.permissions.has('attendance:manage') && !ctx.permissions.has('attendance:approve')) throw forbidden('当前账号没有休假审批权限');
    const { id } = req.params as any;
    const body = parse(z.object({ decision: z.enum(['approved', 'rejected']), note: z.string().trim().max(300).nullable().optional() }), req.body);
    const leave = await db.one<any>(
      `SELECT lr.*, e.name AS employee_name, e.current_manager_id, e.current_org_unit_id, e.user_id, og.path AS org_path
       FROM attendance_leave_requests lr JOIN employees e ON e.id=lr.employee_id LEFT JOIN org_units og ON og.id=e.current_org_unit_id
       WHERE lr.id=$1 AND lr.tenant_id=$2`, [id, ctx.tenantId],
    );
    if (!leave) throw notFound('休假申请');
    if (leave.status !== 'pending') throw conflict('该申请已处理，无法重复审批');
    if (leave.employee_id === ctx.employeeId) throw forbidden('不能审批本人的休假申请');
    const manage = ctx.permissions.has('*') || ctx.permissions.has('attendance:manage');
    if (!manage) {
      const inScope = leave.current_manager_id === ctx.employeeId || (!!ctx.orgPath && String(leave.org_path || '').startsWith(ctx.orgPath));
      if (!inScope) throw forbidden('该员工不在你的考勤管理范围内');
    }
    const start = toDateOnly(leave.start_date)!; const end = toDateOnly(leave.end_date)!;
    const row = await db.tx(async (tx) => {
      const updated = await tx.one<any>(
        `UPDATE attendance_leave_requests SET status=$2, approver_id=$3, decided_at=now(), decision_note=$4, updated_at=now() WHERE id=$1 RETURNING *`,
        [id, body.decision, ctx.userId, body.note?.trim() || null],
      );
      if (body.decision === 'approved') {
        for (let d = start; d <= end; d = addDaysStr(d, 1)) {
          if (isoWeekday(d) > 5) continue;
          await tx.query(
            `INSERT INTO attendance_records (tenant_id, employee_id, work_date, status, source, note)
             VALUES ($1,$2,$3::date,'leave','leave',$4) ON CONFLICT (employee_id, work_date) DO NOTHING`,
            [ctx.tenantId, leave.employee_id, d, `休假 ${leave.request_no}`],
          );
        }
      }
      return updated;
    });
    if (leave.user_id) {
      await notify(db, ctx.tenantId, leave.user_id, {
        type: 'attendance', title: `休假申请${body.decision === 'approved' ? '已通过' : '未通过'}`,
        body: `${LEAVE_TYPE_LABEL[leave.leave_type]} ${start} 至 ${end} · ${body.decision === 'approved' ? '审批通过' : '已驳回'}${body.note ? `，说明：${body.note}` : ''}`,
        link: '/attendance?tab=mine',
      });
    }
    await audit(db, ctx, { action: `attendance.leave_${body.decision}`, entityType: 'attendance_leave_request', entityId: id, summary: `${ctx.userName} ${body.decision === 'approved' ? '通过' : '驳回'} ${leave.employee_name} 的${LEAVE_TYPE_LABEL[leave.leave_type]}申请 ${leave.request_no}` });
    return { ...row, start_date: start, end_date: end, days: Number(row.days) };
  });

  app.patch('/api/attendance/leaves/:id/cancel', async (req) => {
    const ctx = req.ctx; requirePerm(ctx, 'attendance:read');
    const employeeId = requireEmployee(ctx);
    const { id } = req.params as any;
    const leave = await db.one<any>(`SELECT * FROM attendance_leave_requests WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!leave) throw notFound('休假申请');
    if (leave.employee_id !== employeeId) throw forbidden('只能撤回本人的休假申请');
    if (leave.status !== 'pending') throw conflict('仅待审批的申请可以撤回');
    const row = await db.one<any>(`UPDATE attendance_leave_requests SET status='cancelled', updated_at=now() WHERE id=$1 RETURNING *`, [id]);
    return { ...row, start_date: toDateOnly(row.start_date), end_date: toDateOnly(row.end_date), days: Number(row.days) };
  });
}

async function assertEmployeeAndShift(db: Db, tenantId: string, employeeId: string, shiftId: string) {
  const e = await db.one<any>(`SELECT id FROM employees WHERE id=$1 AND tenant_id=$2 AND status IN ('active','probation','leave')`, [employeeId, tenantId]);
  if (!e) throw notFound('员工');
  const s = await db.one<any>(`SELECT id FROM attendance_shifts WHERE id=$1 AND tenant_id=$2`, [shiftId, tenantId]);
  if (!s) throw notFound('班次');
}
