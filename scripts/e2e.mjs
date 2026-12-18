/**
 * 北辰 HR · 招聘 → 入职 主链路端到端验证
 * 用法：先启动服务（默认 http://127.0.0.1:3000），再执行 `node scripts/e2e.mjs`
 * 说明：会在演示库中新增一条完整的招聘需求、候选人、Offer、入职档案与员工，适合在演示/测试库运行。
 */
const BASE = process.env.BASE || 'http://127.0.0.1:3000';
let passed = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) { passed++; console.log('  ✓ ' + msg); }
  else { failures.push(msg); console.log('  ✗ ' + msg + (extra !== undefined ? ' :: ' + JSON.stringify(extra).slice(0, 400) : '')); }
}
async function req(method, path, token, body) {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = text.slice(0, 500); }
  return { status: r.status, body: json };
}
async function login(email) {
  const r = await req('POST', '/api/auth/login', null, { email, password: 'demo1234' });
  if (r.status !== 200) throw new Error(`登录失败 ${email}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}
function expect(res, status, label) {
  const okStatus = Array.isArray(status) ? status.includes(res.status) : res.status === status;
  if (!okStatus) console.log(`  ! ${label} -> HTTP ${res.status} ${JSON.stringify(res.body).slice(0, 500)}`);
  return okStatus;
}
async function approveBy(token, who, instanceId, comment) {
  const todo = await req('GET', '/api/approvals/todo', token);
  const task = (todo.body.items || []).find((t) => t.instance_id === instanceId);
  if (!task) { console.log(`  ! ${who} 待办中未找到实例 ${instanceId}`, JSON.stringify(todo.body).slice(0, 300)); return { ok: false }; }
  const r = await req('POST', `/api/approvals/tasks/${task.task_id}/approve`, token, { comment });
  return { ok: r.status === 200, res: r, task };
}

const stamp = Date.now().toString().slice(-7);
console.log(`\n=== 北辰 HR E2E  ${BASE}  stamp=${stamp} ===`);
const admin = await login('admin@beichen.demo');
const hr = await login('hr@beichen.demo');
const mgr = await login('manager@beichen.demo');
const rec = await login('recruiter@beichen.demo');
ok(admin.user && admin.token, '管理员 / HR / 用人经理 / 招聘专员 登录成功');

console.log('\n[1] 招聘需求：创建 → 提交 → 多级审批 → 发布');
const emps = await req('GET', '/api/employees?pageSize=100', admin.token);
const wang = emps.body.items.find((e) => e.name === '王磊');
ok(!!wang?.user_id && !!wang?.current_org_unit_id, '找到用人经理王磊（已绑定登录账号）');
const positions = await req('GET', '/api/positions?status=active', admin.token);
const pos = positions.body.items.find((p) => p.name.includes('后端')) || positions.body.items[0];
const reqTitle = `E2E 高级后端工程师 ${stamp}`;
let r = await req('POST', '/api/requisitions', admin.token, {
  title: reqTitle, org_unit_id: wang.current_org_unit_id, position_id: pos.id, grade: 'P5', headcount: 1,
  employment_type: 'full_time', location: '上海', salary_min: 20000, salary_max: 30000, priority: 'normal',
  reason: 'new_headcount', job_description: '负责北辰 HR 核心服务研发。', requirements: '5 年以上后端经验，熟悉 Node.js 与 PostgreSQL。',
  hiring_manager_id: wang.id, expected_onboard_date: '2027-02-01',
});
ok(expect(r, [200, 201], '创建需求'), `创建招聘需求（HTTP ${r.status}，状态 ${r.body?.status}）`, r.body);
const reqId = r.body?.id;
if (!reqId) { console.log('无法继续：需求未创建'); process.exit(1); }
ok(r.body.status === 'draft', '新需求初始状态为草稿');
r = await req('POST', `/api/requisitions/${reqId}/submit`, admin.token, {});
ok(expect(r, 200, '提交需求'), '提交需求进入审批', r.body);
let wf = r.body?.workflow;
ok(r.body?.status === 'pending_approval' && wf?.id, '需求状态 pending_approval 且生成审批实例', r.body);
let ap = await approveBy(mgr.token, '用人经理', wf?.id, '同意招聘，尽快到岗');
ok(ap.ok, '用人经理审批通过', ap.res?.body);
ap = await approveBy(hr.token, 'HR 负责人', wf?.id, '编制与预算确认无误');
ok(ap.ok, 'HR 负责人审批通过', ap.res?.body);
r = await req('GET', `/api/requisitions/${reqId}`, admin.token);
ok(r.body?.requisition?.status === 'open', '两级审批通过后需求自动变为招聘中', r.body?.requisition?.status);

console.log('\n[2] 候选人：建档 → 投递 → 筛选 → 面试 → 评估');
r = await req('POST', '/api/candidates', rec.token, {
  name: `测试候选人${stamp}`, gender: 'female', email: `e2e.${stamp}@example.com`, phone: '13900001234',
  current_company: '星辰科技有限公司', current_title: '高级后端工程师', years_experience: 5, education: '本科',
  school: '华东理工大学', major: '计算机科学与技术', source: 'official', expected_salary: 28000, current_salary: 24000,
  location: '上海', resume_summary: '5 年后端研发经验，主导过高并发招聘系统与工作流引擎建设。', skills: ['Node.js', 'PostgreSQL', 'TypeScript'],
});
ok(expect(r, [200, 201], '创建候选人'), '创建候选人档案', r.body);
const candId = r.body?.id;
r = await req('POST', '/api/applications', rec.token, { candidate_id: candId, requisition_id: reqId, source: 'official' });
ok(expect(r, [200, 201], '创建应聘申请'), '候选人投递到招聘需求', r.body);
const appId = r.body?.id || r.body?.application?.id;
ok(!!appId, '获得应聘申请 ID', r.body);
r = await req('PATCH', `/api/applications/${appId}/stage`, rec.token, { stage: 'screening', note: '背景与岗位匹配' });
ok(expect(r, 200, '推进筛选'), '推进到筛选中', r.body);
r = await req('PATCH', `/api/applications/${appId}/stage`, rec.token, { stage: 'interview', note: '安排技术面试' });
ok(expect(r, 200, '推进面试'), '推进到面试中', r.body);
r = await req('POST', `/api/applications/${appId}/interviews`, rec.token, {
  round: 1, title: '技术一面', mode: 'video', scheduled_at: new Date(Date.now() + 3600_000).toISOString(), duration_min: 60,
  location: '腾讯会议', interviewer_ids: [wang.user_id], notes: '重点考察系统设计与工程能力',
});
ok(expect(r, [200, 201], '安排面试'), '安排技术一面并指定面试官', r.body);
const interviewId = r.body?.id;
r = await req('POST', `/api/interviews/${interviewId}/evaluations`, mgr.token, {
  overall_score: 4, recommendation: 'yes', strengths: '系统设计扎实，工程经验丰富，沟通清晰。', concerns: '对 HR SaaS 业务需要短期熟悉。', notes: '建议进入 Offer 阶段',
});
ok(expect(r, [200, 201], '提交面评'), '面试官提交面评', r.body);
r = await req('GET', `/api/applications/${appId}`, admin.token);
const iv = (r.body?.interviews || []).find((x) => x.id === interviewId);
ok(iv?.status === 'completed' && (r.body?.evaluations || []).some((e) => e.interview_id === interviewId), '面评提交后面试状态 completed 且评估已入库', { ivStatus: iv?.status });
r = await req('PATCH', `/api/applications/${appId}/stage`, rec.token, { stage: 'offer', note: '面试通过，启动 Offer 审批' });
ok(expect(r, 200, '推进 Offer'), '推进到 Offer 阶段', r.body);

console.log('\n[3] Offer：创建 → 审批（含 ≥60 万自动加签总经理）→ 发出 → 候选人接受');
r = await req('POST', '/api/offers', admin.token, {
  application_id: appId, job_title: pos.name, grade: 'P5', salary_monthly: 26000, salary_months: 14, bonus_target: 60000,
  employment_type: 'full_time', probation_months: 3, planned_hire_date: '2027-02-01', location: '上海',
  offer_letter: '北辰科技诚挚邀请您加入，期待与您共创卓越。', expires_at: new Date(Date.now() + 7 * 86400_000).toISOString(),
});
ok(expect(r, [200, 201], '创建 Offer'), '创建 Offer 草稿', r.body);
const offerId = r.body?.id;
ok(r.body?.status === 'draft' && Number(r.body?.annual_salary) === 424000, 'Offer 初始草稿，年薪自动计算 = 26000 × 14 + 目标奖金 60000 = 424000', { status: r.body?.status, annual: r.body?.annual_salary });
r = await req('POST', `/api/offers/${offerId}/submit`, admin.token, {});
ok(expect(r, 200, '提交 Offer 审批'), '提交 Offer 进入审批', r.body);
wf = r.body?.workflow;
ap = await approveBy(mgr.token, '用人经理', wf?.id, '同意录用，薪资在团队预算内');
ok(ap.ok, '用人经理审批 Offer 通过', ap.res?.body);
ap = await approveBy(hr.token, 'HR 负责人', wf?.id, '薪资方案符合职级带宽');
ok(ap.ok, 'HR 负责人审批 Offer 通过', ap.res?.body);
r = await req('GET', `/api/offers/${offerId}`, admin.token);
ok(r.body?.offer?.status === 'approved', '审批通过后 Offer 状态 approved（年薪 42.4 万未触发总经理节点）', r.body?.offer?.status);
r = await req('POST', `/api/offers/${offerId}/send`, admin.token, {});
ok(expect(r, 200, '发出 Offer'), '向候选人发出 Offer', r.body);
r = await req('POST', `/api/offers/${offerId}/respond`, admin.token, { decision: 'accepted', note: '非常期待加入北辰科技！' });
ok(expect(r, 200, '候选人接受'), '候选人接受 Offer 并自动发起入职', r.body);
const caseId = r.body?.onboarding_case_id;
ok(r.body?.status === 'accepted' && !!caseId, 'Offer 状态 accepted，生成入职流程', r.body);

console.log('\n[4] 入职：任务清单 → 逐项完成 → 一键入职生成员工档案');
r = await req('GET', `/api/onboarding/cases/${caseId}`, admin.token);
ok(expect(r, 200, '入职详情'), `入职流程详情加载，任务 ${r.body?.tasks?.length} 项，当前进度 ${r.body?.progress?.percent}%`, r.body);
const tasks = r.body?.tasks || [];
ok(tasks.length > 0 && tasks.every((t) => t.status === 'todo'), '自动生成默认入职任务清单（全部待办）', tasks.map((t) => [t.title, t.status]));
for (const t of tasks) {
  const u = await req('PATCH', `/api/onboarding/tasks/${t.id}`, admin.token, { status: 'done' });
  if (u.status !== 200) console.log('  ! 完成任务失败', t.title, u.status, JSON.stringify(u.body).slice(0, 200));
}
r = await req('GET', `/api/onboarding/cases/${caseId}`, admin.token);
ok(r.body?.progress?.percent === 100, '全部任务完成后进度达到 100%', r.body?.progress);
r = await req('POST', `/api/onboarding/cases/${caseId}/complete`, admin.token, {});
ok(expect(r, 200, '完成入职'), '完成入职并生成员工档案', r.body);
const empId = r.body?.employee_id;
ok(!!empId && r.body?.status === 'completed' && !!r.body?.employee_no, `生成员工档案 ${r.body?.employee_no}`, r.body);
r = await req('GET', `/api/employees/${empId}`, admin.token);
ok(r.body?.employee?.name === `测试候选人${stamp}` && r.body?.employee?.status === 'probation', '员工档案姓名正确且处于试用期', { name: r.body?.employee?.name, status: r.body?.employee?.status });
const assigns = r.body?.assignments || [];
ok(assigns.some((a) => a.org_unit_id === wang.current_org_unit_id), '员工已自动建立任职记录（部门与 Offer 一致）', assigns.length);
r = await req('GET', `/api/requisitions/${reqId}`, admin.token);
ok(r.body?.requisition?.filled_count === 1, '招聘需求到岗人数自动 +1', r.body?.requisition?.filled_count);
r = await req('GET', '/api/offers?status=accepted&pageSize=50', admin.token);
ok((r.body?.items || []).some((o) => o.id === offerId), 'Offer 列表已接受筛选可查到该 Offer');

console.log('\n[5] 通知与审计留痕');
r = await req('GET', '/api/notifications', mgr.token);
ok(expect(r, 200, '通知列表') && (r.body?.items || []).length > 0, '审批人收到站内通知', (r.body?.items || []).length);
r = await req('GET', '/api/audit-logs?q=Offer&pageSize=20', admin.token);
ok(expect(r, 200, '审计日志') && (r.body?.items || []).length > 0, '关键动作写入操作审计', (r.body?.items || []).length);

console.log(`\n=== 结果：${passed} 项通过，${failures.length} 项失败 ===`);
if (failures.length) { failures.forEach((f) => console.log('  FAILED: ' + f)); process.exit(1); }
console.log(JSON.stringify({ requisition_id: reqId, candidate_id: candId, application_id: appId, offer_id: offerId, onboarding_case_id: caseId, employee_id: empId }));
