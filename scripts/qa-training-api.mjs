// P2 后端增量校验：training enrollments[] / assign due_date+note+session_id / lesson content
const BASE = process.env.BASE || 'http://127.0.0.1:3000';

async function main() {
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'admin@beichen.demo', password: 'demo1234' }),
  });
  const auth = await login.json();
  const token = auth.token;
  const H = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const ok = (label, cond, extra = '') => console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? ' :: ' + extra : ''}`);

  const list = await (await fetch(`${BASE}/api/training/courses`, { headers: H })).json();
  const course = list.items[0];
  console.log('course:', course.code, course.title, 'lessons=', course.lesson_count, 'enrolled=', course.enrolled_count);

  const detail = await (await fetch(`${BASE}/api/training/courses/${course.id}`, { headers: H })).json();
  ok('GET course 返回 enrollments[]', Array.isArray(detail.enrollments), `len=${detail.enrollments?.length}`);
  if (detail.enrollments?.length) console.log('   roster:', detail.enrollments.map((e) => `${e.employee_name}/${e.status}/${e.progress}%/${e.source}`).join(' | '));

  // 学员名单权限：普通员工只能看到自己
  const el = await (await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'employee@beichen.demo', password: 'demo1234' }),
  })).json();
  const EH = { authorization: `Bearer ${el.token}`, 'content-type': 'application/json' };
  const edetail = await (await fetch(`${BASE}/api/training/courses/${course.id}`, { headers: EH })).json();
  ok('普通员工 enrollments 仅本人', (edetail.enrollments || []).length <= 1, `len=${edetail.enrollments?.length}`);

  // 新增课时带 content
  const lessonRes = await (await fetch(`${BASE}/api/training/courses/${course.id}/lessons`, {
    method: 'POST', headers: H, body: JSON.stringify({ title: 'QA 校验课时', content: '要点一：数据分级\n要点二：个人信息保护', duration_minutes: 20 }),
  })).json();
  ok('POST lessons 落库 content', lessonRes.content === '要点一：数据分级\n要点二：个人信息保护', JSON.stringify(lessonRes.content));

  // 指派：带 session_id / due_date / note
  const emps = await (await fetch(`${BASE}/api/employees?pageSize=5`, { headers: H })).json();
  const emp = emps.items[0];
  const assignRes = await (await fetch(`${BASE}/api/training/courses/${course.id}/assign`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ employee_ids: [emp.id], due_date: '2026-12-31', note: 'QA 指派备注' }),
  })).json();
  console.log('assign →', JSON.stringify(assignRes));

  const after = await (await fetch(`${BASE}/api/training/courses/${course.id}`, { headers: H })).json();
  const mine = (after.enrollments || []).find((e) => e.employee_id === emp.id);
  ok('assign 落库 due_date', !!mine?.due_date && String(mine.due_date).startsWith('2026-12-31'), String(mine?.due_date));
  ok('assign 落库 note', mine?.note === 'QA 指派备注', String(mine?.note));

  // 非法场次应被拒
  const bad = await fetch(`${BASE}/api/training/courses/${course.id}/assign`, {
    method: 'POST', headers: H, body: JSON.stringify({ employee_ids: [emp.id], session_id: '00000000-0000-0000-0000-000000000000' }),
  });
  ok('assign 非法 session_id 被拒', bad.status === 400, `status=${bad.status}`);

  // 清理：删除 QA 课时 + 清空本次写入的 due_date/note（显式传 null 即清空）
  if (lessonRes?.id) {
    const del = await fetch(`${BASE}/api/training/lessons/${lessonRes.id}`, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } });
    ok('清理 QA 课时', del.status === 200, `status=${del.status}`);
  }
  const clearRes = await fetch(`${BASE}/api/training/courses/${course.id}/assign`, {
    method: 'POST', headers: H, body: JSON.stringify({ employee_ids: [emp.id], due_date: null, note: null }),
  });
  const cleared = await (await fetch(`${BASE}/api/training/courses/${course.id}`, { headers: H })).json();
  const clearedRow = (cleared.enrollments || []).find((e) => e.employee_id === emp.id);
  ok('assign 传 null 可清空 due_date/note', clearRes.ok && !clearedRow?.due_date && !clearedRow?.note, `status=${clearRes.status} due=${clearedRow?.due_date} note=${clearedRow?.note}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
