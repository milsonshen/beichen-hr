// P1 打磨 · 候选人标签体系 + 批量操作工作台 —— API 回归
// 用法：node scripts/qa-p1-tags.mjs        （默认 http://127.0.0.1:3000）
//       BASE=http://127.0.0.1:3122 node scripts/qa-p1-tags.mjs
import assert from 'node:assert/strict';

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const PASS = { n: 0, fail: 0 };

function ok(label, cond, extra = '') {
  if (cond) { PASS.n += 1; console.log(`PASS  ${label}${extra ? ' :: ' + extra : ''}`); }
  else { PASS.fail += 1; console.log(`FAIL  ${label}${extra ? ' :: ' + extra : ''}`); }
}

async function jfetch(path, { method = 'GET', token, body } = {}) {
  const headers = {};
  // 只有真正带 body 时才声明 JSON，否则 Fastify 会以 EMPTY_BODY 拒绝无体请求
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  return { status: res.status, ok: res.ok, data };
}

async function login(email) {
  const r = await jfetch('/api/auth/login', { method: 'POST', body: { email, password: 'demo1234' } });
  if (!r.ok) throw new Error(`登录失败 ${email}: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data.token;
}

async function main() {
  console.log(`=== 候选人标签 + 批量工作台 API 回归 @ ${BASE} ===`);
  const token = await login('admin@beichen.demo');
  const H = { token };

  /* ---------------------------------------------------------- 0. 权限基线 */
  const empToken = await login('employee@beichen.demo');
  const empWrite = await jfetch('/api/candidate-tags', { method: 'POST', token: empToken, body: { name: '越权标签' } });
  ok('普通员工无 recruiting:write 时新建标签返回 403', empWrite.status === 403, `status=${empWrite.status}`);
  const empRead = await jfetch('/api/candidate-tags', { token: empToken });
  ok('普通员工读标签列表按权限返回（403 或 200）', empRead.status === 403 || empRead.status === 200, `status=${empRead.status}`);

  /* ---------------------------------------------------------- 1. 标签列表基线 */
  const before = await jfetch('/api/candidate-tags', H);
  ok('GET /api/candidate-tags 返回 200 且含 items 数组', before.status === 200 && Array.isArray(before.data.items), `count=${before.data?.items?.length}`);
  const baseTag = before.data.items?.[0];
  ok('列表项含 id/name/color/category/candidate_count', !!baseTag && 'id' in baseTag && 'name' in baseTag && 'color' in baseTag && 'category' in baseTag && 'candidate_count' in baseTag, JSON.stringify(baseTag));

  /* ---------------------------------------------------------- 2. 新建标签 */
  const tagName = `QA标签${Date.now().toString().slice(-6)}`;
  const created = await jfetch('/api/candidate-tags', { method: 'POST', token: token, body: { name: tagName, color: '#4f46e5', category: 'skill', description: 'QA 回归用临时标签' } });
  ok('POST /api/candidate-tags 新建成功', created.status === 200 && created.data.id, `status=${created.status} id=${created.data?.id}`);
  const tagId = created.data.id;

  /* ---------------------------------------------------------- 3. 重名冲突 */
  const dup = await jfetch('/api/candidate-tags', { method: 'POST', token, body: { name: tagName } });
  ok('同租户内重名标签返回 409', dup.status === 409, `status=${dup.status}`);
  ok('重名冲突提示为「标签名称已存在」', dup.data?.error?.message === '标签名称已存在', JSON.stringify(dup.data?.error));

  /* ---------------------------------------------------------- 4. 名称校验 */
  const blank = await jfetch('/api/candidate-tags', { method: 'POST', token, body: { name: '   ' } });
  ok('空白标签名返回 400', blank.status === 400, `status=${blank.status}`);
  const tooLong = await jfetch('/api/candidate-tags', { method: 'POST', token, body: { name: 'x'.repeat(21) } });
  ok('超过 20 字的标签名返回 400', tooLong.status === 400, `status=${tooLong.status}`);
  const badCat = await jfetch('/api/candidate-tags', { method: 'POST', token, body: { name: `QA分类${Date.now()}`, category: 'unknown' } });
  ok('非法分类返回 400', badCat.status === 400, `status=${badCat.status}`);

  /* ---------------------------------------------------------- 5. 找带 active 应聘的候选人 */
  const apps = await jfetch('/api/applications?status=active&pageSize=20', H);
  ok('GET /api/applications 返回 active 应聘记录', apps.status === 200 && apps.data.items.length > 0, `total=${apps.data?.total}`);
  const picked = [];
  const seen = new Set();
  for (const a of apps.data.items) {
    if (seen.has(a.candidate_id)) continue;
    seen.add(a.candidate_id);
    picked.push(a);
    if (picked.length === 2) break;
  }
  ok('取到至少 2 位有进行中应聘的候选人', picked.length >= 2, `picked=${picked.length}`);
  const candIds = picked.map((a) => a.candidate_id);

  /* ---------------------------------------------------------- 6. 批量打标签 */
  const bulkTag = await jfetch('/api/candidates/bulk', { method: 'POST', token, body: { candidate_ids: candIds, action: 'tag', tag: tagName } });
  ok('POST /api/candidates/bulk 批量打标签成功', bulkTag.status === 200 && bulkTag.data.succeeded === candIds.length, JSON.stringify(bulkTag.data));
  ok('批量返回 total=提交条数、succeeded=成功数、failed 为数组', bulkTag.data.total === candIds.length && Array.isArray(bulkTag.data.failed), JSON.stringify({ total: bulkTag.data.total, succeeded: bulkTag.data.succeeded }));

  const candAfterTag = await jfetch(`/api/candidates/${candIds[0]}`, H);
  ok('候选人 tags 已追加新标签', (candAfterTag.data.candidate.tags || []).includes(tagName), JSON.stringify(candAfterTag.data.candidate.tags));

  /* ---------------------------------------------------------- 7. 重复打标签幂等（去重） */
  const bulkTag2 = await jfetch('/api/candidates/bulk', { method: 'POST', token, body: { candidate_ids: candIds, action: 'tag', tag: tagName } });
  const candAfterTag2 = await jfetch(`/api/candidates/${candIds[0]}`, H);
  const tagArr = candAfterTag2.data.candidate.tags || [];
  ok('重复批量打标签仍计为成功', bulkTag2.data.succeeded === candIds.length, JSON.stringify(bulkTag2.data));
  ok('候选人 tags 不出现重复标签', tagArr.filter((t) => t === tagName).length === 1, JSON.stringify(tagArr));

  /* ---------------------------------------------------------- 8. 按标签查候选人 */
  const list = await jfetch(`/api/candidate-tags/${tagId}/candidates?page=1&pageSize=20`, H);
  ok('GET /api/candidate-tags/:id/candidates 返回 200', list.status === 200, `status=${list.status}`);
  ok('标签下候选人数与批量打标签一致', list.data.total === candIds.length, `total=${list.data.total}`);
  ok('返回体含 items/total/page/pageSize', Array.isArray(list.data.items) && 'total' in list.data && 'page' in list.data && 'pageSize' in list.data, JSON.stringify(Object.keys(list.data)));
  const row = list.data.items[0];
  ok('候选人摘要含 id/name/current_title/education/tags', !!row && 'id' in row && 'name' in row && 'current_title' in row && 'education' in row && Array.isArray(row.tags), JSON.stringify(Object.keys(row || {})));
  ok('候选人摘要附带当前应聘阶段 stage', row && row.stage !== undefined, `stage=${row?.stage}`);

  /* ---------------------------------------------------------- 9. 标签下模糊搜索 */
  const firstName = list.data.items[0].name;
  const search = await jfetch(`/api/candidate-tags/${tagId}/candidates?q=${encodeURIComponent(firstName)}`, H);
  ok('按姓名模糊搜索命中', search.status === 200 && search.data.total >= 1, `total=${search.data?.total}`);
  const noHit = await jfetch(`/api/candidate-tags/${tagId}/candidates?q=${encodeURIComponent('不存在的候选人ZZZ')}`, H);
  ok('模糊搜索无命中返回 0 条', noHit.status === 200 && noHit.data.total === 0, `total=${noHit.data?.total}`);

  /* ---------------------------------------------------------- 10. 批量推进阶段 */
  const stageTarget = picked[0].stage === 'screening' ? 'interview' : 'screening';
  const bulkStage = await jfetch('/api/candidates/bulk', { method: 'POST', token, body: { candidate_ids: [candIds[0]], action: 'stage', stage: stageTarget } });
  ok('批量推进阶段成功', bulkStage.status === 200 && bulkStage.data.succeeded === 1, JSON.stringify(bulkStage.data));
  const afterStage = await jfetch(`/api/candidates/${candIds[0]}`, H);
  const activeApp = (afterStage.data.applications || []).find((a) => a.status === 'active');
  ok('应聘阶段已更新为目标阶段', activeApp?.stage === stageTarget, `stage=${activeApp?.stage} 期望=${stageTarget}`);
  const stageDetail = await jfetch(`/api/applications/${activeApp.id}`, H);
  const stageEvent = (stageDetail.data.events || []).find((e) => e.type === 'stage_change');
  ok('阶段流转写入 application_events(type=stage_change, note=批量操作)', stageEvent?.note === '批量操作' && stageEvent?.to_stage === stageTarget,
    JSON.stringify({ note: stageEvent?.note, from: stageEvent?.from_stage, to: stageEvent?.to_stage }));
  ok('stage_changed_at 已更新', !!stageDetail.data.application?.stage_changed_at, `stage_changed_at=${stageDetail.data.application?.stage_changed_at}`);

  const badStage = await jfetch('/api/candidates/bulk', { method: 'POST', token, body: { candidate_ids: [candIds[0]], action: 'stage', stage: 'hired' } });
  ok('批量置入 hired 被拒绝（只能走录用流程）', badStage.status === 400, `status=${badStage.status}`);
  const noStage = await jfetch('/api/candidates/bulk', { method: 'POST', token, body: { candidate_ids: [candIds[0]], action: 'stage' } });
  ok('缺少 stage 参数返回 400', noStage.status === 400, `status=${noStage.status}`);

  /* ---------------------------------------------------------- 11. 批量淘汰 */
  const bulkReject = await jfetch('/api/candidates/bulk', { method: 'POST', token, body: { candidate_ids: [candIds[1]], action: 'reject', reason: 'QA 回归：技能与岗位不匹配' } });
  ok('批量淘汰成功', bulkReject.status === 200 && bulkReject.data.succeeded === 1, JSON.stringify(bulkReject.data));
  const afterReject = await jfetch(`/api/candidates/${candIds[1]}`, H);
  const rejectedApp = (afterReject.data.applications || []).find((a) => a.status === 'rejected');
  ok('应聘记录 status=rejected 且写入 rejection_reason', rejectedApp?.status === 'rejected' && rejectedApp?.rejection_reason === 'QA 回归：技能与岗位不匹配', JSON.stringify(rejectedApp));
  const rejectedDetail = await jfetch(`/api/applications/${rejectedApp.id}`, H);
  ok('淘汰记录保留 rejection_stage', !!rejectedDetail.data.application?.rejection_stage, `rejection_stage=${rejectedDetail.data.application?.rejection_stage}`);
  ok('淘汰写入 application_events(type=rejected)',
    (rejectedDetail.data.events || []).some((e) => e.type === 'rejected' && e.note === 'QA 回归：技能与岗位不匹配'),
    JSON.stringify((rejectedDetail.data.events || []).map((e) => ({ type: e.type, note: e.note }))));
  const noReason = await jfetch('/api/candidates/bulk', { method: 'POST', token, body: { candidate_ids: [candIds[1]], action: 'reject' } });
  ok('缺少淘汰原因返回 400', noReason.status === 400, `status=${noReason.status}`);

  /* ---------------------------------------------------------- 12. 批量投递到需求 */
  const reqs = await jfetch('/api/requisitions?pageSize=50', H);
  const req = reqs.data.items?.[0];
  ok('GET /api/requisitions 返回需求列表', reqs.status === 200 && !!req, `req=${req?.req_no}`);
  const assign = await jfetch('/api/candidates/bulk', { method: 'POST', token, body: { candidate_ids: [candIds[0]], action: 'assign_requisition', requisition_id: req.id } });
  const assignAlready = (assign.data.failed || []).length > 0 || assign.data.succeeded === 1;
  ok('批量投递到需求返回成功/失败明细', assign.status === 200 && assignAlready, JSON.stringify(assign.data));
  const assign2 = await jfetch('/api/candidates/bulk', { method: 'POST', token, body: { candidate_ids: [candIds[0]], action: 'assign_requisition', requisition_id: req.id } });
  ok('重复投递同一需求记入 failed 且提示「已在该需求中」', (assign2.data.failed || []).some((f) => f.message === '已在该需求中'), JSON.stringify(assign2.data.failed));
  const noReq = await jfetch('/api/candidates/bulk', { method: 'POST', token, body: { candidate_ids: [candIds[0]], action: 'assign_requisition' } });
  ok('缺少 requisition_id 返回 400', noReq.status === 400, `status=${noReq.status}`);

  /* ---------------------------------------------------------- 13. 批量移除标签 */
  const untag = await jfetch('/api/candidates/bulk', { method: 'POST', token, body: { candidate_ids: [candIds[1]], action: 'untag', tag: tagName } });
  ok('批量移除标签成功', untag.status === 200 && untag.data.succeeded === 1, JSON.stringify(untag.data));
  const afterUntag = await jfetch(`/api/candidates/${candIds[1]}`, H);
  ok('候选人身上不再有该标签', !(afterUntag.data.candidate.tags || []).includes(tagName), JSON.stringify(afterUntag.data.candidate.tags));

  /* ---------------------------------------------------------- 14. 不存在的候选人单独失败 */
  const ghost = await jfetch('/api/candidates/bulk', { method: 'POST', token, body: { candidate_ids: [candIds[0], '11111111-1111-4111-8111-111111111111'], action: 'tag', tag: tagName } });
  ok('单条失败不影响其它候选人', ghost.data.succeeded === 1 && ghost.data.failed.length === 1, JSON.stringify(ghost.data));
  ok('失败原因写明候选人不存在', /不存在/.test(ghost.data.failed[0]?.message || ''), ghost.data.failed[0]?.message);

  /* ---------------------------------------------------------- 15. 编辑标签 */
  const renamed = `${tagName}改`;
  const patched = await jfetch(`/api/candidate-tags/${tagId}`, { method: 'PATCH', token, body: { name: renamed, color: '#059669', category: 'source' } });
  ok('PATCH /api/candidate-tags/:id 更新成功', patched.status === 200 && patched.data.name === renamed, JSON.stringify(patched.data));
  const afterRename = await jfetch(`/api/candidates/${candIds[0]}`, H);
  ok('改名后候选人身上的标签同步更新', (afterRename.data.candidate.tags || []).includes(renamed), JSON.stringify(afterRename.data.candidate.tags));

  /* ---------------------------------------------------------- 16. 删除标签 */
  const beforeCount = (await jfetch('/api/candidate-tags', H)).data.items.length;
  const del = await jfetch(`/api/candidate-tags/${tagId}`, { method: 'DELETE', token });
  ok('DELETE /api/candidate-tags/:id 成功', del.status === 200 && del.data.ok === true, JSON.stringify(del.data));
  const afterDel = await jfetch('/api/candidate-tags', H);
  ok('标签列表中不再出现该标签', !afterDel.data.items.some((t) => t.id === tagId), `count ${beforeCount} → ${afterDel.data.items.length}`);
  const candAfterDel = await jfetch(`/api/candidates/${candIds[0]}`, H);
  ok('删除标签后候选人 tags 里不再出现该标签', !(candAfterDel.data.candidate.tags || []).includes(renamed), JSON.stringify(candAfterDel.data.candidate.tags));
  const delAgain = await jfetch(`/api/candidate-tags/${tagId}`, { method: 'DELETE', token });
  ok('重复删除返回 404', delAgain.status === 404, `status=${delAgain.status}`);

  console.log(`\n=== 断言汇总：通过 ${PASS.n} 条，失败 ${PASS.fail} 条 ===`);
  if (PASS.fail > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
