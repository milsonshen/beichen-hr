// P1 校验：候选人简历附件 上传 / 列表 / 下载 / 解析 / 删除 全链路
// 用法：BASE=http://127.0.0.1:3121 node scripts/qa-p1-attachments.mjs
const BASE = process.env.BASE || 'http://127.0.0.1:3000';

const RESUME = [
  '姓名：李四',
  '邮箱：lisi@example.com',
  '手机：13912345678',
  '工作年限：8年经验',
  '学历：硕士',
  '主导 Go 微服务与分布式系统改造，使用 Docker / Kubernetes 部署；',
  '熟悉 PostgreSQL、Redis、Kafka，前端用 React / TypeScript。',
].join('\n');

let pass = 0;
let fail = 0;
const ok = (label, cond, extra = '') => {
  if (cond) { pass++; console.log(`PASS  ${label}${extra ? ' :: ' + extra : ''}`); }
  else { fail++; console.log(`FAIL  ${label}${extra ? ' :: ' + extra : ''}`); }
};

async function main() {
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'admin@beichen.demo', password: 'demo1234' }),
  });
  const auth = await login.json();
  if (!auth.token) throw new Error(`登录失败：${JSON.stringify(auth)}`);
  const H = { authorization: `Bearer ${auth.token}`, 'content-type': 'application/json' };

  // 1. 取一个候选人
  const cands = await (await fetch(`${BASE}/api/candidates?page=1&pageSize=20`, { headers: H })).json();
  const cand = cands.items[0];
  console.log('candidate:', cand.id, cand.name);
  ok('候选人列表返回 attachment_count', typeof cand.attachment_count === 'number', `attachment_count=${cand.attachment_count}`);

  // 2. 上传文本简历
  const up = await fetch(`${BASE}/api/candidates/${cand.id}/attachments`, {
    method: 'POST', headers: H,
    body: JSON.stringify({
      file_name: '李四-简历.txt',
      mime_type: 'text/plain',
      data_base64: Buffer.from(RESUME, 'utf8').toString('base64'),
    }),
  });
  const att = await up.json();
  ok('POST 上传附件 200', up.status === 200, `status=${up.status}`);
  ok('上传返回 id/file_name/kind/size_bytes/created_at',
    !!att.id && att.file_name === '李四-简历.txt' && att.kind === 'resume' && att.size_bytes > 0 && !!att.created_at,
    JSON.stringify({ id: att.id, kind: att.kind, size_bytes: att.size_bytes }));
  ok('上传响应不暴露 storage_path', !('storage_path' in att));

  // 3. 列表
  const list = await (await fetch(`${BASE}/api/candidates/${cand.id}/attachments`, { headers: H })).json();
  ok('GET 附件列表返回 items[]', Array.isArray(list.items) && list.items.some((i) => i.id === att.id), `len=${list.items?.length}`);
  ok('列表项不含 storage_path', list.items.every((i) => !('storage_path' in i)));

  // 4. 下载并校验内容
  const dl = await fetch(`${BASE}/api/attachments/${att.id}/download`, { headers: { authorization: `Bearer ${auth.token}` } });
  const text = await dl.text();
  ok('GET 下载 200 且内容一致', dl.status === 200 && text === RESUME, `status=${dl.status} len=${text.length}`);
  const cd = String(dl.headers.get('content-disposition') || '');
  ok('Content-Disposition 为 UTF-8 附件名', cd.includes("attachment; filename*=UTF-8''") && cd.includes(encodeURIComponent('李四-简历.txt')), cd);

  // 5. 解析并回填
  const parse = await fetch(`${BASE}/api/candidates/${cand.id}/attachments/${att.id}/parse`, { method: 'POST', headers: H });
  const parsed = await parse.json();
  ok('POST 解析 200', parse.status === 200, `status=${parse.status}`);
  ok('解析抽取邮箱/手机/年限/学历',
    parsed.email === 'lisi@example.com' && parsed.phone === '13912345678' && parsed.years_experience === 8 && parsed.education === '硕士',
    JSON.stringify({ email: parsed.email, phone: parsed.phone, years: parsed.years_experience, education: parsed.education }));
  ok('解析命中技能关键词', ['Go', 'Docker', 'Kubernetes', 'PostgreSQL', 'React', 'TypeScript', '微服务', '分布式']
    .every((s) => (parsed.skills || []).includes(s)), JSON.stringify(parsed.skills));
  ok('生成中文解析摘要', typeof parsed.summary === 'string' && parsed.summary.includes(cand.name) && parsed.summary.includes('13912345678'), parsed.summary);

  const detail = await (await fetch(`${BASE}/api/candidates/${cand.id}`, { headers: H })).json();
  const candRow = detail.candidate || detail;
  ok('候选人 resume_summary 已回填', String(candRow.resume_summary || '').includes('简历解析结果') && String(candRow.resume_summary).includes('13912345678'), String(candRow.resume_summary).slice(0, 60));
  const merged = candRow.skills || [];
  ok('候选人 skills 已合并技能', ['Go', 'Docker', 'Kubernetes'].every((s) => merged.includes(s)), JSON.stringify(merged));

  // 6. 非法输入被拒
  const badExt = await fetch(`${BASE}/api/candidates/${cand.id}/attachments`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ file_name: 'bad.exe', data_base64: Buffer.from('MZ').toString('base64') }),
  });
  const badExtBody = await badExt.json();
  ok('不支持的扩展名 400', badExt.status === 400 && badExtBody?.error?.message === '不支持该附件格式：.exe', `status=${badExt.status} ${badExtBody?.error?.message}`);

  const badB64 = await fetch(`${BASE}/api/candidates/${cand.id}/attachments`, {
    method: 'POST', headers: H, body: JSON.stringify({ file_name: 'x.txt', data_base64: 'not-base64!!' }),
  });
  ok('非法 base64 400', badB64.status === 400, `status=${badB64.status}`);

  const tooBig = await fetch(`${BASE}/api/candidates/${cand.id}/attachments`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ file_name: 'big.txt', data_base64: Buffer.alloc(5 * 1024 * 1024 + 1024, 0x61).toString('base64') }),
  });
  const tooBigBody = await tooBig.json();
  ok('超过 5MB 400 且提示 5MB', tooBig.status === 400 && tooBigBody?.error?.message === '附件大小不能超过 5MB', `status=${tooBig.status} ${tooBigBody?.error?.message}`);

  // 7. 删除
  const del = await fetch(`${BASE}/api/attachments/${att.id}`, { method: 'DELETE', headers: H });
  const delBody = await del.json();
  ok('DELETE 附件 200', del.status === 200 && delBody.ok === true, `status=${del.status}`);
  const after = await (await fetch(`${BASE}/api/candidates/${cand.id}/attachments`, { headers: H })).json();
  ok('删除后列表不再包含该附件', !after.items.some((i) => i.id === att.id), `len=${after.items?.length}`);
  const dl2 = await fetch(`${BASE}/api/attachments/${att.id}/download`, { headers: { authorization: `Bearer ${auth.token}` } });
  ok('删除后下载 404', dl2.status === 404, `status=${dl2.status}`);

  console.log(`\n断言结果：${pass} 通过 / ${fail} 失败`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
