import { z } from 'zod';
import type { Db } from '../db/driver.js';
import type { AuthContext } from './util.js';
import { audit, notify, parseJson } from './util.js';
import { badRequest, conflict, forbidden, notFound } from './errors.js';

export const approverSchema = z.object({
  type: z.enum(['manager', 'role', 'user', 'initiator']),
  value: z.string().optional(),
}).superRefine((a, ctx) => {
  // role / user 类型必须在保存定义时就指定目标，避免到运行期才出现“找不到审批人”
  if ((a.type === 'role' || a.type === 'user') && !a.value) {
    ctx.addIssue({ code: 'custom', message: `审批人类型为 ${a.type} 时必须填写 value` });
  }
});
export const whenSchema = z.object({
  field: z.string().min(1),
  op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in']),
  value: z.any(),
});
export const stepSchema = z.object({
  key: z.string().min(1),
  name: z.string().min(1),
  approver: approverSchema,
  when: whenSchema.optional(),
});
export const stepsSchema = z.array(stepSchema).min(1, '审批流至少需要一个节点');

export type WorkflowStep = z.infer<typeof stepSchema>;

function evaluateWhen(when: z.infer<typeof whenSchema>, payload: Record<string, any>): boolean {
  const v = payload?.[when.field];
  switch (when.op) {
    case 'eq': return v === when.value;
    case 'neq': return v !== when.value;
    case 'gt': return Number(v) > Number(when.value);
    case 'gte': return Number(v) >= Number(when.value);
    case 'lt': return Number(v) < Number(when.value);
    case 'lte': return Number(v) <= Number(when.value);
    case 'in': return Array.isArray(when.value) && when.value.includes(v);
    default: return true;
  }
}

function entityLink(entityType: string, entityId: string): string {
  if (entityType === 'requisition') return `/recruiting/requisitions?focus=${entityId}`;
  if (entityType === 'offer') return `/recruiting/offers?focus=${entityId}`;
  return '/approvals';
}

async function resolveAssignees(db: Db, inst: any, step: WorkflowStep): Promise<string[]> {
  const payload: any = parseJson(inst.payload, {});
  const applicantId: string | null = inst.applicant_id;
  let ids: string[] = [];
  const type = step.approver.type;
  if (type === 'manager') {
    const empId = payload.hiring_manager_id || payload.manager_employee_id || payload.manager_id;
    if (!empId) throw badRequest('NO_APPROVER', `审批节点「${step.name}」无法确定审批人：业务单据缺少用人部门负责人`);
    const emp = await db.one(`SELECT user_id, name FROM employees WHERE id=$1 AND tenant_id=$2`, [empId, inst.tenant_id]);
    if (!emp) throw badRequest('NO_APPROVER', `审批节点「${step.name}」的用人部门负责人不存在`);
    if (!emp.user_id) throw badRequest('NO_APPROVER', `审批节点「${step.name}」无法流转：用人部门负责人「${emp.name}」尚未绑定系统账号`);
    ids = [emp.user_id];
  } else if (type === 'role') {
    const rows = (await db.query(
      `SELECT u.id FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN roles r ON r.id = ur.role_id
       WHERE u.tenant_id=$1 AND r.tenant_id=$1 AND r.code=$2 AND u.status='active'
       ORDER BY u.created_at`, [inst.tenant_id, step.approver.value])).rows;
    ids = rows.map((r) => r.id);
  } else if (type === 'user') {
    if (!step.approver.value) throw badRequest('NO_APPROVER', `审批节点「${step.name}」未指定审批人`);
    const u = await db.one(`SELECT id FROM users WHERE id=$1 AND tenant_id=$2 AND status='active'`, [step.approver.value, inst.tenant_id]);
    if (!u) throw badRequest('NO_APPROVER', `审批节点「${step.name}」指定的审批人不存在或已停用`);
    ids = [u.id];
  } else if (type === 'initiator') {
    if (!applicantId) throw badRequest('NO_APPROVER', `审批节点「${step.name}」缺少发起人`);
    ids = [applicantId];
  }
  // 发起人回避：当同一节点还有其他可用审批人时，排除发起人本人，避免自己审自己。
  // 但如果唯一符合条件的审批人就是发起人（例如总经理本人发起的 ≥60 万 Offer），必须保留该待办让其显式审批，
  // 否则关键风控节点会被静默跳过，审批轨迹也会缺失。
  const unique = Array.from(new Set(ids));
  const others = unique.filter((id) => id !== applicantId);
  return others.length > 0 ? others : unique;
}

