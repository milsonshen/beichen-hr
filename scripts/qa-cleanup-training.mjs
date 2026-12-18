// 清理 QA 脚本在演示库里留下的痕迹：QA 课时 + QA 指派备注/截止日期
const BASE = process.env.BASE || 'http://127.0.0.1:3000';

const login = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'admin@beichen.demo', password: 'demo1234' }),
});
const { token } = await login.json();
const H = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

const list = await (await fetch(`${BASE}/api/training/courses`, { headers: H })).json();
let removedLessons = 0; let clearedEnrollments = 0;

for (const course of list.items) {
  const detail = await (await fetch(`${BASE}/api/training/courses/${course.id}`, { headers: H })).json();
  for (const lesson of detail.lessons || []) {
    if (String(lesson.title || '').startsWith('QA ')) {
      const del = await fetch(`${BASE}/api/training/lessons/${lesson.id}`, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } });
      console.log('delete lesson', lesson.title, '→', del.status);
      if (del.ok) removedLessons++;
    }
  }
  for (const en of detail.enrollments || []) {
    if (en.note && String(en.note).startsWith('QA ')) {
      const res = await fetch(`${BASE}/api/training/courses/${course.id}/assign`, {
        method: 'POST', headers: H,
        body: JSON.stringify({ employee_ids: [en.employee_id], due_date: null, note: null }),
      });
      console.log('clear enrollment', en.employee_name, '→', res.status);
      if (res.ok) clearedEnrollments++;
    }
  }
}
console.log(`cleanup done: lessons=${removedLessons}, enrollments=${clearedEnrollments}`);
