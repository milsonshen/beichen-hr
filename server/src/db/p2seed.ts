/**
 * P2 演示数据：考勤排班、休假、薪酬、OKR 与培训学习。
 * 所有日期均相对“今天（北京时间）”生成，保证演示数据始终鲜活；由 seedDemo / 服务器首次升级时调用。
 */
import type { Db } from './driver.js';
import { calcPayroll, addDaysStr, countWorkdays, isoWeekday, localDate, localTimeIso, minutesOfLocalDay, monthRange, round2 } from '../lib/p2.js';
import { krAttainment } from '../modules/performance.js';
import { toDateOnly } from '../lib/util.js';

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const daysAgo = (d: number) => new Date(Date.now() - d * 86400_000).toISOString();

async function ins(db: Db, table: string, data: Record<string, any>): Promise<any> {
  const keys = Object.keys(data);
  const vals = keys.map((k) => {
    const v = data[k];
    if (v !== null && typeof v === 'object' && !(v instanceof Date)) return JSON.stringify(v);
    return v;
  });
  return db.one(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')}) RETURNING *`, vals);
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return Math.abs(h);
}

/** PGlite 的 date 列返回 Date 对象，统一取 YYYY-MM-DD 再比较 */
function dateOnly(v: any): string {
  return toDateOnly(v) ?? '';
}

export async function seedP2(db: Db, tenantId: string): Promise<void> {
  const already = Number((await db.one<any>(`SELECT count(*)::int AS c FROM attendance_shifts WHERE tenant_id=$1`, [tenantId]))?.c ?? 0);
  if (already > 0) return;
  const today = localDate();
  const nowMinutes = minutesOfLocalDay(new Date());
  const curMonth = monthRange(today.slice(0, 7));
  const year = Number(today.slice(0, 4));

  const emps = (await db.query<any>(
    `SELECT e.*, u.email AS user_email, o.name AS org_name, p.name AS position_title
     FROM employees e LEFT JOIN users u ON u.id=e.user_id LEFT JOIN org_units o ON o.id=e.current_org_unit_id LEFT JOIN positions p ON p.id=e.current_position_id
     WHERE e.tenant_id=$1 ORDER BY e.employee_no`, [tenantId],
  )).rows;
  const userRows = (await db.query<any>(`SELECT * FROM users WHERE tenant_id=$1`, [tenantId])).rows;
  const userByEmail = new Map(userRows.map((u) => [u.email, u]));
  const admin = userByEmail.get('admin@beichen.demo');
  const hr = userByEmail.get('hr@beichen.demo');
  const managerU = userByEmail.get('manager@beichen.demo');
  const employeeU = userByEmail.get('employee@beichen.demo');
  const byNo = new Map(emps.map((e) => [e.employee_no, e]));

  // ================= 班次 =================
  const shiftDefs = [
    { code: 'DAY', name: '标准班', start_time: '09:00', end_time: '18:00', break_minutes: 60, grace_minutes: 10, color: 'indigo', is_default: true, is_rest: false },
    { code: 'FLEX', name: '弹性班', start_time: '10:00', end_time: '19:00', break_minutes: 60, grace_minutes: 15, color: 'violet', is_default: false, is_rest: false },
    { code: 'EARLY', name: '早班', start_time: '08:30', end_time: '17:30', break_minutes: 60, grace_minutes: 5, color: 'sky', is_default: false, is_rest: false },
    { code: 'OFF', name: '休息', start_time: '00:00', end_time: '00:00', break_minutes: 0, grace_minutes: 0, color: 'slate', is_default: false, is_rest: true },
  ];
  const shifts: Record<string, any> = {};
  for (const s of shiftDefs) shifts[s.code] = await ins(db, 'attendance_shifts', { tenant_id: tenantId, ...s });

  // ================= 员工薪资档案 =================
  const gradePay: Record<string, { base: number; allow: number; perf: number }> = {
    M3: { base: 42000, allow: 6000, perf: 8000 }, M2: { base: 32000, allow: 4000, perf: 6000 }, M1: { base: 24000, allow: 2500, perf: 3500 },
    P6: { base: 22000, allow: 2000, perf: 3500 }, P5: { base: 17000, allow: 1500, perf: 2500 }, P4: { base: 13000, allow: 1200, perf: 1800 }, P3: { base: 9000, allow: 800, perf: 1200 },
  };
  const banks = ['招商银行', '中国工商银行', '中国建设银行', '交通银行'];
  const salaryByEmp: Record<string, any> = {};
  for (const e of emps) {
    if (e.status === 'terminated') continue;
    const pay = gradePay[e.grade] ?? { base: 16000, allow: 1500, perf: 2500 };
    const h = hash(e.employee_no);
    const row = await ins(db, 'employee_salaries', {
      tenant_id: tenantId, employee_id: e.id, base_salary: pay.base, post_allowance: pay.allow, performance_bonus: pay.perf,
      social_base: round2(pay.base * 0.92), housing_base: round2(pay.base * 0.9), special_deduction: [0, 1000, 1500, 2000][h % 4],
      bank_name: banks[h % banks.length], bank_last4: String(1000 + (h % 9000)),
    });
    salaryByEmp[e.id] = row;
  }

  // ================= 休假申请 =================
  const leaveDefs = [
    {
      no: `LV-${year}-0001`, emp: byNo.get('EMP-0020'), type: 'annual', start: addDaysStr(today, -2), end: addDaysStr(today, 3), reason: '家庭年假出行，已提前完成工作交接',
      status: 'approved', approver: managerU, decidedAt: daysAgo(3), note: '同意，注意保持紧急事项可联系',
    },
    {
      no: `LV-${year}-0002`, emp: byNo.get('EMP-0005'), type: 'personal', start: (() => { let d = addDaysStr(today, -7); while (isoWeekday(d) > 5) d = addDaysStr(d, -1); return d; })(), end: (() => { let d = addDaysStr(today, -7); while (isoWeekday(d) > 5) d = addDaysStr(d, -1); return d; })(), reason: '办理个人事务，需请假一天',
      status: 'approved', approver: managerU, decidedAt: daysAgo(6), note: '已同意，请安排好需求评审',
    },
    {
      no: `LV-${year}-0003`, emp: byNo.get('EMP-0005'), type: 'annual', start: (() => { let d = addDaysStr(today, 9); while (isoWeekday(d) > 5) d = addDaysStr(d, 1); return d; })(), end: (() => { let d = addDaysStr(today, 10); while (isoWeekday(d) > 5) d = addDaysStr(d, 1); return d; })(), reason: '计划与家人短途旅行，提前申请年假两天',
      status: 'pending', approver: null, decidedAt: null, note: null,
    },
  ];
  // 修正：结束日期如遇周末顺延，确保至少一个工作日
  let pendingEnd = leaveDefs[2].end;
  while (isoWeekday(pendingEnd) > 5) pendingEnd = addDaysStr(pendingEnd, 1);
  leaveDefs[2].end = pendingEnd;
  for (const l of leaveDefs) {
    if (!l.emp) continue;
    await ins(db, 'attendance_leave_requests', {
      tenant_id: tenantId, request_no: l.no, employee_id: l.emp.id, leave_type: l.type, start_date: l.start, end_date: l.end,
      days: countWorkdays(l.start, l.end), reason: l.reason, status: l.status, approver_id: l.approver?.id ?? null,
      decided_at: l.decidedAt, decision_note: l.note, created_at: daysAgo(4),
    });
  }
  const leaveByEmp: Array<{ employee_id: string; start_date: string; end_date: string }> = leaveDefs.filter((l) => l.emp && l.status === 'approved').map((l) => ({ employee_id: l.emp.id, start_date: l.start, end_date: l.end }));
  const onApprovedLeave = (empId: string, d: string) => leaveByEmp.some((l) => l.employee_id === empId && l.start_date <= d && l.end_date >= d);
  for (const l of leaveDefs) {
    if (l.emp && l.status === 'approved') for (let d = l.start; d <= l.end; d = addDaysStr(d, 1)) if (isoWeekday(d) <= 5) {
      await ins(db, 'attendance_records', { tenant_id: tenantId, employee_id: l.emp.id, work_date: d, clock_in: null, clock_out: null, status: 'leave', source: 'leave', note: `休假 ${l.no}` });
    }
  }

  // ================= 排班（下周示例） =================
  const nextMonday = addDaysStr(today, 8 - isoWeekday(today) + (isoWeekday(today) === 7 ? 7 : 0) - 1);
  // 简化并保证是下周一：先到本周一再加 7 天
  const thisMonday = addDaysStr(today, 1 - isoWeekday(today));
  const nextMon = addDaysStr(thisMonday, 7);
  void nextMonday;
  const schDefs: Array<[string, number, string, string]> = [
    ['EMP-0005', 0, 'FLEX', '产品评审日，弹性到岗'], ['EMP-0005', 1, 'FLEX', '产品评审日，弹性到岗'],
    ['EMP-0006', 0, 'EARLY', '前端发布窗口，早班保障'], ['EMP-0006', 1, 'EARLY', '前端发布窗口，早班保障'], ['EMP-0006', 2, 'EARLY', '前端发布窗口，早班保障'],
    ['EMP-0007', 0, 'FLEX', '核心版本攻坚，弹性排班'], ['EMP-0007', 1, 'FLEX', '核心版本攻坚，弹性排班'], ['EMP-0007', 2, 'FLEX', '核心版本攻坚，弹性排班'], ['EMP-0007', 3, 'FLEX', '核心版本攻坚，弹性排班'],
    ['EMP-0019', 4, 'OFF', '调休一天'],
    ['EMP-0014', 0, 'EARLY', '订单服务早间巡检'],
  ];
  for (const [no, offset, code, note] of schDefs) {
    const e = byNo.get(no); if (!e) continue;
    await ins(db, 'attendance_schedules', { tenant_id: tenantId, employee_id: e.id, work_date: addDaysStr(nextMon, offset), shift_id: shifts[code].id, note, created_by: hr?.id ?? admin?.id });
  }

  // ================= 当月考勤记录 =================
  const activeEmps = emps.filter((e) => ['active', 'probation', 'leave'].includes(e.status) && dateOnly(e.hire_date) <= today);
  const todayLate = new Set(['EMP-0004', 'EMP-0014']);
  const todayAbsent = new Set(['EMP-0018']);
  for (let d = curMonth.start; d <= today; d = addDaysStr(d, 1)) {
    if (isoWeekday(d) > 5) continue;
    const isToday = d === today;
    for (const e of activeEmps) {
      if (dateOnly(e.hire_date) > d) continue;
      if (onApprovedLeave(e.id, d)) continue;
      const h = hash(e.employee_no + d);
      if (isToday) {
        if (e.employee_no === 'EMP-0020') continue;
        if (todayAbsent.has(e.employee_no)) {
          await ins(db, 'attendance_records', { tenant_id: tenantId, employee_id: e.id, work_date: d, clock_in: null, clock_out: null, status: 'absent', source: 'system', note: '未打卡，待确认' });
          continue;
        }
        const startMin = e.employee_no === 'EMP-0005' ? 532 : todayLate.has(e.employee_no) ? 540 + 16 + (h % 12) : 525 + (h % 24);
        const outMin = 18 * 60 + 5 + (h % 45);
        const status = todayLate.has(e.employee_no) ? 'late' : 'normal';
        const canOut = nowMinutes >= outMin + 10;
        await ins(db, 'attendance_records', {
          tenant_id: tenantId, employee_id: e.id, work_date: d, clock_in: localTimeIso(d, startMin), clock_out: canOut ? localTimeIso(d, outMin) : null,
          status, source: 'clock', note: e.employee_no === 'EMP-0005' ? '通勤顺利，提前到岗' : null,
        });
        continue;
      }
      const roll = h % 100;
      const baseStart = 540;
      const normalIn = 525 + (h % 23);
      const normalOut = 18 * 60 + 5 + ((h >> 3) % 50);
      if (roll < 4) {
        await ins(db, 'attendance_records', { tenant_id: tenantId, employee_id: e.id, work_date: d, clock_in: null, clock_out: null, status: 'absent', source: 'system', note: '全天未打卡' });
      } else if (roll < 15) {
        const lateIn = baseStart + 10 + 4 + ((h >> 2) % 26);
        await ins(db, 'attendance_records', { tenant_id: tenantId, employee_id: e.id, work_date: d, clock_in: localTimeIso(d, lateIn), clock_out: localTimeIso(d, normalOut), status: 'late', source: 'clock', note: null });
      } else if (roll < 20) {
        const earlyOut = 17 * 60 + (h % 45);
        await ins(db, 'attendance_records', { tenant_id: tenantId, employee_id: e.id, work_date: d, clock_in: localTimeIso(d, normalIn), clock_out: localTimeIso(d, earlyOut), status: 'early_leave', source: 'clock', note: null });
      } else if (roll >= 93) {
        const otOut = 20 * 60 + 15 + ((h >> 2) % 70);
        await ins(db, 'attendance_records', { tenant_id: tenantId, employee_id: e.id, work_date: d, clock_in: localTimeIso(d, normalIn), clock_out: localTimeIso(d, otOut), status: 'overtime', source: 'clock', note: '版本发布加班' });
      } else {
        await ins(db, 'attendance_records', { tenant_id: tenantId, employee_id: e.id, work_date: d, clock_in: localTimeIso(d, normalIn), clock_out: localTimeIso(d, normalOut), status: 'normal', source: 'clock', note: null });
      }
    }
  }

  // ================= 休假余额 =================
  for (const e of activeEmps) {
    if (e.status === 'terminated') continue;
    const hireYear = Number(dateOnly(e.hire_date).slice(0, 4));
    const years = year - hireYear;
    const annualTotal = years >= 3 ? 10 : years >= 1 ? 8 : 5;
    await ins(db, 'employee_leave_balances', { tenant_id: tenantId, employee_id: e.id, year, annual_total: annualTotal, comp_total: 2, sick_total: 6 });
  }

  // ================= 上月薪资批次（已发放） =================
  const prevPeriod = addDaysStr(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
  const prevRange = monthRange(prevPeriod);
  const prevEmps = emps.filter((e) => e.status !== 'terminated' && dateOnly(e.hire_date) <= prevRange.end && salaryByEmp[e.id]);
  const prevName = `${prevPeriod.slice(0, 4)} 年 ${Number(prevPeriod.slice(5, 7))} 月薪资`;
  const paidAt = new Date(new Date(`${addDaysStr(prevRange.end, 1)}T10:00:00+08:00`).getTime());
  const prevRun = await ins(db, 'payroll_runs', {
    tenant_id: tenantId, period: prevPeriod, name: prevName, status: 'paid', employee_count: prevEmps.length,
    note: '系统根据 11 月薪资档案与考勤记录自动核算，已完成发放。', created_by: hr?.id, created_at: daysAgo(18),
    calculated_at: daysAgo(18), confirmed_at: daysAgo(17), paid_at: paidAt.toISOString(),
  });
  let g = 0, ded = 0, net = 0, cost = 0, tax = 0;
  for (const e of prevEmps) {
    const p = salaryByEmp[e.id]; const h = hash(e.employee_no + prevPeriod);
    const late = h % 5 === 0 ? 1 : 0; const absent = 0;
    const attendanceDeduction = late * 30;
    const pay = calcPayroll({
      base: Number(p.base_salary), allowance: Number(p.post_allowance), performance: Number(p.performance_bonus), overtime: 0, bonus: 0,
      socialBase: Number(p.social_base), housingBase: Number(p.housing_base), specialDeduction: Number(p.special_deduction), attendanceDeduction, otherDeduction: 0,
    });
    await ins(db, 'payroll_payslips', {
      tenant_id: tenantId, run_id: prevRun.id, employee_id: e.id, employee_no: e.employee_no, employee_name: e.name, org_name: e.org_name, position_title: e.position_title,
      base_salary: pay.base_salary, post_allowance: pay.post_allowance, performance_bonus: pay.performance_bonus, overtime_pay: 0, bonus: 0, gross_total: pay.gross_total,
      social_insurance: pay.social_insurance, housing_fund: pay.housing_fund, personal_tax: pay.personal_tax, attendance_deduction: pay.attendance_deduction,
      other_deduction: 0, total_deduction: pay.total_deduction, net_pay: pay.net_pay, employer_social: pay.employer_social, employer_housing: pay.employer_housing,
      company_cost: pay.company_cost, late_count: late, absent_days: absent, leave_days: 0, bank_name: p.bank_name, bank_last4: p.bank_last4, created_at: daysAgo(18),
    });
    g += pay.gross_total; ded += pay.total_deduction; net += pay.net_pay; cost += pay.company_cost; tax += pay.personal_tax;
  }
  await db.query(`UPDATE payroll_runs SET gross_total=$2, deduction_total=$3, net_total=$4, company_cost=$5, tax_total=$6 WHERE id=$1`, [prevRun.id, round2(g), round2(ded), round2(net), round2(cost), round2(tax)]);

  // ================= OKR =================
  const q = Math.floor(new Date(`${today}T00:00:00Z`).getUTCMonth() / 3) + 1;
  const qStart = `${year}-${String((q - 1) * 3 + 1).padStart(2, '0')}-01`;
  const qEnd = (() => { const d = new Date(Date.UTC(year, q * 3, 0)); return d.toISOString().slice(0, 10); })();
  const cycle = await ins(db, 'okr_cycles', {
    tenant_id: tenantId, name: `${year} 年 Q${q} · 北极星 OKR`, period_type: 'quarter', start_date: qStart, end_date: qEnd, status: 'active',
    description: '聚焦客户价值、产品体验与组织效能，让每一个目标都可衡量、可追踪、可复盘。', created_by: admin?.id, created_at: daysAgo(35),
  });
  await ins(db, 'okr_cycles', {
    tenant_id: tenantId, name: `${year} 年 Q${Math.max(1, q - 1)} · 复盘归档`, period_type: 'quarter',
    start_date: addDaysStr(qStart, -92), end_date: addDaysStr(qStart, -1), status: 'closed', description: '上一季度目标复盘与归档。', created_by: admin?.id, created_at: daysAgo(130),
  });

  type KrDef = { title: string; start: number; target: number; current: number; unit: string; weight: number };
  type ObjDef = { key: string; no: string; title: string; description: string; category: string; status?: string; aligned?: string; krs: KrDef[] };
  const objDefs: ObjDef[] = [
    { key: 'ceo', no: 'EMP-0001', title: '年度经营目标高质量达成', description: '以客户成功为中心，实现收入稳健增长与组织效率同步提升。', category: 'growth', krs: [
      { title: '全年经常性收入（ARR）达到 1.2 亿元', start: 8600, target: 12000, current: 10850, unit: '万元', weight: 2 },
      { title: '年度新签企业客户数达到 120 家', start: 42, target: 120, current: 101, unit: '家', weight: 1.5 },
      { title: '经调整经营利润率提升至 12%', start: 4.5, target: 12, current: 9.8, unit: '%', weight: 1 },
    ] },
    { key: 'rd', no: 'EMP-0004', title: '建设高可用、可扩展的 HR 平台架构', description: '夯实云原生底座，保障核心版本高质量交付，支撑业务规模化增长。', category: 'efficiency', aligned: 'ceo', krs: [
      { title: '核心接口 P95 响应时间降低至 200ms 以内', start: 380, target: 200, current: 245, unit: 'ms', weight: 1.5 },
      { title: '生产环境服务可用性达到 99.95%', start: 99.5, target: 99.95, current: 99.91, unit: '%', weight: 1.5 },
      { title: '核心模块自动化测试覆盖率提升至 82%', start: 55, target: 82, current: 73, unit: '%', weight: 1 },
    ] },
    { key: 'product', no: 'EMP-0005', title: '打造 AI 原生的员工自助体验', description: '围绕员工高频场景，将请假、查薪、学习与目标管理整合为一站式智能工作台。', category: 'innovation', aligned: 'rd', krs: [
      { title: '员工高频事项自助解决率提升至 80%', start: 45, target: 80, current: 69, unit: '%', weight: 1.5 },
      { title: '智能工作台月活跃员工占比达到 88%', start: 52, target: 88, current: 76, unit: '%', weight: 1.2 },
      { title: '员工自助服务 NPS 提升至 55 分', start: 32, target: 55, current: 48, unit: '分', weight: 1 },
    ] },
    { key: 'frontend', no: 'EMP-0006', title: '提升前端体验与交付效率', description: '构建统一设计系统与组件资产，让高质量界面更快交付。', category: 'efficiency', aligned: 'rd', krs: [
      { title: '设计系统组件覆盖率达到 85%', start: 40, target: 85, current: 70, unit: '%', weight: 1.4 },
      { title: '前端首屏 LCP 控制在 1.8 秒以内', start: 3.6, target: 1.8, current: 2.1, unit: '秒', weight: 1.5 },
      { title: '前端缺陷逃逸率降低至 2% 以下', start: 8, target: 2, current: 3.2, unit: '%', weight: 1 },
    ] },
    { key: 'backend', no: 'EMP-0007', title: '薪酬与考勤计算引擎稳定性攻坚', description: '保障薪酬核算准确、及时、可追溯，为商业化奠定可信数据基础。', category: 'efficiency', krs: [
      { title: '薪酬核算端到端耗时缩短至 3 分钟', start: 14, target: 3, current: 5.5, unit: '分钟', weight: 1.5 },
      { title: '算薪结果与财务对账差异率降至 0', start: 0.8, target: 0, current: 0.1, unit: '%', weight: 2 },
      { title: '薪酬引擎单元测试覆盖率达到 90%', start: 46, target: 90, current: 78, unit: '%', weight: 1 },
    ] },
    { key: 'hr', no: 'EMP-0002', title: '完善关键人才培养与梯队建设', description: '通过管理者赋能与关键岗位继任计划，打造可持续的人才供应链。', category: 'team', krs: [
      { title: '关键岗位继任者覆盖率提升至 80%', start: 35, target: 80, current: 62, unit: '%', weight: 1.5 },
      { title: '管理者培训完成率达到 90%', start: 30, target: 90, current: 68, unit: '%', weight: 1.2 },
      { title: '关键人才保留率保持在 92% 以上', start: 86, target: 92, current: 94, unit: '%', weight: 1.3 },
    ] },
    { key: 'mkt', no: 'EMP-0009', title: '提升北辰 HR 品牌影响力', description: '以专业内容与客户案例建立行业心智，为增长持续输送高质量线索。', category: 'customer', krs: [
      { title: '季度 MQL 有效线索数达到 600 条', start: 280, target: 600, current: 455, unit: '条', weight: 1.5 },
      { title: '行业峰会与闭门会举办 6 场', start: 1, target: 6, current: 4, unit: '场', weight: 1 },
      { title: '客户案例深度内容发布 12 篇', start: 3, target: 12, current: 9, unit: '篇', weight: 1 },
    ] },
    { key: 'bd', no: 'EMP-0010', title: '突破华东区中大型企业客户', description: '聚焦制造业与科技行业标杆客户，提升商机转化效率。', category: 'growth', aligned: 'ceo', krs: [
      { title: '华东区新签合同额达到 2600 万元', start: 900, target: 2600, current: 1980, unit: '万元', weight: 2 },
      { title: '新增标杆客户 8 家', start: 2, target: 8, current: 6, unit: '家', weight: 1.2 },
      { title: '商机到签约转化率提升至 28%', start: 16, target: 28, current: 23, unit: '%', weight: 1 },
    ] },
    { key: 'fin', no: 'EMP-0011', title: '建立精细化财务预算与费控体系', description: '推动全面预算落地，让每一笔费用可追踪、可分析、可优化。', category: 'efficiency', status: 'completed', krs: [
      { title: '部门预算执行偏差率控制在 5% 以内', start: 12, target: 5, current: 3.2, unit: '%', weight: 1.5 },
      { title: '费用报销线上化率达到 98%', start: 60, target: 98, current: 100, unit: '%', weight: 1.2 },
      { title: '月度结账周期缩短至 3 个工作日', start: 7, target: 3, current: 3, unit: '天', weight: 1 },
    ] },
  ];
  const objIdByKey: Record<string, any> = {};
  const t = daysAgo(30);
  for (let idx = 0; idx < objDefs.length; idx++) {
    const def = objDefs[idx]; const owner = byNo.get(def.no); if (!owner) continue;
    const progress = (() => {
      let w = 0, s = 0; for (const k of def.krs) { w += k.weight; s += krAttainment(k.start, k.target, k.current) * k.weight; }
      return w ? round2(s / w) : 0;
    })();
    const obj = await ins(db, 'okr_objectives', {
      tenant_id: tenantId, cycle_id: cycle.id, employee_id: owner.id, title: def.title, description: def.description, category: def.category,
      status: def.status ?? 'active', progress: def.status === 'completed' ? 100 : progress, aligned_to: def.aligned ? objIdByKey[def.aligned] : null,
      created_by: [admin?.id, hr?.id][idx % 2], created_at: daysAgo(30 - idx), updated_at: daysAgo(2 + (idx % 3)),
    });
    objIdByKey[def.key] = obj.id;
    for (let ki = 0; ki < def.krs.length; ki++) {
      const k = def.krs[ki];
      const kr = await ins(db, 'okr_key_results', {
        tenant_id: tenantId, objective_id: obj.id, title: k.title, metric_start: k.start, metric_target: k.target, current_value: k.current, unit: k.unit, weight: k.weight,
        sort_order: ki, created_at: daysAgo(30 - idx), updated_at: daysAgo(2 + (idx % 3)),
      });
      const mid = round2(k.start + (k.current - k.start) * 0.55);
      const mid2 = round2(k.start + (k.current - k.start) * 0.82);
      const att = krAttainment(k.start, k.target, k.current);
      const conf = att >= 70 ? 'on_track' : att >= 40 ? 'at_risk' : 'off_track';
      const notes = ['阶段复盘：关键举措按计划推进，继续保持节奏。', '已完成核心里程碑，正在针对风险项制定改进动作。', '本周与协作方对齐资源，重点突破瓶颈环节。'];
      await ins(db, 'okr_checkins', { tenant_id: tenantId, key_result_id: kr.id, objective_id: obj.id, author_id: owner.user_id ?? admin?.id, author_name: owner.name, previous_value: k.start, new_value: mid, confidence: 'on_track', note: notes[(idx + ki) % 3], created_at: daysAgo(18) });
      await ins(db, 'okr_checkins', { tenant_id: tenantId, key_result_id: kr.id, objective_id: obj.id, author_id: owner.user_id ?? admin?.id, author_name: owner.name, previous_value: mid, new_value: mid2, confidence: att >= 45 ? 'on_track' : 'at_risk', note: notes[(idx + ki + 1) % 3], created_at: daysAgo(9) });
      await ins(db, 'okr_checkins', { tenant_id: tenantId, key_result_id: kr.id, objective_id: obj.id, author_id: owner.user_id ?? admin?.id, author_name: owner.name, previous_value: mid2, new_value: k.current, confidence: conf, note: notes[(idx + ki + 2) % 3], created_at: daysAgo(2) });
    }
  }

  // ================= 培训课程 =================
  type LessonDef = [string, number];
  type CourseDef = {
    code: string; title: string; subtitle: string; description: string; category: string; instructor: string; instructorTitle: string;
    format: string; level: string; duration: number; tags: string[]; cover: string; required: boolean; lessons: LessonDef[];
    sessions?: Array<{ title: string; dayOffset: number; startMin: number; endMin: number; location: string; capacity: number }>;
  };
  const courseDefs: CourseDef[] = [
    {
      code: 'TR-0001', title: '新员工入职指南：融入北辰的第一周', subtitle: '从文化、制度到协作工具，一站式开启你的北辰之旅', category: 'onboarding',
      instructor: '林婉清', instructorTitle: '人力资源负责人', format: 'online', level: '入门', duration: 75, tags: ['入职', '文化', '制度'], cover: 'indigo', required: true,
      description: '欢迎加入北辰科技！本课程将带你了解公司的使命愿景与价值观、核心人事制度、日常协作工具以及试用期成长路径，帮助你更快融入团队、安心开展工作。',
      lessons: [['欢迎加入北辰科技', 10], ['我们的使命、愿景与价值观', 15], ['人事制度与考勤休假', 15], ['办公协作与信息安全', 20], ['试用期目标与成长路径', 15]],
    },
    {
      code: 'TR-0002', title: '管理者必修：高绩效反馈与辅导', subtitle: '用 GROW 模型让每一次对话都产生改变', category: 'leadership',
      instructor: '沈安宁', instructorTitle: '组织发展顾问', format: 'offline', level: '进阶', duration: 180, tags: ['管理', '反馈', 'GROW'], cover: 'violet', required: true,
      description: '面向一线管理者的核心领导力课程。通过真实管理场景演练，掌握绩效反馈、辅导对话与关键人才保留的实用工具，让团队成员在你带领下持续成长。',
      lessons: [['管理者角色的三次转变', 30], ['GROW 对话框架', 45], ['情境演练：低绩效反馈', 45], ['案例研讨：留住关键人才', 60]],
      sessions: [{ title: 'Q4 管理者赋能营 · 上海场', dayOffset: 4, startMin: 14 * 60, endMin: 17 * 60, location: '上海·张江科学会堂 3F 培训室 A', capacity: 30 }],
    },
    {
      code: 'TR-0003', title: '信息安全与数据合规意识', subtitle: '每一位员工都是数据安全的第一道防线', category: 'compliance',
      instructor: '陈柏年', instructorTitle: '信息安全负责人', format: 'online', level: '通用', duration: 45, tags: ['安全', '合规', '必修'], cover: 'amber', required: true,
      description: '通过真实案例讲解数据分类分级、钓鱼邮件识别、密码与移动办公安全，以及个人信息保护红线，帮助每位员工建立日常安全习惯。',
      lessons: [['数据分类分级与保护', 12], ['钓鱼邮件识别实战', 13], ['移动办公与密码安全', 10], ['个人信息保护与合规红线', 10]],
    },
    {
      code: 'TR-0004', title: 'AI 时代的产品思维与 Prompt 工程', subtitle: '把大模型变成你的第二大脑与协作伙伴', category: 'professional',
      instructor: '陈晨', instructorTitle: '产品经理 · AI 产品方向', format: 'blended', level: '进阶', duration: 90, tags: ['AI', 'Prompt', '产品力'], cover: 'teal', required: false,
      description: '从结构化提示词到个人工作流搭建，结合真实 HR 业务场景，学习如何用大模型加速需求分析、方案设计与日常协作。',
      lessons: [['从想法到提示词：结构化表达', 20], ['少样本与思维链实战', 25], ['用 AI 加速需求分析', 20], ['搭建你的个人 AI 工作流', 25]],
      sessions: [{ title: '线上直播：Prompt 实战工作坊', dayOffset: 6, startMin: 15 * 60, endMin: 16 * 60 + 30, location: '飞书线上直播', capacity: 80 }],
    },
    {
      code: 'TR-0005', title: '结构化沟通：向上汇报与跨部门协作', subtitle: '结论先行，让沟通更有力量', category: 'professional',
      instructor: '顾清和', instructorTitle: '组织效能顾问', format: 'offline', level: '通用', duration: 120, tags: ['沟通', '汇报', '协作'], cover: 'sky', required: false,
      description: '掌握金字塔原理与结构化表达方法，在汇报、会议和跨部门协作中快速对齐目标、清晰传递观点、高效推动决策。',
      lessons: [['为什么你的汇报总是抓不住重点', 20], ['金字塔原理与结论先行', 30], ['跨部门协作的利益地图', 30], ['实战演练：三分钟电梯汇报', 40]],
      sessions: [{ title: '沟通力线下工作坊', dayOffset: 8, startMin: 9 * 60 + 30, endMin: 12 * 60, location: '上海·张江中心 A 座 12F 培训室', capacity: 20 }],
    },
    {
      code: 'TR-0006', title: '产品创新工作坊：从用户洞察到 MVP', subtitle: '用设计思维找到值得解决的真问题', category: 'product',
      instructor: '陈晨', instructorTitle: '产品经理', format: 'offline', level: '进阶', duration: 150, tags: ['创新', 'MVP', '用户洞察'], cover: 'rose', required: false,
      description: '围绕真实业务挑战，从用户访谈到问题定义，再到 MVP 方案设计与验证，完整体验一次轻量级产品创新冲刺。',
      lessons: [['设计思维与双钻模型', 25], ['用户访谈与洞察提炼', 35], ['定义问题与机会地图', 30], ['MVP 原型与验证实验', 60]],
      sessions: [{ title: '产品创新冲刺营 · 第 1 期', dayOffset: 11, startMin: 14 * 60, endMin: 16 * 60 + 30, location: '上海·张江中心 B 座 5F 创意空间', capacity: 16 }],
    },
    {
      code: 'TR-0007', title: '财务必修：预算意识与费用报销规范', subtitle: '业务懂财务，让每一笔投入都有回报', category: 'compliance',
      instructor: '吴静', instructorTitle: '财务经理', format: 'online', level: '通用', duration: 50, tags: ['财务', '预算', '报销'], cover: 'emerald', required: false,
      description: '介绍全面预算管理的基本逻辑、费用报销的标准流程与常见退单原因，帮助业务同学提升预算意识与报销效率。',
      lessons: [['读懂部门预算：从投入到产出', 15], ['费用报销标准与票据要求', 15], ['线上报销系统操作演示', 10], ['常见问题与合规红线', 10]],
    },
    {
      code: 'TR-0008', title: '顾问式销售进阶：大客户经营方法论', subtitle: '从关系型销售走向价值型销售', category: 'professional',
      instructor: '孙浩', instructorTitle: '商务拓展经理', format: 'blended', level: '进阶', duration: 100, tags: ['销售', '大客户', '顾问式'], cover: 'slate', required: false,
      description: '学习如何识别客户真实业务痛点、构建多角色决策地图，并用价值主张与标杆案例推动大客户成交与续约。',
      lessons: [['从产品推销到价值共创', 20], ['大客户决策地图与关键人分析', 25], ['SPIN 提问与需求挖掘', 30], ['方案呈现与异议处理', 25]],
      sessions: [{ title: '大客户经营实战分享', dayOffset: 9, startMin: 16 * 60, endMin: 17 * 60 + 30, location: '线上腾讯会议', capacity: 40 }],
    },
  ];
  const courses: Record<string, { course: any; lessons: any[]; sessions: any[] }> = {};
  for (const c of courseDefs) {
    const course = await ins(db, 'training_courses', {
      tenant_id: tenantId, code: c.code, title: c.title, subtitle: c.subtitle, description: c.description, category: c.category, instructor_name: c.instructor,
      instructor_title: c.instructorTitle, format: c.format, level: c.level, duration_minutes: c.duration, tags: c.tags, cover: c.cover, is_required: c.required,
      status: 'published', created_by: hr?.id ?? admin?.id, created_at: daysAgo(60 - Number(c.code.slice(-1)) * 3),
    });
    const lessons: any[] = [];
    for (let i = 0; i < c.lessons.length; i++) {
      lessons.push(await ins(db, 'training_lessons', { tenant_id: tenantId, course_id: course.id, title: c.lessons[i][0], duration_minutes: c.lessons[i][1], sort_order: i }));
    }
    const sessions: any[] = [];
    for (const s of c.sessions ?? []) {
      const d = addDaysStr(today, s.dayOffset);
      sessions.push(await ins(db, 'training_sessions', {
        tenant_id: tenantId, course_id: course.id, title: s.title, start_at: localTimeIso(d, s.startMin), end_at: localTimeIso(d, s.endMin), location: s.location, capacity: s.capacity, status: 'scheduled',
      }));
    }
    courses[c.code] = { course, lessons, sessions };
  }

  async function enroll(code: string, emp: any, doneCount: number, opts: { source?: string; sessionTitle?: string; enrolledDaysAgo?: number } = {}) {
    const c = courses[code]; if (!c || !emp) return;
    const total = c.lessons.length;
    const done = Math.max(0, Math.min(total, doneCount));
    const session = opts.sessionTitle ? c.sessions.find((s) => s.title === opts.sessionTitle) : null;
    const completed = total > 0 && done >= total;
    const minutes = c.lessons.slice(0, done).reduce((sum: number, l: any) => sum + Number(l.duration_minutes), 0);
    const e = await ins(db, 'training_enrollments', {
      tenant_id: tenantId, course_id: c.course.id, employee_id: emp.id, session_id: session?.id ?? null,
      status: completed ? 'completed' : done > 0 ? 'in_progress' : 'enrolled', progress: total ? Math.round((done / total) * 100) : 0,
      learning_minutes: minutes, source: opts.source ?? 'self',
      enrolled_at: daysAgo(opts.enrolledDaysAgo ?? 20), started_at: done > 0 ? daysAgo(12) : null, completed_at: completed ? daysAgo(4) : null,
      last_activity_at: done > 0 ? daysAgo(3) : null,
    });
    for (const l of c.lessons.slice(0, done)) {
      await ins(db, 'training_lesson_progress', { tenant_id: tenantId, enrollment_id: e.id, lesson_id: l.id, completed_at: daysAgo(4 + (total - done)) });
    }
    return e;
  }

  // 全员必修：新员工指南（本月入职的新同事只完成部分）、信息安全
  let idx = 0;
  for (const e of emps) {
    if (e.status === 'terminated' || e.status === 'leave') continue;
    const hiredDays = Math.floor((Date.now() - new Date(dateOnly(e.hire_date) + 'T00:00:00+08:00').getTime()) / 86400_000);
    const newbie = hiredDays < 30;
    if (e.status !== 'leave') {
      await enroll('TR-0001', e, newbie ? 2 : 5, { source: 'assigned', enrolledDaysAgo: newbie ? Math.max(1, hiredDays) : 40 });
      // 安全课程：约 1/3 已完成、1/3 在学、其余待开始
      const secDone = idx % 3 === 0 ? 4 : idx % 3 === 1 ? (newbie ? 0 : 2) : 0;
      await enroll('TR-0003', e, secDone, { source: 'assigned', enrolledDaysAgo: 25 });
    }
    idx++;
  }
  // 管理者赋能营：M 序列成员
  for (const e of emps) {
    if (!['EMP-0001', 'EMP-0002', 'EMP-0004', 'EMP-0008', 'EMP-0009'].includes(e.employee_no)) continue;
    await enroll('TR-0002', e, e.employee_no === 'EMP-0001' ? 2 : e.employee_no === 'EMP-0004' ? 1 : e.employee_no === 'EMP-0002' ? 2 : 0, {
      source: 'assigned', sessionTitle: 'Q4 管理者赋能营 · 上海场', enrolledDaysAgo: 15,
    });
  }
  // 特色选修：形成真实的学习中数据
  await enroll('TR-0004', byNo.get('EMP-0005'), 2, { sessionTitle: '线上直播：Prompt 实战工作坊', enrolledDaysAgo: 9 });
  await enroll('TR-0004', byNo.get('EMP-0006'), 3, { sessionTitle: '线上直播：Prompt 实战工作坊', enrolledDaysAgo: 8 });
  await enroll('TR-0004', byNo.get('EMP-0007'), 1, { enrolledDaysAgo: 7 });
  await enroll('TR-0004', byNo.get('EMP-0009'), 0, { sessionTitle: '线上直播：Prompt 实战工作坊', enrolledDaysAgo: 5 });
  await enroll('TR-0004', byNo.get('EMP-0010'), 0, { enrolledDaysAgo: 4 });
  await enroll('TR-0005', byNo.get('EMP-0010'), 2, { sessionTitle: '沟通力线下工作坊', enrolledDaysAgo: 10 });
  await enroll('TR-0006', byNo.get('EMP-0005'), 1, { sessionTitle: '产品创新冲刺营 · 第 1 期', enrolledDaysAgo: 6 });
  await enroll('TR-0006', byNo.get('EMP-0019'), 0, { sessionTitle: '产品创新冲刺营 · 第 1 期', enrolledDaysAgo: 5 });
  await enroll('TR-0007', byNo.get('EMP-0002'), 3, { enrolledDaysAgo: 12 });
  await enroll('TR-0007', byNo.get('EMP-0005'), 1, { enrolledDaysAgo: 6 });
  await enroll('TR-0008', byNo.get('EMP-0010'), 2, { sessionTitle: '大客户经营实战分享', enrolledDaysAgo: 11 });
  await enroll('TR-0008', byNo.get('EMP-0016'), 0, { sessionTitle: '大客户经营实战分享', enrolledDaysAgo: 3 });
  // 林婉清 2/4、陈晨 2/4 已在 TR-0003 通用循环内按索引生成，额外修正为更贴近演示预期
  await db.query(`UPDATE training_enrollments e SET progress=50, status='in_progress', completed_at=NULL FROM training_courses c WHERE e.course_id=c.id AND c.code='TR-0003' AND e.employee_id=$1 AND e.progress NOT IN (100)`, [byNo.get('EMP-0005')?.id ?? '00000000-0000-0000-0000-000000000000']);
  const e5 = byNo.get('EMP-0005'); const c3 = courses['TR-0003'];
  if (e5 && c3) {
    const en5 = await db.one<any>(`SELECT * FROM training_enrollments WHERE course_id=$1 AND employee_id=$2`, [c3.course.id, e5.id]);
    if (en5 && Number(en5.progress) !== 100) {
      for (const l of c3.lessons.slice(0, 2)) await db.query(`INSERT INTO training_lesson_progress (tenant_id, enrollment_id, lesson_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [tenantId, en5.id, l.id]);
      await db.query(`UPDATE training_enrollments SET progress=50, status='in_progress', learning_minutes=25, completed_at=NULL, started_at=now(), last_activity_at=now() WHERE id=$1`, [en5.id]);
    }
  }

  // ================= 通知 / 审计补充 =================
  if (employeeU) {
    await ins(db, 'notifications', { tenant_id: tenantId, user_id: employeeU.id, type: 'payroll', title: '11 月薪资单已发布', body: `${prevName}已发放，点击查看工资条明细。`, link: '/payroll?tab=mine', created_at: daysAgo(16) });
    await ins(db, 'notifications', { tenant_id: tenantId, user_id: employeeU.id, type: 'attendance', title: '年假申请已提交', body: '你的年假申请正在等待直属负责人审批。', link: '/attendance?tab=mine', created_at: hoursAgo(5) });
  }
  if (managerU) {
    await ins(db, 'notifications', { tenant_id: tenantId, user_id: managerU.id, type: 'attendance', title: '待审批：陈晨的年假申请', body: '陈晨提交了 2 天年假申请，请及时处理。', link: '/attendance?tab=leaves', created_at: hoursAgo(5) });
    await ins(db, 'notifications', { tenant_id: tenantId, user_id: managerU.id, type: 'performance', title: 'Q4 OKR 进度提醒', body: '本季度已进入冲刺阶段，请关注团队目标进度并完成本周 check-in。', link: '/performance', created_at: hoursAgo(9) });
  }
  if (hr) {
    await ins(db, 'notifications', { tenant_id: tenantId, user_id: hr.id, type: 'payroll', title: '本月薪资待核算', body: '员工考勤已同步，可前往薪酬管理生成本月薪资批次。', link: '/payroll', created_at: hoursAgo(4) });
  }
  const p2Audits = [
    ['payroll.pay', 'payroll_run', prevRun.id, `${prevName}已发放，实发合计 ¥${round2(net).toLocaleString('zh-CN')}`, { period: prevPeriod }, daysAgo(16)],
    ['performance.cycle_create', 'okr_cycle', cycle.id, `创建绩效周期「${cycle.name}」`, { quarter: q }, daysAgo(35)],
    ['training.assign', 'training_course', courses['TR-0002'].course.id, '指派必修课程「管理者必修：高绩效反馈与辅导」', { count: 5 }, daysAgo(15)],
    ['attendance.leave_apply', 'attendance_leave_request', null, `何军提交年假申请 ${leaveDefs[0].no}（6 天）`, { days: 6 }, daysAgo(4)],
    ['attendance.leave_approved', 'attendance_leave_request', null, `王磊通过与陈晨的个人假申请 ${leaveDefs[1].no}`, {}, daysAgo(6)],
  ];
  for (const [action, entityType, entityId, summary, detail, createdAt] of p2Audits as any[]) {
    await ins(db, 'audit_logs', { tenant_id: tenantId, actor_id: hr?.id ?? admin?.id, actor_name: hr?.name ?? '林婉清', action, entity_type: entityType, entity_id: entityId, summary, detail, created_at: createdAt });
  }
}