async function addEvent(db: Db, tenantId: string, instanceId: string, actorId: string | null, action: string, stepName: string | null, comment: string | null) {
  await db.query(`INSERT INTO workflow_events (tenant_id, instance_id, actor_id, action, step_name, comment) VALUES ($1,$2,$3,$4,$5,$6)`, [tenantId, instanceId, actorId, action, stepName, comment]);
}

async function finish(db: Db, ctx: AuthContext, inst: any, status: 'approved' | 'rejected' | 'withdrawn'): Promise<void> {
  await db.query(`UPDATE workflow_instances SET status=$2, updated_at=now(), completed_at=now() WHERE id=$1`, [inst.id, status]);
  await addEvent(db, inst.tenant_id, inst.id, ctx.userId, status, null, null);
  const link = entityLink(inst.entity_type, inst.entity_id);
  if (inst.entity_type === 'requisition') {
    if (status === 'approved') {
      await db.query(`UPDATE job_requisitions SET status='open', published_at=now(), updated_at=now() WHERE id=$1 AND tenant_id=$2`, [inst.entity_id, inst.tenant_id]);
    } else if (status === 'rejected') {
      await db.query(`UPDATE job_requisitions SET status='rejected', updated_at=now() WHERE id=$1 AND tenant_id=$2`, [inst.entity_id, inst.tenant_id]);
    } else if (status === 'withdrawn') {
      await db.query(`UPDATE job_requisitions SET status='draft', updated_at=now() WHERE id=$1 AND tenant_id=$2`, [inst.entity_id, inst.tenant_id]);
    }
  } else if (inst.entity_type === 'offer') {
    if (status === 'approved') {
      await db.query(`UPDATE offers SET status='approved', updated_at=now() WHERE id=$1 AND tenant_id=$2`, [inst.entity_id, inst.tenant_id]);
    } else if (status === 'rejected') {
      await db.query(`UPDATE offers SET status='rejected', updated_at=now() WHERE id=$1 AND tenant_id=$2`, [inst.entity_id, inst.tenant_id]);
    } else if (status === 'withdrawn') {
      await db.query(`UPDATE offers SET status='draft', updated_at=now() WHERE id=$1 AND tenant_id=$2`, [inst.entity_id, inst.tenant_id]);
    }
  }
  if (inst.applicant_id && status !== 'withdrawn') {
    await notify(db, inst.tenant_id, inst.applicant_id, {
      type: status === 'approved' ? 'success' : 'warning',
      title: status === 'approved' ? `审批通过：${inst.title}` : `审批被驳回：${inst.title}`,
      body: status === 'approved' ? '流程已全部通过，业务单据已自动更新。' : '请查看审批意见并修改后重新提交。',
      link,
    });
  }
  await audit(db, ctx, {
    action: `workflow.${status}`,
    entityType: inst.entity_type,
    entityId: inst.entity_id,
    summary: `审批流程「${inst.title}」${status === 'approved' ? '全部通过' : status === 'rejected' ? '被驳回' : '已撤回'}`,
    detail: { instance_id: inst.id, definition: inst.definition_code },
  });
}

