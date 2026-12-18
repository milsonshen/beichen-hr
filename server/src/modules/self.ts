import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/driver.js';
import { localDate } from '../lib/p2.js';
import { toDateOnly } from '../lib/util.js';

/**
 * 员工自助工作台聚合接口：一次返回今日考勤、休假余额、OKR、学习任务与最新薪资单。
 * 仅返回当前登录账号所关联员工本人的数据，不依赖管理权限。
 */
export async function selfRoutes(app: FastifyInstance, db: Db): Promise<void> {
  app.get('/api/self/summary', async (req) => {
    const ctx = req.ctx;
    const user = await db.one<any>(`SELECT id, name, email, title FROM users WHERE id=$1 AND tenant_id=$2`, [ctx.userId, ctx.tenantId]);
    if (!ctx.employeeId) {
      return { linked: false, employee: null, today: null, attendance: null, balances: [], objectives: [], learning: [], payslip: null, pending_leaves: [] };
    }
    const employee = await db.one<any>(
      `SELECT e.id, e.employee_no, e.name, e.avatar_color, e.email, e.phone, e.hire_date, e.status, e.current_manager_id,
         o.name AS org_name, o.path AS org_path, p.name AS position_title, m.name AS manager_name
       FROM employees e LEFT JOIN org_units o ON o.id=e.current_org_unit_id LEFT JOIN positions p ON p.id=e.current_position_id LEFT JOIN employees m ON m.id=e.current_manager_id
       WHERE e.id=$1 AND e.tenant_id=$2`, [ctx.employeeId, ctx.tenantId],
    );
    if (!employee) return { linked: false, employee: null, today: null, attendance: null, balances: [], objectives: [], learning: [], payslip: null, pending_leaves: [] };
    const today = localDate();
    const shift = await db.one<any>(
      `SELECT s.* FROM attendance_schedules sc JOIN attendance_shifts s ON s.id=sc.shift_id WHERE sc.tenant_id=$1 AND sc.employee_id=$2 AND sc.work_date=$3::date`, [ctx.tenantId, ctx.employeeId, today],
    ) ?? await db.one<any>(
      `SELECT * FROM attendance_shifts WHERE tenant_id=$1 AND (($2::int BETWEEN 1 AND 5 AND is_default=true) OR ($2::int BETWEEN 6 AND 7 AND is_rest=true)) ORDER BY start_time LIMIT 1`,
      [ctx.tenantId, new Date(`${today}T00:00:00Z`).getUTCDay() || 7],
    );
    const record = await db.one<any>(`SELECT * FROM attendance_records WHERE tenant_id=$1 AND employee_id=$2 AND work_date=$3::date`, [ctx.tenantId, ctx.employeeId, today]);
    const leave = await db.one<any>(`SELECT id, request_no, leave_type, status FROM attendance_leave_requests WHERE tenant_id=$1 AND employee_id=$2 AND status IN ('pending','approved') AND start_date<=$3::date AND end_date>=$3::date LIMIT 1`, [ctx.tenantId, ctx.employeeId, today]);
    const year = Number(today.slice(0, 4));
    const bal = await db.one<any>(`SELECT * FROM employee_leave_balances WHERE tenant_id=$1 AND employee_id=$2 AND year=$3`, [ctx.tenantId, ctx.employeeId, year]);
    const used = (await db.query<any>(`SELECT leave_type, status, days FROM attendance_leave_requests WHERE tenant_id=$1 AND employee_id=$2 AND status IN ('approved','pending') AND extract(year from start_date)::int=$3`, [ctx.tenantId, ctx.employeeId, year])).rows;
    const balances = [
      { type: 'annual', label: '年假', total: Number(bal?.annual_total ?? 10) },
      { type: 'compensatory', label: '调休', total: Number(bal?.comp_total ?? 2) },
      { type: 'sick', label: '病假', total: Number(bal?.sick_total ?? 6) },
    ].map((b) => {
      const u = used.filter((r) => r.leave_type === b.type && r.status === 'approved').reduce((s, r) => s + Number(r.days), 0);
      const p = used.filter((r) => r.leave_type === b.type && r.status === 'pending').reduce((s, r) => s + Number(r.days), 0);
      return { ...b, used: u, pending: p, remaining: Math.round((b.total - u - p) * 100) / 100 };
    });
    const objectives = (await db.query<any>(
      `SELECT o.id, o.title, o.category, o.progress, o.status, c.name AS cycle_name,
         (SELECT count(*)::int FROM okr_key_results k WHERE k.objective_id=o.id) AS kr_count
       FROM okr_objectives o LEFT JOIN okr_cycles c ON c.id=o.cycle_id
       WHERE o.tenant_id=$1 AND o.employee_id=$2 AND o.status<>'archived' ORDER BY o.status='completed' ASC, o.updated_at DESC LIMIT 4`,
      [ctx.tenantId, ctx.employeeId],
    )).rows.map((o) => ({ ...o, progress: Math.round(Number(o.progress) * 100) / 100, kr_count: Number(o.kr_count || 0) }));
    const nowIso = new Date().toISOString();
    const learning = (await db.query<any>(
      `SELECT e.id AS enrollment_id, e.status, e.progress, e.source, e.last_activity_at, c.id AS course_id, c.title, c.cover, c.duration_minutes, c.is_required, c.category,
         (SELECT count(*)::int FROM training_lessons l WHERE l.course_id=c.id) AS lesson_count,
         (SELECT count(*)::int FROM training_lesson_progress lp WHERE lp.enrollment_id=e.id) AS completed_lessons,
         s.title AS session_title, s.start_at AS session_start_at, s.location AS session_location
       FROM training_enrollments e JOIN training_courses c ON c.id=e.course_id LEFT JOIN training_sessions s ON s.id=e.session_id
       WHERE e.tenant_id=$1 AND e.employee_id=$2 AND e.status IN ('enrolled','in_progress') AND c.status='published'
       ORDER BY c.is_required DESC, COALESCE(s.start_at, now()) ASC, e.enrolled_at DESC LIMIT 5`,
      [ctx.tenantId, ctx.employeeId],
    )).rows.map((l) => ({ ...l, is_required: !!l.is_required, progress: Number(l.progress), upcoming: l.session_start_at && new Date(l.session_start_at).toISOString() >= nowIso }));
    const payslip = await db.one<any>(
      `SELECT p.id, p.net_pay, p.gross_total, p.personal_tax, p.social_insurance, p.housing_fund, r.period, r.name AS run_name, r.status AS run_status, r.paid_at, r.confirmed_at
       FROM payroll_payslips p JOIN payroll_runs r ON r.id=p.run_id WHERE p.tenant_id=$1 AND p.employee_id=$2 AND r.status IN ('confirmed','paid') ORDER BY r.period DESC LIMIT 1`,
      [ctx.tenantId, ctx.employeeId],
    );
    const pendingLeaves = (await db.query<any>(
      `SELECT id, request_no, leave_type, start_date, end_date, days, status, created_at FROM attendance_leave_requests WHERE tenant_id=$1 AND employee_id=$2 AND status='pending' ORDER BY created_at DESC LIMIT 3`,
      [ctx.tenantId, ctx.employeeId],
    )).rows.map((l) => ({ ...l, start_date: toDateOnly(l.start_date), end_date: toDateOnly(l.end_date), days: Number(l.days) }));
    const pendingTasks = Number((await db.one<any>(
      `SELECT count(*)::int AS c FROM training_enrollments e JOIN training_courses c ON c.id=e.course_id WHERE e.tenant_id=$1 AND e.employee_id=$2 AND e.status IN ('enrolled','in_progress') AND c.status='published'`,
      [ctx.tenantId, ctx.employeeId],
    ))?.c ?? 0);
    return {
      linked: true, employee: { ...employee, hire_date: toDateOnly(employee.hire_date) }, today,
      attendance: {
        shift: shift ?? null, record: record ? { ...record, work_date: toDateOnly(record.work_date) } : null,
        on_leave: leave ? { request_no: leave.request_no, status: leave.status, leave_type: leave.leave_type } : null,
      },
      balances, objectives: objectives.map((o) => ({ ...o, status: o.status })), learning, learning_pending_count: pendingTasks,
      payslip: payslip ? { ...payslip, net_pay: Number(payslip.net_pay), gross_total: Number(payslip.gross_total), personal_tax: Number(payslip.personal_tax), social_insurance: Number(payslip.social_insurance), housing_fund: Number(payslip.housing_fund), period: String(payslip.period) } : null,
      pending_leaves: pendingLeaves,
    };
  });
}
