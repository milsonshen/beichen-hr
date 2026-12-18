import type { Tone } from './ui';

export const EMP_STATUS: Record<string, { label: string; tone: Tone }> = {
  probation: { label: '试用期', tone: 'amber' },
  active: { label: '正式', tone: 'green' },
  leave: { label: '休假', tone: 'blue' },
  terminated: { label: '已离职', tone: 'gray' },
};
export const EMPLOYMENT_TYPE: Record<string, string> = {
  full_time: '全职', part_time: '兼职', intern: '实习', dispatch: '劳务派遣',
};
export const CHANGE_TYPE: Record<string, string> = {
  hire: '入职', transfer: '调岗', promotion: '晋升', demotion: '降职', regularization: '转正', termination: '离职', adjustment: '任职调整',
};
export const UNIT_TYPE: Record<string, string> = { company: '公司', division: '事业群', department: '部门', team: '团队' };
export const REQ_STATUS: Record<string, { label: string; tone: Tone }> = {
  draft: { label: '草稿', tone: 'gray' },
  pending_approval: { label: '审批中', tone: 'amber' },
  open: { label: '招聘中', tone: 'green' },
  paused: { label: '已暂停', tone: 'blue' },
  closed: { label: '已完成', tone: 'dark' },
  rejected: { label: '已驳回', tone: 'red' },
};
export const PRIORITY: Record<string, { label: string; tone: Tone }> = {
  urgent: { label: '紧急', tone: 'red' },
  high: { label: '高', tone: 'amber' },
  normal: { label: '普通', tone: 'gray' },
  low: { label: '低', tone: 'gray' },
};
export const REQ_REASON: Record<string, string> = {
  new_headcount: '新增编制', backfill: '离职替补', expansion: '业务扩张', internship: '实习生计划', other: '其他',
};
export const STAGES: Array<{ key: string; label: string; color: string; tone: Tone }> = [
  { key: 'applied', label: '已投递', color: '#64748b', tone: 'gray' },
  { key: 'screening', label: '筛选中', color: '#2563eb', tone: 'blue' },
  { key: 'interview', label: '面试中', color: '#7c3aed', tone: 'purple' },
  { key: 'offer', label: 'Offer 中', color: '#d97706', tone: 'amber' },
  { key: 'hired', label: '已录用', color: '#059669', tone: 'green' },
];
export const STAGE_MAP: Record<string, { label: string; tone: Tone; color: string }> = {
  applied: { label: '已投递', tone: 'gray', color: '#64748b' },
  screening: { label: '筛选中', tone: 'blue', color: '#2563eb' },
  interview: { label: '面试中', tone: 'purple', color: '#7c3aed' },
  offer: { label: 'Offer 中', tone: 'amber', color: '#d97706' },
  hired: { label: '已录用', tone: 'green', color: '#059669' },
  rejected: { label: '已淘汰', tone: 'red', color: '#dc2626' },
  withdrawn: { label: '已放弃', tone: 'gray', color: '#94a3b8' },
};
export const SOURCE: Record<string, string> = {
  official: '官网投递', boss: 'BOSS 直聘', liepin: '猎聘', referral: '内部推荐', headhunter: '猎头推荐', campus: '校园招聘', other: '其他',
};
export const GENDER_LABEL: Record<string, string> = {
  male: '男', female: '女', other: '其他', 男: '男', 女: '女', 其他: '其他',
};
export const INTERVIEW_MODE: Record<string, string> = { onsite: '现场面试', video: '视频面试', phone: '电话面试' };
export const INTERVIEW_STATUS: Record<string, { label: string; tone: Tone }> = {
  scheduled: { label: '待面试', tone: 'amber' }, completed: { label: '已完成', tone: 'green' }, cancelled: { label: '已取消', tone: 'gray' }, no_show: { label: '未到场', tone: 'red' },
};
export const RECOMMENDATION: Record<string, { label: string; tone: Tone }> = {
  strong_yes: { label: '强烈推荐', tone: 'green' }, yes: { label: '推荐', tone: 'teal' }, neutral: { label: '中立', tone: 'gray' }, no: { label: '不推荐', tone: 'amber' }, strong_no: { label: '强烈不推荐', tone: 'red' },
};
export const OFFER_STATUS: Record<string, { label: string; tone: Tone }> = {
  draft: { label: '草稿', tone: 'gray' },
  pending_approval: { label: '审批中', tone: 'amber' },
  approved: { label: '待发出', tone: 'blue' },
  rejected: { label: '已驳回', tone: 'red' },
  sent: { label: '已发出', tone: 'indigo' },
  accepted: { label: '已接受', tone: 'green' },
  declined: { label: '已拒绝', tone: 'red' },
  withdrawn: { label: '已撤回', tone: 'gray' },
  expired: { label: '已过期', tone: 'gray' },
};
export const ONB_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: '待启动', tone: 'gray' }, in_progress: { label: '入职中', tone: 'amber' }, completed: { label: '已入职', tone: 'green' }, cancelled: { label: '已取消', tone: 'gray' },
};
export const TASK_CATEGORY: Record<string, string> = { candidate: '资料', background: '背调', contract: '合同', it: 'IT 准备', training: '培训', admin: '人事手续', manager: '试用期', other: '其他' };
export const ASSIGNEE_ROLE: Record<string, string> = { hr: 'HR', candidate: '候选人', it: 'IT', manager: '用人经理', admin: '行政' };
export const TASK_STATUS: Record<string, { label: string; tone: Tone }> = { todo: { label: '待办', tone: 'amber' }, done: { label: '已完成', tone: 'green' } };
export const WF_STATUS: Record<string, { label: string; tone: Tone }> = {
  running: { label: '审批中', tone: 'amber' }, approved: { label: '已通过', tone: 'green' }, rejected: { label: '已驳回', tone: 'red' }, withdrawn: { label: '已撤回', tone: 'gray' }, cancelled: { label: '已取消', tone: 'gray' },
};
export const TASK_STATUS_WF: Record<string, { label: string; tone: Tone }> = {
  pending: { label: '待处理', tone: 'amber' }, approved: { label: '已通过', tone: 'green' }, rejected: { label: '已驳回', tone: 'red' }, waiting: { label: '未开始', tone: 'gray' }, skipped: { label: '已跳过', tone: 'gray' }, transferred: { label: '已转交', tone: 'gray' }, withdrawn: { label: '已撤回', tone: 'gray' },
};
export const ROLE_CODE_LABEL: Record<string, string> = { super_admin: '超级管理员', hr_admin: 'HR 负责人', recruiter: '招聘专员', manager: '部门负责人', employee: '员工' };