async function advance(db: Db, ctx: AuthContext, instanceId: string, fromIndex: number): Promise<void> {
  const inst = await db.one(`SELECT * FROM workflow_instances WHERE id=$1`, [instanceId]);
  if (!inst) throw notFound('审批流程');
  const def = await db.one(`SELECT * FROM workflow_definitions WHERE id=$1`, [inst.definition_id]);
  const steps: WorkflowStep[] = parseJson(def?.steps, []);
  const payload = parseJson(inst.payload, {});
  for (let i = fromIndex; i < steps.length; i++) {
    const step = steps[i];
    if (step.when && !evaluateWhen(step.when, payload)) {
      await addEvent(db, inst.tenant_id, inst.id, ctx.userId, 'skip', step.name, '条件不满足，自动跳过');
      continue;
    }
    const assignees = await resolveAssignees(db, inst, step);
    if (assignees.length === 0) {
      await addEvent(db, inst.tenant_id, inst.id, ctx.userId, 'skip', step.name, '无需审批（发起人回避或无可用的其他审批人），自动通过');
      continue;
    }
    for (const uid of assignees) {
      await db.query(
        `INSERT INTO workflow_tasks (tenant_id, instance_id, step_index, step_key, step_name, assignee_user_id) VALUES ($1,$2,$3,$4,$5,$6)`,
        [inst.tenant_id, inst.id, i, step.key, step.name, uid],
      );
      await notify(db, inst.tenant_id, uid, {
        type: 'approval',
        title: `待你审批：${inst.title}`,
        body: `${ctx.userName} 提交的「${inst.title}」等待你处理 · ${step.name}`,
        link: entityLink(inst.entity_type, inst.entity_id),
      });
    }
    await db.query(`UPDATE workflow_instances SET current_step=$2, updated_at=now() WHERE id=$1`, [inst.id, i]);
    return;
  }
  await finish(db, ctx, inst, 'approved');
}

export interface StartWorkflowInput {
  definitionCode: string;
  entityType: string;
  entityId: string;
  title: string;
  summary?: string;
  payload?: Record<string, any>;
}

export async function startWorkflow(db: Db, ctx: AuthContext, input: StartWorkflowInput): Promise<any> {
  const def = await db.one(`SELECT * FROM workflow_definitions WHERE tenant_id=$1 AND code=$2 AND is_active=true`, [ctx.tenantId, input.definitionCode]);
  if (!def) throw badRequest('WORKFLOW_NOT_FOUND', `未找到启用的审批流「${input.definitionCode}」`);
  const inst = await db.one(
    `INSERT INTO workflow_instances (tenant_id, definition_id, definition_code, entity_type, entity_id, title, summary, applicant_id, payload)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) RETURNING *`,
    [ctx.tenantId, def.id, def.code, input.entityType, input.entityId, input.title, input.summary ?? null, ctx.userId, JSON.stringify(input.payload ?? {})],
  );
  await addEvent(db, ctx.tenantId, inst.id, ctx.userId, 'submit', null, input.summary ?? null);
  await advance(db, ctx, inst.id, 0);
  return getInstance(db, ctx.tenantId, inst.id);
}

export async function getInstance(db: Db, tenantId: string, instanceId: string): Promise<any | null> {
  const inst = await db.one(
    `SELECT i.*, d.name AS definition_name, d.steps AS definition_steps, u.name AS applicant_name, u.title AS applicant_title
     FROM workflow_instances i
     LEFT JOIN workflow_definitions d ON d.id = i.definition_id
     LEFT JOIN users u ON u.id = i.applicant_id
     WHERE i.id=$1 AND i.tenant_id=$2`, [instanceId, tenantId]);
  if (!inst) return null;
  const tasks = (await db.query(
    `SELECT t.*, u.name AS assignee_name, u.title AS assignee_title, u.email AS assignee_email
     FROM workflow_tasks t JOIN users u ON u.id = t.assignee_user_id
     WHERE t.instance_id=$1 ORDER BY t.step_index ASC, t.created_at ASC`, [instanceId])).rows;
  const events = (await db.query(
    `SELECT e.*, u.name AS actor_name, u.title AS actor_title
     FROM workflow_events e LEFT JOIN users u ON u.id = e.actor_id
     WHERE e.instance_id=$1 ORDER BY e.created_at ASC, e.id ASC`, [instanceId])).rows;
  return {
    ...inst,
    payload: parseJson(inst.payload, {}),
    definition_steps: parseJson(inst.definition_steps, []),
    // steps 统一为“实际产生的审批任务”（含状态、处理人、意见），定义节点见 definition_steps
    steps: tasks,
    tasks,
    events,
  };
}

