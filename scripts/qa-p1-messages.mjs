// P1 消息触达中心 API 回归：登录 → 群发（internal×2 候选人 + email×1 候选人）→ 列表/统计 → 标记已读 → 权限校验
// 用法：node scripts/qa-p1-messages.mjs        （默认 BASE=http://127.0.0.1:3000）
//       BASE=http://127.0.0.1:3124 node scripts/qa-p1-messages.mjs
const BASE = process.env.BASE || 'http://127.0.0.1:3000';

let pass = 0;
let fail = 0;
const ok = (label, cond, extra = '') => {
  if (cond) pass++;
  else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? ' :: ' + extra : ''}`);
};

async function jfetch(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, opts);
  let body = null;
  try { body = await res.json(); } catch { body = null; }
  return { status: res.status, body };
}

async function login(email, password = 'demo1234') {
  const r = await jfetch('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!r.body?.token) throw new Error(`登录失败 ${email}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.token;
}

async function main() {
  console.log('BASE =', BASE);

  // 1. 登录
  const token = await login('admin@beichen.demo');
  const H = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  ok('管理员登录成功', !!token);

  // 2. 取候选人作为收件目标
  const cands = await jfetch('/api/candidates?page=1&pageSize=20', { headers: H });
  const items = cands.body?.items || [];
  ok('GET /api/candidates 返回候选人列表', items.length >= 2, `items=${items.length}`);
  const c1 = items[0];
  const c2 = items[1];

  // 3. 群发：站内消息给两个候选人
  const send1 = await jfetch('/api/messages', {
    method: 'POST', headers: H,
    body: JSON.stringify({
      channel: 'internal', category: 'interview', subject: 'QA 面试邀约（站内）',
      body: '您好，诚邀您参加本周五 10:00 的技术面试，请准时到场。',
      target_type: 'candidate', target_ids: [c1.id, c2.id],
    }),
  });
  ok('POST /api/messages（internal×2）返回 200', send1.status === 200, `status=${send1.status}`);
  ok('群发返回 total=2', send1.body?.total === 2, `total=${send1.body?.total}`);
  ok('群发返回 sent=2', send1.body?.sent === 2, `sent=${send1.body?.sent}`);
  ok('群发返回 failed=0', Array.isArray(send1.body?.failed) && send1.body.failed.length === 0, `failed=${JSON.stringify(send1.body?.failed)}`);

  // 4. 群发：邮件给一个候选人
  const send2 = await jfetch('/api/messages', {
    method: 'POST', headers: H,
    body: JSON.stringify({
      channel: 'email', category: 'offer', subject: 'QA Offer 通知（邮件）',
      body: '恭喜通过面试，Offer 详情请查收邮件附件。',
      target_type: 'candidate', target_ids: [c1.id],
    }),
  });
  ok('POST /api/messages（email×1）返回 200', send2.status === 200, `status=${send2.status}`);
  ok('邮件群发 total=1 / sent=1', send2.body?.total === 1 && send2.body?.sent === 1, `total=${send2.body?.total} sent=${send2.body?.sent}`);

  // 5. 群发：非法渠道应被拒
  const bad = await jfetch('/api/messages', {
    method: 'POST', headers: H,
    body: JSON.stringify({ channel: 'wechat', category: 'other', subject: 'x', body: 'y', target_type: 'candidate', target_ids: [c1.id] }),
  });
  ok('非法 channel 被拒绝(400)', bad.status === 400, `status=${bad.status}`);

  // 6. 列表：条目 + counts + channels
  const list = await jfetch('/api/messages?page=1&pageSize=50', { headers: H });
  ok('GET /api/messages 返回 200', list.status === 200, `status=${list.status}`);
  const listItems = list.body?.items || [];
  ok('列表返回 items 数组', Array.isArray(listItems), `len=${listItems.length}`);
  ok('列表包含 target_name 字段', listItems.every((r) => 'target_name' in r), JSON.stringify(listItems[0]?.target_name));
  const myInternal = listItems.find((r) => r.subject === 'QA 面试邀约（站内）' && r.channel === 'internal');
  const myEmail = listItems.find((r) => r.subject === 'QA Offer 通知（邮件）' && r.channel === 'email');
  ok('列表含站内投递记录', !!myInternal, myInternal ? `status=${myInternal.status} target=${myInternal.target_name}` : 'missing');
  ok('列表含邮件投递记录', !!myEmail, myEmail ? `status=${myEmail.status} provider=${myEmail.provider}` : 'missing');
  ok('站内投递 target_type=candidate', myInternal?.target_type === 'candidate', String(myInternal?.target_type));
  ok('站内投递 provider=internal', myInternal?.provider === 'internal', String(myInternal?.provider));
  ok('未配置 webhook 时邮件走 local-sim', myEmail?.provider === 'local-sim', String(myEmail?.provider));

  const counts = list.body?.counts || {};
  ok('counts 含 queued/sent/failed/read', ['queued', 'sent', 'failed', 'read'].every((k) => k in counts), JSON.stringify(counts));
  ok('counts.read 为数字', typeof counts.read === 'number', `read=${counts.read}`);
  const ch = list.body?.channels || {};
  ok('channels 含四渠道计数', ['internal', 'email', 'sms', 'wecom'].every((k) => typeof ch[k] === 'number'), JSON.stringify(ch));
  ok('分页字段齐全', list.body?.page === 1 && list.body?.pageSize === 50 && typeof list.body?.total === 'number',
    `page=${list.body?.page} pageSize=${list.body?.pageSize} total=${list.body?.total}`);

  // 7. 筛选：只取 internal 渠道
  const filtered = await jfetch('/api/messages?channel=internal&page=1&pageSize=50', { headers: H });
  ok('按渠道筛选生效', (filtered.body?.items || []).every((r) => r.channel === 'internal'), `len=${filtered.body?.items?.length}`);

  // 8. 标记已读
  const rid = myInternal?.id;
  // 无请求体的 POST 不带 content-type（服务端对「空体 + application/json」返回 EMPTY_BODY 400）
  const read = await jfetch(`/api/messages/${rid}/read`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
  ok('POST /api/messages/:id/read 返回 200', read.status === 200, `status=${read.status} body=${JSON.stringify(read.body)}`);
  const after = await jfetch('/api/messages?page=1&pageSize=50', { headers: H });
  const afterRow = (after.body?.items || []).find((r) => r.id === rid);
  ok('标记后 status=read', afterRow?.status === 'read', `status=${afterRow?.status}`);
  ok('标记后 read_at 非空', !!afterRow?.read_at, String(afterRow?.read_at));
  const afterCounts = after.body?.counts || {};
  ok('counts.read 递增', afterCounts.read >= 1, `read=${afterCounts.read}`);

  // 9. 统计接口
  const stats = await jfetch('/api/messages/stats', { headers: H });
  ok('GET /api/messages/stats 返回 200', stats.status === 200, `status=${stats.status}`);
  ok('stats 含 channels 计数', !!stats.body?.channels, JSON.stringify(stats.body?.channels));
  ok('stats 含 categories 计数', !!stats.body?.categories, JSON.stringify(stats.body?.categories));
  ok('stats 近 7 天 daily 为 7 条', (stats.body?.daily || []).length === 7, `len=${stats.body?.daily?.length}`);
  ok('daily 含 date/count', (stats.body?.daily || []).every((d) => d.date && typeof d.count === 'number'), JSON.stringify(stats.body?.daily?.[0]));

  // 10. 权限：普通员工无 message:read
  const empToken = await login('employee@beichen.demo');
  const EH = { authorization: `Bearer ${empToken}`, 'content-type': 'application/json' };
  const empList = await jfetch('/api/messages', { headers: EH });
  ok('员工访问 GET /api/messages 被拒(403)', empList.status === 403, `status=${empList.status}`);
  const empSend = await jfetch('/api/messages', {
    method: 'POST', headers: EH,
    body: JSON.stringify({ channel: 'internal', category: 'other', subject: 'x', body: 'y', target_type: 'candidate', target_ids: [c1.id] }),
  });
  ok('员工访问 POST /api/messages 被拒(403)', empSend.status === 403, `status=${empSend.status}`);

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