export const PERMISSION_GROUPS: Array<{ title: string; items: Array<{ code: string; label: string }> }> = [
  { title: '基础与组织', items: [
    { code: 'dashboard:read', label: '查看工作台' }, { code: 'org:read', label: '查看组织架构' }, { code: 'org:write', label: '管理组织架构' },
    { code: 'position:read', label: '查看职位' }, { code: 'position:write', label: '管理职位' },
  ] },
  { title: '员工', items: [
    { code: 'employee:read', label: '查看员工' }, { code: 'employee:write', label: '管理员工' }, { code: 'employee:sensitive', label: '查看敏感信息' },
  ] },
  { title: '招聘与入职', items: [
    { code: 'recruiting:read', label: '查看招聘' }, { code: 'recruiting:write', label: '管理招聘' }, { code: 'offer:write', label: '管理 Offer' },
    { code: 'onboarding:read', label: '查看入职' }, { code: 'onboarding:write', label: '管理入职' }, { code: 'ai:use', label: '使用 AI 助手' },
  ] },
  { title: '流程与系统', items: [
    { code: 'workflow:read', label: '查看审批' }, { code: 'workflow:write', label: '管理审批流' }, { code: 'custom_field:read', label: '查看自定义字段' },
    { code: 'custom_field:write', label: '管理自定义字段' }, { code: 'user:read', label: '查看账号' }, { code: 'user:write', label: '管理账号' },
    { code: 'role:read', label: '查看角色' }, { code: 'role:write', label: '管理角色' }, { code: 'audit:read', label: '查看审计日志' },
  ] },
  { title: '员工服务', items: [
    { code: 'attendance:read', label: '查看考勤' }, { code: 'attendance:manage', label: '管理考勤' }, { code: 'attendance:approve', label: '审批请假' },
    { code: 'payroll:view', label: '查看薪酬' }, { code: 'payroll:manage', label: '管理薪酬' },
    { code: 'performance:read', label: '查看绩效' }, { code: 'performance:manage', label: '管理绩效' },
    { code: 'training:read', label: '查看培训' }, { code: 'training:manage', label: '管理培训' },
  ] },
];

export const DEMO_ACCOUNTS = [
  { email: 'admin@beichen.demo', name: '赵北辰', role: '超级管理员' },
  { email: 'hr@beichen.demo', name: '林婉清', role: 'HR 负责人' },
  { email: 'recruiter@beichen.demo', name: '苏明', role: '招聘专员' },
  { email: 'manager@beichen.demo', name: '王磊', role: '部门负责人' },
  { email: 'employee@beichen.demo', name: '陈晨', role: '普通员工' },
];

export function isPermError(e: any): boolean {
  return e?.status === 403;
}
