import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/driver.js';
import { audit, badRequest, conflict, forbidden, notFound, notify, toDateOnly } from '../lib/util.js';
import { parse } from '../lib/validation.js';
import { calcPayroll, countWorkdays, localPeriod, monthRange, round2 } from '../lib/p2.js';

const periodStr = z.string().regex(/^\d{4}-\d{2}$/, '薪资期间格式应为 YYYY-MM');
const n = (v: any) => round2(Number(v || 0));

function payslipView(p: any) {
  return {
    ...p,
    base_salary: n(p.base_salary), post_allowance: n(p.post_allowance), performance_bonus: n(p.performance_bonus),
    overtime_pay: n(p.overtime_pay), bonus: n(p.bonus), gross_total: n(p.gross_total),
    social_insurance: n(p.social_insurance), housing_fund: n(p.housing_fund), personal_tax: n(p.personal_tax),
    attendance_deduction: n(p.attendance_deduction), other_deduction: n(p.other_deduction), total_deduction: n(p.total_deduction),
    net_pay: n(p.net_pay), employer_social: n(p.employer_social), employer_housing: n(p.employer_housing), company_cost: n(p.company_cost),
    late_count: Number(p.late_count || 0), absent_days: Number(p.absent_days || 0), leave_days: Number(p.leave_days || 0),
  };
}

function runView(r: any) {
  return {
    ...r, employee_count: Number(r.employee_count || 0), gross_total: n(r.gross_total), deduction_total: n(r.deduction_total),
    net_total: n(r.net_total), company_cost: n(r.company_cost), tax_total: n(r.tax_total),
  };
}

