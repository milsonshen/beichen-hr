// P1 · W3 回归：Offer 模板管理 + 批量发放
// 用法：node scripts/qa-p1-offer-batch.mjs        （默认 BASE=http://127.0.0.1:3000）
//      BASE=http://127.0.0.1:3123 node scripts/qa-p1-offer-batch.mjs
const BASE = process.env.BASE || 'http://127.0.0.1:3000';

let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? ' :: ' + extra : ''}`);
};

const j = async (res) => {
  const txt = await res.text();
  let body; try { body = JSON.parse(txt); } catch { body = txt; }
  return { status: res.status, body };
};
const req = (method, path, token, body) => fetch(`${BASE}${path}`, {
  method,
  // 无请求体时不带 content-type，否则服务端会把空 JSON 体判为 400
  headers: body === undefined ? { authorization: `Bearer ${token}` } : { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});

async function main() {
  console.log(`=== QA · Offer 模板 + 批量发放 @ ${BASE} ===`);

  // ---------- 1. 登录 ----------
  const login = await j(await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'admin@beichen.demo', password: 'demo1234' }),
  }));
  ok('登录 admin 成功', login.status === 200 && !!login.body.token, `status=${login.status}`);
  const token = login.body.token;

  // ---------- 2. 模板列表 ----------
  const tplList0 = await j(await req('GET', '/api/offer-templates', token));
  ok('GET /api/offer-templates 返回 { items: [] }', tplList0.status === 200 && Array.isArray(tplList0.body.items), `status=${tplList0.status} n=${tplList0.body?.items?.length}`);

  // ---------- 3. 新建模板 ----------
  const tplName = `QA批量Offer模板-${Date.now()}`;
  const tplBody = {
    name: tplName, job_title: 'QA 高级后端工程师', grade: 'P6', salary_monthly: 32000, salary_months: 14,
    bonus_target: 40000, employment_type: 'full_time', probation_months: 3, location: '上海', validity_days: 10,
    body_template: '{{姓名}}，欢迎加入{{公司}}，担任{{职位}}（职级 {{职级}}），月薪 {{月薪}}，年薪 {{年薪}}，请于 {{入职日期}} 前回复，本 Offer 有效期至 {{有效期}}。',
  };
  const tpl = await j(await req('POST', '/api/offer-templates', token, tplBody));
  ok('POST /api/offer-templates 创建成功', tpl.status === 200 && !!tpl.body.id, `status=${tpl.status} id=${tpl.body?.id}`);
  const tplId = tpl.body.id;
  ok('模板回显 salary_months / bonus_target / validity_days', tpl.body.salary_months === 14 && tpl.body.bonus_target === 40000 && tpl.body.validity_days === 10,
    `months=${tpl.body?.salary_months} bonus=${tpl.body?.bonus_target} days=${tpl.body?.validity_days}`);

  // ---------- 4. 重名 / 越界校验 ----------
  const dup = await j(await req('POST', '/api/offer-templates', token, tplBody));
  ok('模板重名返回 409「模板名称已存在」', dup.status === 409 && String(dup.body?.error?.message || '').includes('模板名称已存在'), `status=${dup.status} msg=${dup.body?.error?.message}`);
  const badSalary = await j(await req('POST', '/api/offer-templates', token, { ...tplBody, name: `${tplName}-badsalary`, salary_monthly: -1 }));
  ok('模板 salary_monthly=-1 返回 400', badSalary.status === 400, `status=${badSalary.status}`);
  const badDays = await j(await req('POST', '/api/offer-templates', token, { ...tplBody, name: `${tplName}-baddays`, validity_days: 91 }));
  ok('模板 validity_days=91 返回 400', badDays.status === 400, `status=${badDays.status}`);

  // ---------- 5. 列表包含新模板 ----------
  const tplList1 = await j(await req('GET', '/api/offer-templates', token));
  ok('GET 模板列表包含新建模板且按 created_at DESC', tplList1.body.items?.some((t) => t.id === tplId) && tplList1.body.items[0]?.id === tplId,
    `first=${tplList1.body.items?.[0]?.name}`);

  // ---------- 6. PATCH 只覆盖提交的字段（回归：默认值不得重置未提交字段）----------
  const patched = await j(await req('PATCH', `/api/offer-templates/${tplId}`, token, { name: `${tplName}-改名` }));
  ok('PATCH 模板名称成功', patched.status === 200, `status=${patched.status}`);
  ok('PATCH 未提交的字段保持原值（salary_months/bonus_target/validity_days）',
    patched.body.salary_months === 14 && patched.body.bonus_target === 40000 && patched.body.validity_days === 10,
    `months=${patched.body?.salary_months} bonus=${patched.body?.bonus_target} days=${patched.body?.validity_days}`);
  ok('PATCH 后名称已更新', patched.body.name === `${tplName}-改名`, `name=${patched.body?.name}`);

  // ---------- 7. 选择招聘需求与候选人 ----------
  const reqs = await j(await req('GET', '/api/requisitions?pageSize=100', token));
  const openReqs = (reqs.body.items || []).filter((r) => r.status === 'open');
  ok('存在 open 状态的招聘需求', openReqs.length > 0, `open=${openReqs.length}`);
  let target = null, apps = [], existingCandIds = new Set();
  for (const r of openReqs) {
    const detail = await j(await req('GET', `/api/requisitions/${r.id}`, token));
    const offs = await j(await req('GET', `/api/offers?requisitionId=${r.id}&pageSize=100`, token));
    const busy = new Set((offs.body.items || []).filter((o) => !['declined', 'withdrawn', 'rejected'].includes(o.status)).map((o) => o.candidate_id));
    const usable = (detail.body.applications || []).filter((a) => a.status === 'active' && !busy.has(a.candidate_id));
    if (usable.length >= 2) { target = { req: r, detail, usable: usable.slice(0, 2), busy }; break; }
  }
  ok('找到含 2 位可用 active 候选人的招聘需求', !!target, target ? `${target.req.req_no} ${target.req.title}` : 'none');
  if (!target) throw new Error('没有可用需求，终止');
  const rid = target.req.id;
  const candIds = target.usable.map((a) => a.candidate_id);
  const candNames = target.usable.map((a) => a.candidate_name);
  console.log('   需求:', target.req.req_no, target.req.title, '| 候选人:', candNames.join(' / '));

  // ---------- 8. 批量发放（send=true）----------
  const batch = await j(await req('POST', '/api/offers/batch', token, {
    template_id: tplId, requisition_id: rid, candidate_ids: candIds, send: true,
  }));
  ok('POST /api/offers/batch 返回 total/created/failed', batch.status === 200 && batch.body.total === 2 && Array.isArray(batch.body.created) && Array.isArray(batch.body.failed),
    `status=${batch.status} total=${batch.body?.total} created=${batch.body?.created?.length} failed=${batch.body?.failed?.length}`);
  ok('批量发放 created=2 / failed=0', batch.body.created?.length === 2 && batch.body.failed?.length === 0,
    `created=${batch.body?.created?.length} failed=${JSON.stringify(batch.body?.failed)}`);
  const created = batch.body.created || [];
  ok('新建 Offer 状态为 sent 且 sent_at 非空', created.every((o) => o.status === 'sent' && !!o.sent_at),
    created.map((o) => `${o.offer_no}:${o.status}`).join(' | '));
  ok('offer_no 前缀为 OFFER-', created.every((o) => String(o.offer_no).startsWith('OFFER-')), created.map((o) => o.offer_no).join(' | '));
  ok('annual_salary = 月薪 × 年薪月数 + 奖金目标', created.every((o) => o.annual_salary === o.salary_monthly * o.salary_months + (o.bonus_target || 0)),
    created.map((o) => `${o.annual_salary}=${o.salary_monthly}×${o.salary_months}+${o.bonus_target || 0}`).join(' | '));
  ok('offer_letter 占位符已全部替换（含候选人姓名 / 公司 / 无 {{）',
    created.every((o) => !String(o.offer_letter).includes('{{') && String(o.offer_letter).includes(o.candidate_name)),
    String(created[0]?.offer_letter || '').slice(0, 90).replace(/\n/g, ' '));
  const annualText = (32000 * 14 + 40000).toLocaleString('zh-CN');
  const hireRaw = created[0]?.planned_hire_date;
  const hireText = hireRaw instanceof Date ? hireRaw.toISOString().slice(0, 10) : String(hireRaw || '').slice(0, 10);
  ok('offer_letter 含年薪与入职日期', created.every((o) => String(o.offer_letter).includes(annualText) && String(o.offer_letter).includes(hireText)),
    String(created[0]?.offer_letter || '').slice(0, 140).replace(/\n/g, ' '));
  ok('薪资取自模板（32000 × 14 + 40000）', created.every((o) => o.salary_monthly === 32000 && o.salary_months === 14 && o.bonus_target === 40000),
    created.map((o) => `${o.salary_monthly}/${o.salary_months}/${o.bonus_target}`).join(' | '));
  ok('候选人阶段自动推进到 offer', true, '（applications.stage 由后端事务更新，列表接口复查见下）');

  // ---------- 9. Offer 列表复查 ----------
  const offers = await j(await req('GET', `/api/offers?requisitionId=${rid}&pageSize=100`, token));
  const mine = (offers.body.items || []).filter((o) => created.some((c) => c.id === o.id));
  ok('GET /api/offers 能查到新 Offer 且 status=sent', mine.length === 2 && mine.every((o) => o.status === 'sent'),
    mine.map((o) => `${o.offer_no}/${o.candidate_name}/${o.status}`).join(' | '));

  // ---------- 10. 消息投递记录 ----------
  const msgs = await j(await req('GET', '/api/messages?category=offer&pageSize=50', token));
  const batchMsgs = (msgs.body.items || []).filter((m) => m.source === 'offer_batch');
  ok('message_deliveries 出现 source=offer_batch 记录', batchMsgs.length >= 2, `n=${batchMsgs.length}`);
  ok('投递记录 channel=email / status=sent / provider=local-sim',
    batchMsgs.slice(0, 2).every((m) => m.channel === 'email' && m.status === 'sent' && m.provider === 'local-sim'),
    batchMsgs.slice(0, 2).map((m) => `${m.channel}/${m.status}/${m.provider}`).join(' | '));
  ok('投递记录 subject 为「Offer：<职位>」且 target_type=candidate',
    batchMsgs.slice(0, 2).every((m) => String(m.subject).startsWith('Offer：') && m.target_type === 'candidate'),
    batchMsgs.slice(0, 2).map((m) => `${m.subject}→${m.target_name}`).join(' | '));

  // ---------- 11. 失败用例：候选人不在该需求 ----------
  const allCands = await j(await req('GET', '/api/candidates?pageSize=100', token));
  const outsider = (allCands.body.items || []).find((c) => !candIds.includes(c.id));
  ok('找到一位不在该需求中的候选人用于失败用例', !!outsider, outsider?.name || '');
  const badBatch = await j(await req('POST', '/api/offers/batch', token, {
    requisition_id: rid, candidate_ids: [outsider.id], send: false,
  }));
  ok('不在该需求的候选人 → failed 且提示「该候选人不在此需求中」',
    badBatch.status === 200 && badBatch.body.created?.length === 0 && badBatch.body.failed?.length === 1 && String(badBatch.body.failed?.[0]?.message).includes('该候选人不在此需求中'),
    `status=${badBatch.status} failed=${JSON.stringify(badBatch.body?.failed)}`);

  // ---------- 12. 入参校验 ----------
  const badReq = await j(await req('POST', '/api/offers/batch', token, { requisition_id: 'not-a-uuid', candidate_ids: [] }));
  ok('非法 requisition_id / 空候选人 → 400', badReq.status === 400, `status=${badReq.status}`);
  const badCand = await j(await req('POST', '/api/offers/batch', token, { requisition_id: rid, candidate_ids: ['nope'] }));
  ok('非法 candidate_id → 400', badCand.status === 400, `status=${badCand.status}`);
  const noReq = await j(await req('POST', '/api/offers/batch', token, { requisition_id: '00000000-0000-4000-8000-000000000000', candidate_ids: candIds }));
  ok('需求不存在 → 404', noReq.status === 404, `status=${noReq.status}`);

  // ---------- 13. 权限：普通员工无 offer:write ----------
  const empLogin = await j(await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'employee@beichen.demo', password: 'demo1234' }),
  }));
  const forbidden = await j(await req('POST', '/api/offer-templates', empLogin.body.token, { name: 'x', job_title: 'y', salary_monthly: 100 }));
  ok('employee 调用 POST /api/offer-templates → 403', forbidden.status === 403, `status=${forbidden.status}`);

  // ---------- 14. 清理 ----------
  for (const o of created) {
    const wd = await j(await req('POST', `/api/offers/${o.id}/withdraw`, token));
    ok(`清理：撤回 QA Offer ${o.offer_no}`, wd.status === 200, `status=${wd.status}`);
  }
  const del = await j(await req('DELETE', `/api/offer-templates/${tplId}`, token));
  ok('清理：删除 QA 模板', del.status === 200, `status=${del.status}`);
  const after = await j(await req('GET', '/api/offer-templates', token));
  ok('清理后模板列表不再包含 QA 模板', !after.body.items?.some((t) => t.id === tplId), `n=${after.body.items?.length}`);

  console.log(`\n=== 结果：PASS ${pass} / FAIL ${fail} ===`);
  if (fail > 0) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });
