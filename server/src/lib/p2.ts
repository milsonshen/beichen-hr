import type { Db } from '../db/driver.js';
import { ROLE_SEEDS } from './permissions.js';

/** P2 业务统一按北京时间计算“今天”、班次和薪资期间，避免服务器 UTC 跨日。 */
export const TZ = 'Asia/Shanghai';

export function localDate(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export function localPeriod(d: Date = new Date()): string {
  return localDate(d).slice(0, 7);
}

export function addDaysStr(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new Error(`无效日期：${dateStr}`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** ISO weekday：周一=1 … 周日=7 */
export function isoWeekday(dateStr: string): number {
  const n = new Date(`${dateStr}T00:00:00Z`).getUTCDay();
  return n === 0 ? 7 : n;
}

export function mondayOf(dateStr: string): string {
  return addDaysStr(dateStr, 1 - isoWeekday(dateStr));
}

export function monthRange(period: string): { start: string; end: string; days: number } {
  if (!/^\d{4}-\d{2}$/.test(period)) throw new Error('期间格式应为 YYYY-MM');
  const [y, m] = period.split('-').map(Number);
  if (m < 1 || m > 12) throw new Error('月份无效');
  const start = `${period}-01`;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start, end: `${period}-${String(last).padStart(2, '0')}`, days: last };
}

export function timeToMinutes(t: string): number {
  const [h, m] = String(t || '00:00').split(':').map(Number);
  return h * 60 + (m || 0);
}

export function minutesOfLocalDay(d: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return h * 60 + m;
}

/** 将北京时间的日期 + HH:mm 转为 timestamptz ISO 字符串（中国无夏令时，固定 +08:00）。 */
export function localTimeIso(dateStr: string, minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return new Date(`${dateStr}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+08:00`).toISOString();
}

/** 统计起止日期（含）内的工作日数量，周一至周五；当前产品不接入法定节假日表。 */
export function countWorkdays(start: string, end: string): number {
  let n = 0;
  for (let d = start; d <= end; d = addDaysStr(d, 1)) {
    if (isoWeekday(d) <= 5) n++;
  }
  return n;
}

export function round2(n: number): number {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export const SOCIAL_EMPLOYEE_RATE = 0.105; // 养老 8% + 医疗 2% + 失业 0.5%
export const HOUSING_RATE = 0.07;
export const EMPLOYER_SOCIAL_RATE = 0.265; // 养老 16% + 医疗 9.8% + 失业 0.5% + 工伤 0.2%

/** 中国居民个人工资薪金所得月度预扣税率表（简化月度口径）。 */
export function calcMonthlyTax(taxable: number): number {
  const t = Math.max(0, taxable);
  if (t <= 3000) return round2(t * 0.03);
  if (t <= 12000) return round2(t * 0.1 - 210);
  if (t <= 25000) return round2(t * 0.2 - 1410);
  if (t <= 35000) return round2(t * 0.25 - 2660);
  if (t <= 55000) return round2(t * 0.3 - 4410);
  if (t <= 80000) return round2(t * 0.35 - 7160);
  return round2(t * 0.45 - 15160);
}

export function calcPayroll(input: {
  base: number; allowance: number; performance: number; overtime?: number; bonus?: number;
  socialBase: number; housingBase: number; specialDeduction: number; attendanceDeduction?: number; otherDeduction?: number;
}) {
  const base = round2(input.base);
  const postAllowance = round2(input.allowance);
  const performanceBonus = round2(input.performance);
  const overtimePay = round2(input.overtime ?? 0);
  const bonus = round2(input.bonus ?? 0);
  const attendanceDeduction = round2(Math.max(0, input.attendanceDeduction ?? 0));
  const otherDeduction = round2(Math.max(0, input.otherDeduction ?? 0));
  const gross = round2(base + postAllowance + performanceBonus + overtimePay + bonus);
  const social = round2(Math.max(0, input.socialBase) * SOCIAL_EMPLOYEE_RATE);
  const housing = round2(Math.max(0, input.housingBase) * HOUSING_RATE);
  const taxable = gross - social - housing - Math.max(0, input.specialDeduction) - 5000;
  const tax = calcMonthlyTax(taxable);
  const totalDeduction = round2(social + housing + tax + attendanceDeduction + otherDeduction);
  const net = round2(gross - totalDeduction);
  const employerSocial = round2(Math.max(0, input.socialBase) * EMPLOYER_SOCIAL_RATE);
  const employerHousing = round2(Math.max(0, input.housingBase) * HOUSING_RATE);
  return {
    base_salary: base, post_allowance: postAllowance, performance_bonus: performanceBonus,
    overtime_pay: overtimePay, bonus, gross_total: gross,
    social_insurance: social, housing_fund: housing, personal_tax: tax,
    attendance_deduction: attendanceDeduction, other_deduction: otherDeduction, total_deduction: totalDeduction,
    net_pay: net, employer_social: employerSocial, employer_housing: employerHousing,
    company_cost: round2(gross + employerSocial + employerHousing),
  };
}

/**
 * 系统角色权限增量同步：已有数据库升级 P2 时不重置管理员自定义权限，只把新增权限并入系统角色。
 * 每次启动幂等执行。
 */
export async function syncRolePermissions(db: Db): Promise<void> {
  for (const seed of ROLE_SEEDS) {
    const rows = await db.query<any>(`SELECT id, permissions FROM roles WHERE code=$1 AND is_system=true`, [seed.code]);
    for (const row of rows.rows) {
      let current: string[] = [];
      try { current = Array.isArray(row.permissions) ? row.permissions : JSON.parse(row.permissions || '[]'); } catch { current = []; }
      if (current.includes('*')) continue;
      const merged = Array.from(new Set([...current, ...seed.permissions]));
      if (merged.length !== current.length) {
        await db.query(`UPDATE roles SET permissions=$2::jsonb WHERE id=$1`, [row.id, JSON.stringify(merged)]);
      }
    }
  }
}
