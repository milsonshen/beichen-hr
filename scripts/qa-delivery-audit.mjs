// 交付库巡检：确认演示数据没有被 QA 流程污染（标题含 QA、临时批次、临时目标）
const BASE = process.env.BASE || 'http://127.0.0.1:3000';

const login = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'admin@beichen.demo', password: 'demo1234' }),
});
if (!login.ok) throw new Error(`login failed ${login.status}`);
const { token } = await login.json();
const H = { authorization: `Bearer ${token}` };

async function get(path) {
  const r = await fetch(`${BASE}${path}`, { headers: H });
  const text = await r.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text.slice(0, 200); }
  return { status: r.status, body };
}

const issues = [];
const rows = [];

function scan(label, list, fields) {
  const arr = Array.isArray(list) ? list : (list?.items ?? list?.rows ?? []);
  rows.push([label, String(arr.length)]);
  for (const item of arr) {
    for (const f of fields) {
      const v = item?.[f];
      if (typeof v === 'string' && /QA|测试|临时/i.test(v)) {
        issues.push(`${label} 命中 QA 文本：${f}=${v}`);
      }
    }
  }
  return arr;
}

const runs = scan('payroll_runs', (await get('/api/payroll/runs')).body?.items ?? [], ['period', 'status', 'title']);
for (const r of runs ?? []) if (['draft', 'calculated'].includes(r.status)) issues.push(`payroll 批次未终态：${r.period} ${r.status}`);

const objectives = scan('okr_objectives', (await get('/api/performance/objectives')).body?.items ?? [], ['title', 'name']);
const cycles = scan('okr_cycles', (await get('/api/performance/cycles')).body?.items ?? [], ['name', 'title']);
const leaves = scan('attendance_leaves', (await get('/api/attendance/leaves')).body?.items ?? [], ['reason', 'type']);
const courses = scan('training_courses', (await get('/api/training/courses')).body?.items ?? [], ['title', 'code']);

for (const c of courses ?? []) {
  const detail = (await get(`/api/training/courses/${c.id}`)).body;
  scan(`training_lessons[${c.code}]`, detail?.lessons ?? [], ['title']);
  for (const e of detail?.enrollments ?? []) {
    if (e?.note && /QA|测试/i.test(e.note)) issues.push(`training 报名备注残留：${e.employee_name ?? e.employee_id}=${e.note}`);
  }
}

console.log('--- 行数 ---');
for (const [k, v] of rows) console.log(`  ${k}: ${v}`);
console.log('--- 巡检结论 ---');
if (!issues.length) console.log('  交付演示库干净：无 QA 残留、无未终态薪资批次');
else for (const i of issues) console.log('  ! ' + i);
process.exit(issues.length ? 1 : 0);
