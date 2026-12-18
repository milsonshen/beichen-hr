import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_PERMISSIONS, ROLE_SEEDS, hasPermission } from '../src/lib/permissions.js';
import {
  OFFER_LETTER_PLACEHOLDERS,
  offerBatchSchema,
  offerTemplateSchema,
  buildDefaultOfferLetter,
  buildOfferLetterVars,
  pickSubmittedTemplateFields,
  renderOfferLetter,
} from '../src/modules/offers.js';

const REQ_ID = '11111111-1111-4111-8111-111111111111';
const CAND_1 = '22222222-2222-4222-8222-222222222222';
const CAND_2 = '33333333-3333-4333-8333-333333333333';
const TPL_ID = '44444444-4444-4444-8444-444444444444';

const validTemplate = {
  name: '技术序列 P6 标准 Offer',
  job_title: '高级后端开发工程师',
  grade: 'P6',
  salary_monthly: 30000,
  salary_months: 12,
  bonus_target: 60000,
  employment_type: 'full_time',
  probation_months: 3,
  location: '上海',
  validity_days: 7,
  body_template: '{{姓名}}，欢迎加入{{公司}}，担任{{职位}}（职级 {{职级}}），月薪 {{月薪}}，年薪 {{年薪}}，入职日期 {{入职日期}}，有效期 {{有效期}}。',
};

/* ============================ 模板参数校验 ============================ */

test('Offer 模板参数校验：合法模板通过并补齐默认值', () => {
  const r = offerTemplateSchema.safeParse({ name: 'A', job_title: 'B', salary_monthly: 0 });
  assert.equal(r.success, true);
  if (!r.success) return;
  assert.equal(r.data.salary_months, 12);
  assert.equal(r.data.bonus_target, 0);
  assert.equal(r.data.probation_months, 3);
  assert.equal(r.data.validity_days, 7);
  assert.equal(r.data.employment_type, 'full_time');
});

test('Offer 模板参数校验：月薪边界（≥ 0，负数被拒）', () => {
  assert.equal(offerTemplateSchema.safeParse({ ...validTemplate, salary_monthly: 0 }).success, true);
  assert.equal(offerTemplateSchema.safeParse({ ...validTemplate, salary_monthly: 30000 }).success, true);
  assert.equal(offerTemplateSchema.safeParse({ ...validTemplate, salary_monthly: -1 }).success, false);
  assert.equal(offerTemplateSchema.safeParse({ ...validTemplate, salary_monthly: -0.5 }).success, false);
  assert.equal(offerTemplateSchema.safeParse({ ...validTemplate, salary_monthly: 99_999_999 }).success, false);
});

test('Offer 模板参数校验：有效期 1~90 天（0 与 91 被拒）', () => {
  assert.equal(offerTemplateSchema.safeParse({ ...validTemplate, validity_days: 1 }).success, true);
  assert.equal(offerTemplateSchema.safeParse({ ...validTemplate, validity_days: 90 }).success, true);
  assert.equal(offerTemplateSchema.safeParse({ ...validTemplate, validity_days: 0 }).success, false);
  assert.equal(offerTemplateSchema.safeParse({ ...validTemplate, validity_days: 91 }).success, false);
});

test('Offer 模板参数校验：名称 / 职位必填，年薪月数 12~24，用工类型枚举', () => {
  assert.equal(offerTemplateSchema.safeParse({ ...validTemplate, name: '' }).success, false);
  assert.equal(offerTemplateSchema.safeParse({ ...validTemplate, job_title: '' }).success, false);
  assert.equal(offerTemplateSchema.safeParse({ ...validTemplate, salary_months: 11 }).success, false);
  assert.equal(offerTemplateSchema.safeParse({ ...validTemplate, salary_months: 25 }).success, false);
  assert.equal(offerTemplateSchema.safeParse({ ...validTemplate, employment_type: 'freelance' }).success, false);
  assert.equal(offerTemplateSchema.safeParse({ ...validTemplate, employment_type: 'intern' }).success, true);
  assert.equal(offerTemplateSchema.safeParse({ ...validTemplate, bonus_target: -1 }).success, false);
  assert.equal(offerTemplateSchema.safeParse({ ...validTemplate, probation_months: 7 }).success, false);
});

