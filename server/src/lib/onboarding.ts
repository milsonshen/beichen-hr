import type { Db } from '../db/driver.js';
import { addDays, nextDocNo, parseJson, toDateOnly } from './util.js';

export interface OnboardingTemplateTask { title: string; category: string; assignee_role: string; dueOffset: number; }

export const DEFAULT_ONBOARDING_TASKS: OnboardingTemplateTask[] = [
  { title: '提交入职材料（身份证、学历证明、离职证明）', category: 'candidate', assignee_role: 'candidate', dueOffset: -3 },
  { title: '完成背景调查', category: 'background', assignee_role: 'hr', dueOffset: -2 },
  { title: '签订劳动合同与保密协议', category: 'contract', assignee_role: 'hr', dueOffset: 0 },
  { title: '创建邮箱与系统账号', category: 'it', assignee_role: 'it', dueOffset: 0 },
  { title: '准备办公设备与工位', category: 'it', assignee_role: 'it', dueOffset: 0 },
  { title: '安排入职培训与导师', category: 'training', assignee_role: 'hr', dueOffset: 1 },
  { title: '办理社保公积金增员', category: 'admin', assignee_role: 'hr', dueOffset: 1 },
  { title: '试用期目标设定与沟通', category: 'manager', assignee_role: 'manager', dueOffset: 3 },
];

/** 为入职流程生成默认任务清单（日期相对预计入职日） */
export async function createDefaultTasks(db: Db, tenantId: string, caseId: string, plannedHireDate: string | Date, startOrder = 0): Promise<void> {
  let order = startOrder;
  for (const t of DEFAULT_ONBOARDING_TASKS) {
    await db.query(
      `INSERT INTO onboarding_tasks (tenant_id, case_id, title, category, assignee_role, due_date, sort_order) VALUES ($1,$2,$3,$4,$5,$6::date,$7)`,
      [tenantId, caseId, t.title, t.category, t.assignee_role, addDays(plannedHireDate, t.dueOffset), order++]);
  }
}

/**
 * 候选人接受 Offer 后，自动创建入职 case 与默认任务清单。
 * 返回新建的 onboarding_cases 行。
 */
export async function createOnboardingFromOffer(tx: Db, ctx: { tenantId: string; userId?: string | null }, offer: any): Promise<any> {
  const cand = await tx.one(`SELECT * FROM candidates WHERE id=$1 AND tenant_id=$2`, [offer.candidate_id, ctx.tenantId]);
  const reqRow = offer.requisition_id ? await tx.one(`SELECT * FROM job_requisitions WHERE id=$1 AND tenant_id=$2`, [offer.requisition_id, ctx.tenantId]) : null;
  const existing = await tx.one(`SELECT * FROM onboarding_cases WHERE tenant_id=$1 AND offer_id=$2`, [ctx.tenantId, offer.id]);
  if (existing) return existing;
  const year = new Date().getFullYear();
  const caseNo = await nextDocNo(tx, ctx.tenantId, 'onboarding_cases', 'case_no', `ONB-${year}`);
  const managerId = reqRow?.hiring_manager_id ?? null;
  const row = await tx.one(
    `INSERT INTO onboarding_cases (tenant_id, case_no, candidate_id, application_id, offer_id, name, email, phone, position_id, org_unit_id, manager_id, job_title, planned_hire_date, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::date,'in_progress') RETURNING *`,
    [ctx.tenantId, caseNo, offer.candidate_id, offer.application_id, offer.id, cand?.name ?? '新员工', cand?.email ?? null, cand?.phone ?? null,
      offer.position_id ?? reqRow?.position_id ?? null, offer.org_unit_id ?? reqRow?.org_unit_id ?? null, managerId, offer.job_title, toDateOnly(offer.planned_hire_date)]);
  await createDefaultTasks(tx, ctx.tenantId, row.id, offer.planned_hire_date);
  return row;
}

export function onboardingProgress(tasks: any[]): { total: number; done: number; percent: number } {
  const total = tasks.length;
  const done = tasks.filter((t) => t.status === 'done').length;
  return { total, done, percent: total ? Math.round((done / total) * 100) : 0 };
}

export const ONBOARDING_STATUS_LABEL: Record<string, string> = { pending: '待启动', in_progress: '办理中', completed: '已入职', cancelled: '已取消' };
export const TASK_ROLE_LABEL: Record<string, string> = { hr: 'HR', candidate: '候选人', it: 'IT / 行政', manager: '用人部门', admin: 'HR 运营' };
export const TASK_CATEGORY_LABEL: Record<string, string> = { candidate: '资料', background: '背调', contract: '合同', it: 'IT 准备', training: '培训', admin: '人事手续', manager: '试用期' };
export { parseJson };