export async function getLatestForEntity(db: Db, tenantId: string, entityType: string, entityId: string): Promise<any | null> {
  const row = await db.one(`SELECT id FROM workflow_instances WHERE tenant_id=$1 AND entity_type=$2 AND entity_id=$3 ORDER BY created_at DESC LIMIT 1`, [tenantId, entityType, entityId]);
  if (!row) return null;
  return getInstance(db, tenantId, row.id);
}

async function loadTaskForUpdate(tx: Db, ctx: AuthContext, taskId: string): Promise<any> {
  const task = await tx.one(
    `SELECT t.*, i.status AS inst_status, i.applicant_id, i.title AS inst_title, i.entity_type, i.entity_id, i.definition_id, i.current_step, i.tenant_id AS inst_tenant
     FROM workflow_tasks t JOIN workflow_instances i ON i.id = t.instance_id
     WHERE t.id=$1 AND t.tenant_id=$2 FOR UPDATE OF t`, [taskId, ctx.tenantId]);
  if (!task) throw notFound('审批任务');
  if (task.assignee_user_id !== ctx.userId) throw forbidden('只有当前审批人可以处理该任务');
  if (task.status !== 'pending') throw conflict('该审批任务已处理', 'TASK_ALREADY_HANDLED');
  if (task.inst_status !== 'running') throw conflict('审批流程已结束', 'INSTANCE_NOT_RUNNING');
  return task;
}

export async function actOnTask(db: Db, ctx: AuthContext, taskId: string, action: 'approve' | 'reject', comment?: string): Promise<any> {
  return db.tx(async (tx) => {
    const task = await loadTaskForUpdate(tx, ctx, taskId);
    const newStatus = action === 'approve' ? 'approved' : 'rejected';
    await tx.query(`UPDATE workflow_tasks SET status=$2, comment=$3, acted_at=now() WHERE id=$1`, [taskId, newStatus, comment ?? null]);
    await addEvent(tx, ctx.tenantId, task.instance_id, ctx.userId, action, task.step_name, comment ?? null);
    await audit(tx, ctx, {
      action: `workflow.task_${action}`,
      entityType: task.entity_type,
      entityId: task.entity_id,
      summary: `${action === 'approve' ? '通过' : '驳回'}审批节点「${task.step_name}」：${task.inst_title}`,
      detail: { instance_id: task.instance_id, task_id: taskId, comment: comment ?? null },
    });
    if (action === 'reject') {
      await tx.query(`UPDATE workflow_tasks SET status='cancelled' WHERE instance_id=$1 AND status='pending'`, [task.instance_id]);
      const inst = await tx.one(`SELECT * FROM workflow_instances WHERE id=$1`, [task.instance_id]);
      await finish(tx, ctx, inst, 'rejected');
    } else {
      const remaining = await tx.one(`SELECT count(*)::int AS c FROM workflow_tasks WHERE instance_id=$1 AND step_index=$2 AND status='pending'`, [task.instance_id, task.step_index]);
      if ((remaining?.c ?? 0) === 0) {
        await advance(tx, ctx, task.instance_id, task.step_index + 1);
      }
    }
    return getInstance(tx, ctx.tenantId, task.instance_id);
  });
}

export async function transferTask(db: Db, ctx: AuthContext, taskId: string, targetUserId: string, comment?: string): Promise<any> {
  return db.tx(async (tx) => {
    const task = await loadTaskForUpdate(tx, ctx, taskId);
    const target = await tx.one(`SELECT id, name FROM users WHERE id=$1 AND tenant_id=$2 AND status='active'`, [targetUserId, ctx.tenantId]);
    if (!target) throw badRequest('TARGET_INVALID', '转交目标用户不存在或已停用');
    if (target.id === ctx.userId) throw badRequest('TARGET_INVALID', '不能转交给自己');
    await tx.query(`UPDATE workflow_tasks SET assignee_user_id=$2 WHERE id=$1`, [taskId, targetUserId]);
    await addEvent(tx, ctx.tenantId, task.instance_id, ctx.userId, 'transfer', task.step_name, `转交给 ${target.name}${comment ? '：' + comment : ''}`);
    await notify(tx, ctx.tenantId, targetUserId, { type: 'approval', title: `转交审批：${task.inst_title}`, body: `${ctx.userName} 将「${task.step_name}」转交给你处理${comment ? '：' + comment : ''}`, link: entityLink(task.entity_type, task.entity_id) });
    await audit(tx, ctx, { action: 'workflow.transfer', entityType: task.entity_type, entityId: task.entity_id, summary: `将审批任务转交给 ${target.name}：${task.inst_title}`, detail: { task_id: taskId, to: targetUserId } });
    return getInstance(tx, ctx.tenantId, task.instance_id);
  });
}