test('Offer 模板参数校验：PATCH 只覆盖本次显式提交的字段', () => {
  const raw = { name: '新名称' };
  const parsed = offerTemplateSchema.partial().parse(raw);
  // Zod 4 的 partial() 仍会套用默认值 —— 路由必须按提交键过滤，否则未提交的字段会被重置
  const picked = pickSubmittedTemplateFields(raw, parsed as any);
  assert.deepEqual(Object.keys(picked), ['name']);
  assert.equal(picked.name, '新名称');
  // 提交了 salary_months 时才覆盖
  const raw2 = { salary_months: 13 };
  const parsed2 = offerTemplateSchema.partial().parse(raw2);
  const picked2 = pickSubmittedTemplateFields(raw2, parsed2 as any);
  assert.deepEqual(picked2, { salary_months: 13 });
  // grade 显式置空（null）时应当被写入
  const raw3 = { grade: null };
  const parsed3 = offerTemplateSchema.partial().parse(raw3);
  const picked3 = pickSubmittedTemplateFields(raw3, parsed3 as any);
  assert.equal(picked3.grade, null);
});

/* ============================ 占位符与正文渲染 ============================ */

test('Offer 信件占位符：渲染替换全部 8 个占位符', () => {
  const vars = buildOfferLetterVars({
    name: '张三', job_title: '高级后端开发工程师', grade: 'P6', company: '北辰科技',
    salary_monthly: 30000, salary_months: 12, bonus_target: 60000, annual: 420000,
    planned_hire_date: '2027-03-01', expires_at: '2027-03-08',
  });
  const out = renderOfferLetter(validTemplate.body_template, vars);
  assert.equal(out.includes('{{'), false);
  assert.equal(out.includes('张三'), true);
  assert.equal(out.includes('北辰科技'), true);
  assert.equal(out.includes('高级后端开发工程师'), true);
  assert.equal(out.includes('P6'), true);
  assert.equal(out.includes('30,000 元'), true);
  assert.equal(out.includes('420,000 元'), true);
  assert.equal(out.includes('2027-03-01'), true);
  assert.equal(out.includes('2027-03-08'), true);
});

test('Offer 信件占位符：未知占位符原样保留，空模板返回空串', () => {
  const vars = buildOfferLetterVars({
    name: '李四', job_title: '产品经理', grade: null, company: '北辰科技',
    salary_monthly: 20000, salary_months: 12, bonus_target: 0, annual: 240000,
    planned_hire_date: '2027-03-01', expires_at: '2027-03-08',
  });
  assert.equal(renderOfferLetter('{{未知}} / {{姓名}}', vars), '{{未知}} / 李四');
  assert.equal(renderOfferLetter('', vars), '');
  assert.equal(renderOfferLetter('{{ 姓名 }}', vars), '李四');
  // 职级为空时用占位符「—」
  assert.equal(vars.职级, '—');
});

test('Offer 信件占位符：白名单与文档一致（8 个）', () => {
  assert.deepEqual([...OFFER_LETTER_PLACEHOLDERS], ['姓名', '职位', '职级', '月薪', '年薪', '入职日期', '有效期', '公司']);
});

test('Offer 默认文案：包含候选人、职位、薪酬与有效期', () => {
  const out = buildDefaultOfferLetter({
    name: '王五', job_title: '数据分析师', grade: 'P5', company: '北辰科技',
    salary_monthly: 25000, salary_months: 12, bonus_target: 30000, annual: 330000,
    probation_months: 3, planned_hire_date: '2027-03-01', expires_at: '2027-03-08',
  });
  assert.equal(out.includes('王五'), true);
  assert.equal(out.includes('数据分析师'), true);
  assert.equal(out.includes('330,000'), true);
  assert.equal(out.includes('试用期 3 个月'), true);
  assert.equal(out.includes('2027-03-08'), true);
});