export async function payrollRoutes(app: FastifyInstance, db: Db): Promise<void> {
  const requireManage = (ctx: any) => {
    if (!ctx.permissions.has('*') && !ctx.permissions.has('payroll:manage')) throw forbidden('仅薪酬管理员可以执行该操作');
  };
  const requireView = (ctx: any) => {
    if (!ctx.permissions.has('*') && !ctx.permissions.has('payroll:manage') && !ctx.permissions.has('payroll:view')) throw forbidden('当前账号没有查看薪酬的权限');
  };

  app.get('/api/payroll/runs', async (req) => {
    const ctx = req.ctx; requireManage(ctx);
    const runs = (await db.query<any>(
      `SELECT r.*, u.name AS created_by_name,
         (SELECT count(*)::int FROM payroll_payslips p WHERE p.run_id=r.id) AS payslip_count
       FROM payroll_runs r LEFT JOIN users u ON u.id=r.created_by WHERE r.tenant_id=$1 ORDER BY r.period DESC, r.created_at DESC`,
      [ctx.tenantId],
    )).rows.map(runView);
    const period = localPeriod();
    const hasCurrent = runs.some((r) => r.period === period);
    const eligible = Number((await db.one<any>(
      `SELECT count(*)::int AS c FROM employee_salaries s JOIN employees e ON e.id=s.employee_id WHERE s.tenant_id=$1 AND e.status IN ('active','probation','leave')`, [ctx.tenantId],
    ))?.c ?? 0);
    return { items: runs, current_period: period, has_current_run: hasCurrent, eligible_count: eligible };
  });

  app.post('/api/payroll/runs', async (req) => {
    const ctx = req.ctx; requireManage(ctx);
    const body = parse(z.object({ period: periodStr, note: z.string().trim().max(200).optional() }), req.body);
    let range: { start: string; end: string; days: number };
    try { range = monthRange(body.period); } catch (e: any) { throw badRequest('VALIDATION_ERROR', e.message); }
    const exists = await db.one<any>(`SELECT id, status FROM payroll_runs WHERE tenant_id=$1 AND period=$2`, [ctx.tenantId, body.period]);
    if (exists) throw conflict(`该期间已有薪资批次，状态：${exists.status === 'paid' ? '已发放' : exists.status === 'confirmed' ? '已确认' : '已核算'}，不能重复生成`);
    const profiles = (await db.query<any>(
      `SELECT s.*, e.id AS employee_id, e.employee_no, e.name AS employee_name, e.current_org_unit_id, o.name AS org_name, p.name AS position_title
       FROM employee_salaries s JOIN employees e ON e.id=s.employee_id LEFT JOIN org_units o ON o.id=e.current_org_unit_id LEFT JOIN positions p ON p.id=e.current_position_id
       WHERE s.tenant_id=$1 AND e.status IN ('active','probation','leave') AND e.hire_date<=$2::date ORDER BY e.employee_no`,
      [ctx.tenantId, range.end],
    )).rows;
    if (!profiles.length) throw badRequest('NO_PAYROLL_DATA', '当前没有可核算的员工薪资档案，请先维护员工薪资');
    const ids = profiles.map((p) => p.employee_id);
    const recStats = (await db.query<any>(
      `SELECT employee_id,
         count(*) FILTER (WHERE status='late')::int AS late_count,
         count(*) FILTER (WHERE status='early_leave')::int AS early_leave_count,
         count(*) FILTER (WHERE status='absent')::int AS absent_count,
         count(*) FILTER (WHERE status='overtime')::int AS overtime_days
       FROM attendance_records WHERE tenant_id=$1 AND work_date BETWEEN $2::date AND $3::date AND employee_id = ANY($4::uuid[]) GROUP BY employee_id`,
      [ctx.tenantId, range.start, range.end, ids],
    )).rows;
    const leaveRows = (await db.query<any>(
      `SELECT employee_id, leave_type, start_date, end_date FROM attendance_leave_requests
       WHERE tenant_id=$1 AND status='approved' AND start_date<=$3::date AND end_date>=$2::date AND employee_id = ANY($4::uuid[])`,
      [ctx.tenantId, range.start, range.end, ids],
    )).rows;
    const recMap = new Map(recStats.map((r) => [r.employee_id, r]));
    const leaveDays = new Map<string, number>();
    for (const l of leaveRows) {
      const ls = toDateOnly(l.start_date) ?? range.start;
      const le = toDateOnly(l.end_date) ?? range.end;
      const s = ls > range.start ? ls : range.start;
      const e = le < range.end ? le : range.end;
      if (s <= e) leaveDays.set(l.employee_id, (leaveDays.get(l.employee_id) ?? 0) + countWorkdays(s, e));
    }
    const runName = `${body.period.slice(0, 4)} 年 ${Number(body.period.slice(5, 7))} 月薪资`;
    const created = await db.tx(async (tx) => {
      const run = await tx.one<any>(
        `INSERT INTO payroll_runs (tenant_id, period, name, status, note, created_by) VALUES ($1,$2,$3,'draft',$4,$5) RETURNING *`,
        [ctx.tenantId, body.period, runName, body.note?.trim() || null, ctx.userId],
      );
      let gross = 0, ded = 0, net = 0, cost = 0, tax = 0;
      for (const p of profiles) {
        const st = recMap.get(p.employee_id);
        const lateCount = st?.late_count ?? 0;
        const absentDays = st?.absent_count ?? 0;
        const lvDays = leaveDays.get(p.employee_id) ?? 0;
        const base = n(p.base_salary);
        const daily = round2(base / 21.75);
        const attendanceDeduction = round2(lateCount * 30 + absentDays * daily);
        // 绩效奖金按员工档案值核算；若当月存在旷工/迟到记录仅体现在考勤扣款，不自动更改绩效。
        const pay = calcPayroll({
          base, allowance: n(p.post_allowance), performance: n(p.performance_bonus), overtime: 0, bonus: 0,
          socialBase: n(p.social_base), housingBase: n(p.housing_base), specialDeduction: n(p.special_deduction),
          attendanceDeduction, otherDeduction: 0,
        });
        await tx.query(
          `INSERT INTO payroll_payslips (tenant_id, run_id, employee_id, employee_no, employee_name, org_name, position_title,
             base_salary, post_allowance, performance_bonus, overtime_pay, bonus, gross_total, social_insurance, housing_fund, personal_tax,
             attendance_deduction, other_deduction, total_deduction, net_pay, employer_social, employer_housing, company_cost,
             late_count, absent_days, leave_days, bank_name, bank_last4)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,0,0,$11,$12,$13,$14,$15,0,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)`,
          [ctx.tenantId, run.id, p.employee_id, p.employee_no, p.employee_name, p.org_name, p.position_title,
            pay.base_salary, pay.post_allowance, pay.performance_bonus, pay.gross_total, pay.social_insurance, pay.housing_fund, pay.personal_tax,
            pay.attendance_deduction, pay.total_deduction, pay.net_pay, pay.employer_social, pay.employer_housing, pay.company_cost,
            lateCount, absentDays, lvDays, p.bank_name, p.bank_last4],
        );
        gross += pay.gross_total; ded += pay.total_deduction; net += pay.net_pay; cost += pay.company_cost; tax += pay.personal_tax;
      }
      return tx.one<any>(
        `UPDATE payroll_runs SET status='calculated', employee_count=$2, gross_total=$3, deduction_total=$4, net_total=$5, company_cost=$6, tax_total=$7, calculated_at=now(), updated_at=now()
         WHERE id=$1 RETURNING *`,
        [run.id, profiles.length, round2(gross), round2(ded), round2(net), round2(cost), round2(tax)],
      );
    });
    await audit(db, ctx, { action: 'payroll.generate', entityType: 'payroll_run', entityId: created.id, summary: `生成 ${body.period} 薪资批次，共 ${profiles.length} 人，应发合计 ¥${n(created.gross_total).toLocaleString('zh-CN')}` });
    return runView(created);
  });

  app.get('/api/payroll/runs/:id', async (req) => {
    const ctx = req.ctx; requireManage(ctx);
    const { id } = req.params as any;
    const run = await db.one<any>(`SELECT r.*, u.name AS created_by_name FROM payroll_runs r LEFT JOIN users u ON u.id=r.created_by WHERE r.id=$1 AND r.tenant_id=$2`, [id, ctx.tenantId]);
    if (!run) throw notFound('薪资批次');
    const payslips = (await db.query<any>(`SELECT * FROM payroll_payslips WHERE run_id=$1 ORDER BY employee_no`, [id])).rows.map(payslipView);
    return { run: runView(run), payslips };
  });

  async function transition(id: string, action: 'confirm' | 'pay', ctx: any) {
    requireManage(ctx);
    const run = await db.one<any>(`SELECT * FROM payroll_runs WHERE id=$1 AND tenant_id=$2`, [id, ctx.tenantId]);
    if (!run) throw notFound('薪资批次');
    if (action === 'confirm') {
      if (run.status !== 'calculated' && run.status !== 'draft') throw conflict('仅待确认的薪资批次可以确认');
      const row = await db.one<any>(`UPDATE payroll_runs SET status='confirmed', confirmed_at=now(), updated_at=now() WHERE id=$1 RETURNING *`, [id]);
      const slips = (await db.query<any>(`SELECT p.employee_id, e.user_id FROM payroll_payslips p JOIN employees e ON e.id=p.employee_id WHERE p.run_id=$1`, [id])).rows;
      for (const s of slips) if (s.user_id) await notify(db, ctx.tenantId, s.user_id, { type: 'payroll', title: '薪资单已发布', body: `${run.name} 已确认，点击查看本月薪资明细`, link: '/payroll?tab=mine' });
      await audit(db, ctx, { action: 'payroll.confirm', entityType: 'payroll_run', entityId: id, summary: `确认 ${run.name}（${run.employee_count} 人，实发 ¥${n(run.net_total).toLocaleString('zh-CN')}）` });
      return runView(row);
    }
    if (run.status !== 'confirmed') throw conflict('薪资批次需先确认，才能标记发放');
    const row = await db.one<any>(`UPDATE payroll_runs SET status='paid', paid_at=now(), updated_at=now() WHERE id=$1 RETURNING *`, [id]);
    const slips = (await db.query<any>(`SELECT p.employee_id, e.user_id FROM payroll_payslips p JOIN employees e ON e.id=p.employee_id WHERE p.run_id=$1`, [id])).rows;
    for (const s of slips) if (s.user_id) await notify(db, ctx.tenantId, s.user_id, { type: 'payroll', title: '薪资已发放', body: `${run.name} 已发放，请注意查收工资条`, link: '/payroll?tab=mine' });
    await audit(db, ctx, { action: 'payroll.pay', entityType: 'payroll_run', entityId: id, summary: `标记 ${run.name} 已发放` });
    return runView(row);
  }
  app.post('/api/payroll/runs/:id/confirm', async (req) => transition((req.params as any).id, 'confirm', req.ctx));
  app.post('/api/payroll/runs/:id/pay', async (req) => transition((req.params as any).id, 'pay', req.ctx));

  app.get('/api/payroll/me', async (req) => {
    const ctx = req.ctx; requireView(ctx);
    if (!ctx.employeeId) return { items: [], latest: null };
    const items = (await db.query<any>(
      `SELECT p.*, r.period, r.name AS run_name, r.status AS run_status, r.paid_at, r.confirmed_at
       FROM payroll_payslips p JOIN payroll_runs r ON r.id=p.run_id
       WHERE p.tenant_id=$1 AND p.employee_id=$2 AND r.status IN ('confirmed','paid') ORDER BY r.period DESC`,
      [ctx.tenantId, ctx.employeeId],
    )).rows.map((p) => ({ ...payslipView(p), period: String(p.period) }));
    return { items, latest: items[0] ?? null };
  });
}