export async function addSignTask(db: Db, ctx: AuthContext, taskId: string, targetUserId: string, comment?: string): Promise<any> {
  return db.tx(async (tx) => {
    const task = await loadTaskForUpdate(tx, ctx, taskId);
    const target = await tx.one(`SELECT id, name FROM users WHERE id=$1 AND tenant_id=$2 AND status='active'`, [targetUserId, ctx.tenantId]);
    if (!target) throw badRequest('TARGET_INVALID', '加签目标用户不存在或已停用');
    const dup = await tx.one(`SELECT id FROM workflow_tasks WHERE instance_id=$1 AND step_index=$2 AND assignee_user_id=$3 AND status='pending'`, [task.instance_id, task.step_index, targetUserId]);
    if (dup) throw conflict('该用户已是当前节点的待办审批人，无需重复加签', 'DUPLICATE_ADD_SIGN');
    await tx.query(
      `INSERT INTO workflow_tasks (tenant_id, instance_id, step_index, step_key, step_name, assignee_user_id, is_add_sign) VALUES ($1,$2,$3,$4,$5,$6,true)`,
      [ctx.tenantId, task.instance_id, task.step_index, task.step_key, `${task.step_name}（加签）`, targetUserId],
    );
    await addEvent(tx, ctx.tenantId, task.instance_id, ctx.userId, 'add_sign', task.step_name, `加签 ${target.name}${comment ? '：' + comment : ''}`);
    await notify(tx, ctx.tenantId, targetUserId, { type: 'approval', title: `加签审批：${task.inst_title}`, body: `${ctx.userName} 在「${task.step_name}」加签你共同审批${comment ? '：' + comment : ''}`, link: entityLink(task.entity_type, task.entity_id) });
    await audit(tx, ctx, { action: 'workflow.add_sign', entityType: task.entity_type, entityId: task.entity_id, summary: `在「${task.step_name}」加签 ${target.name}：${task.inst_title}`, detail: { task_id: taskId, target: targetUserId } });
    return getInstance(tx, ctx.tenantId, task.instance_id);
  });
}

export async function withdrawInstance(db: Db, ctx: AuthContext, instanceId: string): Promise<any> {
  return db.tx(async (tx) => {
    const inst = await tx.one(`SELECT * FROM workflow_instances WHERE id=$1 AND tenant_id=$2 FOR UPDATE`, [instanceId, ctx.tenantId]);
    if (!inst) throw notFound('审批流程');
    if (inst.applicant_id !== ctx.userId && !ctx.permissions.has('*')) throw forbidden('只有发起人可以撤回该申请');
    if (inst.status !== 'running') throw conflict('只有审批中的流程可以撤回', 'INSTANCE_NOT_RUNNING');
    await tx.query(`UPDATE workflow_tasks SET status='cancelled' WHERE instance_id=$1 AND status='pending'`, [instanceId]);
    const pending = (await tx.query(`SELECT assignee_user_id FROM workflow_tasks WHERE instance_id=$1 AND status='cancelled'`, [instanceId])).rows;
    await finish(tx, ctx, inst, 'withdrawn');
    for (const p of new Set(pending.map((r) => r.assignee_user_id))) {
      if (p !== ctx.userId) await notify(tx, ctx.tenantId, p as string, { type: 'info', title: `审批已撤回：${inst.title}`, body: `${ctx.userName} 撤回了申请，无需继续处理。`, link: entityLink(inst.entity_type, inst.entity_id) });
    }
    return getInstance(tx, ctx.tenantId, instanceId);
  });
}