/* ============================ 批量发放入参校验 ============================ */

test('批量发放入参：最小合法载荷通过，send 默认 false', () => {
  const r = offerBatchSchema.safeParse({ requisition_id: REQ_ID, candidate_ids: [CAND_1] });
  assert.equal(r.success, true);
  if (!r.success) return;
  assert.equal(r.data.send, false);
  assert.equal(r.data.template_id, undefined);
  assert.equal(r.data.overrides, undefined);
});

test('批量发放入参：需求 / 候选人必须为 UUID，且候选人不能为空', () => {
  assert.equal(offerBatchSchema.safeParse({ requisition_id: 'not-a-uuid', candidate_ids: [CAND_1] }).success, false);
  assert.equal(offerBatchSchema.safeParse({ requisition_id: REQ_ID, candidate_ids: [] }).success, false);
  assert.equal(offerBatchSchema.safeParse({ requisition_id: REQ_ID, candidate_ids: ['x'] }).success, false);
  assert.equal(offerBatchSchema.safeParse({ candidate_ids: [CAND_1] }).success, false);
  assert.equal(offerBatchSchema.safeParse({ requisition_id: REQ_ID, candidate_ids: [CAND_1, CAND_2] }).success, true);
});

test('批量发放入参：单次候选人数上限 200', () => {
  const many = Array.from({ length: 201 }, (_, i) => `22222222-2222-4222-8222-${String(i).padStart(12, '0')}`);
  assert.equal(offerBatchSchema.safeParse({ requisition_id: REQ_ID, candidate_ids: many }).success, false);
  assert.equal(offerBatchSchema.safeParse({ requisition_id: REQ_ID, candidate_ids: many.slice(0, 200) }).success, true);
});

test('批量发放入参：模板 id 必须为 UUID，覆盖字段逐项校验', () => {
  assert.equal(offerBatchSchema.safeParse({ requisition_id: REQ_ID, candidate_ids: [CAND_1], template_id: 'bad' }).success, false);
  assert.equal(offerBatchSchema.safeParse({ requisition_id: REQ_ID, candidate_ids: [CAND_1], template_id: TPL_ID }).success, true);
  const ok = offerBatchSchema.safeParse({
    requisition_id: REQ_ID, candidate_ids: [CAND_1], template_id: TPL_ID, send: true,
    overrides: {
      job_title: '高级后端开发工程师', grade: 'P7', salary_monthly: 35000, salary_months: 13,
      bonus_target: 80000, location: '北京', planned_hire_date: '2027-04-01',
    },
  });
  assert.equal(ok.success, true);
  if (!ok.success) return;
  assert.equal(ok.data.send, true);
  assert.equal(ok.data.overrides!.salary_monthly, 35000);
  assert.equal(ok.data.overrides!.planned_hire_date, '2027-04-01');
  // 覆盖字段越界被拒
  assert.equal(offerBatchSchema.safeParse({ requisition_id: REQ_ID, candidate_ids: [CAND_1], overrides: { salary_monthly: -1 } }).success, false);
  assert.equal(offerBatchSchema.safeParse({ requisition_id: REQ_ID, candidate_ids: [CAND_1], overrides: { salary_months: 6 } }).success, false);
  assert.equal(offerBatchSchema.safeParse({ requisition_id: REQ_ID, candidate_ids: [CAND_1], overrides: { planned_hire_date: '2027/04/01' } }).success, false);
});

/* ============================ 权限 ============================ */

test('权限：模板与批量发放使用 offer:write', () => {
  assert.equal(ALL_PERMISSIONS.includes('offer:write'), true);
  const perms = (code: string) => new Set(ROLE_SEEDS.find((r) => r.code === code)!.permissions);
  assert.equal(hasPermission(perms('hr_admin'), 'offer:write'), true);
  assert.equal(hasPermission(perms('recruiter'), 'offer:write'), true);
  assert.equal(hasPermission(perms('manager'), 'offer:write'), false);
  assert.equal(hasPermission(perms('employee'), 'offer:write'), false);
});
