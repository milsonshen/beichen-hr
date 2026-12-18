/**
 * P1 · 候选人简历附件：单元 + 集成测试
 * 覆盖：base64 解码、扩展名白名单、大小上限、下载路径穿越防护、上传/列表/下载/删除/解析全链路。
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildApp } from '../src/app.js';
import { createDb, ROOT_DIR, type Db } from '../src/db/driver.js';
import { migrate } from '../src/db/migrate.js';
import { hashToken } from '../src/lib/password.js';
import { MAX_UPLOAD_BYTES, decodeBase64, extensionOf, parseResumeText, resolveUploadPath } from '../src/lib/uploads.js';

const TOKEN = 'p1-attachments-test-token';
const RESUME_TEXT = [
  '姓名：张三',
  '邮箱：zhangsan@example.com',
  '手机：13800138000',
  '工作年限：5年经验',
  '学历：本科',
  '熟悉 Java、Spring Boot、MySQL、Redis、Kubernetes、Docker 等技术栈；',
  '负责微服务架构设计与分布式系统开发，前端使用 TypeScript / React / Node.js。',
].join('\n');

let db: Db;
let app: any;
let tenantId = '';
let candidateId = '';
const AUTH = { authorization: `Bearer ${TOKEN}` };

function authed(method: string, url: string, payload?: any) {
  return app.inject({ method: method as any, url, payload, headers: AUTH });
}

before(async () => {
  db = await createDb({ memory: true });
  await migrate(db);
  const tenant = await db.one(`INSERT INTO tenants (name, code) VALUES ('P1 测试租户','p1-attach-test') RETURNING id`);
  tenantId = tenant.id;
  const role = await db.one(
    `INSERT INTO roles (tenant_id, code, name, is_system, data_scope, permissions)
     VALUES ($1,'super_admin','测试管理员',true,'all','["*"]'::jsonb) RETURNING id`, [tenantId]);
  const user = await db.one(
    `INSERT INTO users (tenant_id, email, name, password_hash) VALUES ($1,'p1@test.dev','测试管理员','x') RETURNING id`,
    [tenantId]);
  await db.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1,$2)`, [user.id, role.id]);
  await db.query(`INSERT INTO sessions (token_hash, user_id, tenant_id, expires_at) VALUES ($1,$2,$3,$4)`,
    [hashToken(TOKEN), user.id, tenantId, new Date(Date.now() + 3600_000).toISOString()]);
  const cand = await db.one(
    `INSERT INTO candidates (tenant_id, name, email, phone, source, skills)
     VALUES ($1,'张三','zhangsan@example.com','13800138000','official','[]'::jsonb) RETURNING id`, [tenantId]);
  candidateId = cand.id;
  app = await buildApp(db);
  await app.ready();
});

after(async () => {
  try { await app?.close(); } catch {}
  try { await db?.close(); } catch {}
  try { fs.rmSync(path.join(ROOT_DIR, 'data', 'uploads', tenantId), { recursive: true, force: true }); } catch {}
  try { fs.rmSync(path.join(ROOT_DIR, 'data', 'p1-secret.txt'), { force: true }); } catch {}
});

/* ------------------------------------------------------------ 纯函数 */

test('decodeBase64：兼容 data URL 前缀，非法内容返回 400', () => {
  assert.equal(decodeBase64('aGVsbG8=').toString('utf8'), 'hello');
  assert.equal(decodeBase64('data:text/plain;base64,aGVsbG8=').toString('utf8'), 'hello');
  assert.equal(decodeBase64('data:application/pdf;base64,aGVsbG8=').toString('utf8'), 'hello');
  assert.throws(() => decodeBase64('not-base64!!'), /Base64/);
  assert.throws(() => decodeBase64(''), /附件内容为空/);
  assert.throws(() => decodeBase64('data:text/plain,hello'), /Base64/);
});

test('extensionOf：取小写扩展名，无扩展名返回空串', () => {
  assert.equal(extensionOf('简历.PDF'), '.pdf');
  assert.equal(extensionOf('a/b/c.txt'), '.txt');
  assert.equal(extensionOf('README'), '');
  assert.equal(extensionOf('a.简历'), '.简历'); // 非白名单扩展名同样会被后端拒绝
  assert.equal(extensionOf('a.tar.gz'), '.gz');
});

test('resolveUploadPath：越界路径一律拒绝', () => {
  assert.throws(() => resolveUploadPath('../../etc/passwd'), /存储路径非法/);
  assert.throws(() => resolveUploadPath('data/uploads/../../secret.txt'), /存储路径非法/);
  assert.throws(() => resolveUploadPath('data/uploads/..\\..\\secret.txt'), /存储路径非法/);
  assert.throws(() => resolveUploadPath(''), /存储路径非法/);
  assert.ok(resolveUploadPath('data/uploads/tenant/a.txt').endsWith(path.join('data', 'uploads', 'tenant', 'a.txt')));
});

test('parseResumeText：抽取邮箱/手机/年限/学历/技能并生成中文摘要', () => {
  const p = parseResumeText(RESUME_TEXT, '张三');
  assert.equal(p.email, 'zhangsan@example.com');
  assert.equal(p.phone, '13800138000');
  assert.equal(p.yearsExperience, 5);
  assert.equal(p.education, '本科');
  for (const s of ['Java', 'Spring Boot', 'MySQL', 'Kubernetes', 'Docker', 'TypeScript', 'React', 'Node.js', '微服务', '分布式']) {
    assert.ok(p.skills.includes(s), `应命中技能 ${s}，实际：${p.skills.join('/')}`);
  }
  assert.ok(p.summary.startsWith('张三 的简历解析结果'));
  assert.ok(p.summary.includes('zhangsan@example.com'));
  assert.ok(p.summary.includes('13800138000'));
});

/* ------------------------------------------------------------ 接口 */

test('POST /api/candidates/:id/attachments：上传成功并落盘', async () => {
  const res = await authed('POST', `/api/candidates/${candidateId}/attachments`, {
    file_name: '张三-简历.txt', mime_type: 'text/plain', data_base64: Buffer.from(RESUME_TEXT, 'utf8').toString('base64'),
  });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.ok(body.id);
  assert.equal(body.file_name, '张三-简历.txt');
  assert.equal(body.kind, 'resume');
  assert.equal(body.size_bytes, Buffer.byteLength(RESUME_TEXT, 'utf8'));
  assert.equal(body.mime_type, 'text/plain');
  assert.ok(body.created_at);
  const row = await db.one(`SELECT * FROM candidate_attachments WHERE id=$1`, [body.id]);
  assert.ok(row);
  assert.equal(row.sha256.length, 64);
  assert.ok(row.storage_path.startsWith('data/uploads/'));
  assert.ok(fs.existsSync(path.join(ROOT_DIR, row.storage_path)));
  assert.equal(fs.readFileSync(path.join(ROOT_DIR, row.storage_path), 'utf8'), RESUME_TEXT);
});

test('POST /api/candidates/:id/attachments：超过 5MB 返回 400', async () => {
  const big = Buffer.alloc(MAX_UPLOAD_BYTES + 1024, 0x61);
  const res = await authed('POST', `/api/candidates/${candidateId}/attachments`, {
    file_name: 'big.txt', data_base64: big.toString('base64'),
  });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error.message, '附件大小不能超过 5MB');
});

test('POST /api/candidates/:id/attachments：不支持的扩展名返回 400', async () => {
  const res = await authed('POST', `/api/candidates/${candidateId}/attachments`, {
    file_name: 'evil.exe', data_base64: Buffer.from('MZ').toString('base64'),
  });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error.message, '不支持该附件格式：.exe');
});

test('POST /api/candidates/:id/attachments：非法 base64 返回 400', async () => {
  const res = await authed('POST', `/api/candidates/${candidateId}/attachments`, {
    file_name: 'a.txt', data_base64: 'not-base64!!',
  });
  assert.equal(res.statusCode, 400);
  assert.match(res.json().error.message, /Base64/);
});

test('GET /api/candidates/:id/attachments：按创建时间倒序返回列表', async () => {
  const res = await authed('GET', `/api/candidates/${candidateId}/attachments`);
  assert.equal(res.statusCode, 200);
  const { items } = res.json();
  assert.ok(Array.isArray(items) && items.length >= 1);
  assert.ok(items[0].file_name);
  assert.ok(!('storage_path' in items[0]), '不应把磁盘路径暴露给前端');
});

test('GET /api/attachments/:id/download：返回文件内容与中文文件名', async () => {
  const list = await authed('GET', `/api/candidates/${candidateId}/attachments`);
  const item = list.json().items.find((i: any) => i.file_name === '张三-简历.txt');
  const res = await authed('GET', `/api/attachments/${item.id}/download`);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body, RESUME_TEXT);
  assert.match(String(res.headers['content-disposition']), /attachment; filename\*=UTF-8''/);
  assert.ok(String(res.headers['content-disposition']).includes(encodeURIComponent('张三-简历.txt')));
});

test('GET /api/attachments/:id/download：storage_path 越界时拒绝访问（防路径穿越）', async () => {
  const secret = path.join(ROOT_DIR, 'data', 'p1-secret.txt');
  fs.mkdirSync(path.dirname(secret), { recursive: true });
  fs.writeFileSync(secret, 'SECRET-CONTENT-LEAK');
  const row = await db.one(
    `INSERT INTO candidate_attachments (tenant_id, candidate_id, kind, file_name, stored_name, mime_type, size_bytes, storage_path)
     VALUES ($1,$2,'other','secret.txt','secret.txt','text/plain',14,'data/uploads/../../p1-secret.txt') RETURNING id`,
    [tenantId, candidateId]);
  const res = await authed('GET', `/api/attachments/${row.id}/download`);
  assert.ok(res.statusCode === 400 || res.statusCode === 404, `期望拒绝访问，实际 ${res.statusCode}`);
  assert.ok(!res.body.includes('SECRET-CONTENT-LEAK'), '不得泄露越界文件内容');
  await db.query(`DELETE FROM candidate_attachments WHERE id=$1`, [row.id]);
});

test('POST /api/candidates/:id/attachments/:attachmentId/parse：解析并回填摘要与技能', async () => {
  const list = await authed('GET', `/api/candidates/${candidateId}/attachments`);
  const item = list.json().items.find((i: any) => i.file_name === '张三-简历.txt');
  const res = await authed('POST', `/api/candidates/${candidateId}/attachments/${item.id}/parse`);
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.email, 'zhangsan@example.com');
  assert.equal(body.phone, '13800138000');
  assert.equal(body.years_experience, 5);
  assert.equal(body.education, '本科');
  assert.ok(body.skills.includes('Java'));
  assert.ok(body.summary.includes('13800138000'));

  const cand = await db.one(`SELECT * FROM candidates WHERE id=$1`, [candidateId]);
  assert.ok(String(cand.resume_summary).includes('张三 的简历解析结果'));
  const skills = typeof cand.skills === 'string' ? JSON.parse(cand.skills) : cand.skills;
  assert.ok(skills.includes('Java'));
  assert.ok(skills.includes('Kubernetes'));
  const att = await db.one(`SELECT parsed_summary FROM candidate_attachments WHERE id=$1`, [item.id]);
  assert.ok(String(att.parsed_summary).includes('张三 的简历解析结果'));
});

test('POST .../parse：非文本格式返回 400', async () => {
  const res = await authed('POST', `/api/candidates/${candidateId}/attachments`, {
    file_name: 'pdf.pdf', mime_type: 'application/pdf', data_base64: Buffer.from('%PDF-1.4').toString('base64'),
  });
  assert.equal(res.statusCode, 200);
  const pdf = res.json();
  const parse = await authed('POST', `/api/candidates/${candidateId}/attachments/${pdf.id}/parse`);
  assert.equal(parse.statusCode, 400);
  assert.equal(parse.json().error.message, '该格式暂不支持解析');
  await authed('DELETE', `/api/attachments/${pdf.id}`);
});

test('候选人列表与详情返回 attachment_count', async () => {
  const list = await authed('GET', `/api/candidates?page=1&pageSize=20`);
  assert.equal(list.statusCode, 200);
  const row = list.json().items.find((c: any) => c.id === candidateId);
  assert.equal(typeof row.attachment_count, 'number');
  assert.ok(row.attachment_count >= 1);
  const detail = await authed('GET', `/api/candidates/${candidateId}`);
  assert.equal(detail.statusCode, 200);
  assert.equal(detail.json().candidate.attachment_count, row.attachment_count);
});

test('DELETE /api/attachments/:id：删除行与磁盘文件', async () => {
  const list = await authed('GET', `/api/candidates/${candidateId}/attachments`);
  const item = list.json().items.find((i: any) => i.file_name === '张三-简历.txt');
  const row = await db.one(`SELECT storage_path FROM candidate_attachments WHERE id=$1`, [item.id]);
  const abs = path.join(ROOT_DIR, row.storage_path);
  assert.ok(fs.existsSync(abs));
  const res = await authed('DELETE', `/api/attachments/${item.id}`);
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().ok, true);
  assert.equal(fs.existsSync(abs), false, '磁盘文件应被删除');
  const after = await db.one(`SELECT id FROM candidate_attachments WHERE id=$1`, [item.id]);
  assert.equal(after, null);
});

test('未授权访问附件接口返回 401', async () => {
  const res = await app.inject({ method: 'GET', url: `/api/candidates/${candidateId}/attachments` });
  assert.equal(res.statusCode, 401);
});

test('无请求体的接口容忍空的 JSON body（content-type: application/json）', async () => {
  const up = await app.inject({
    method: 'POST', url: `/api/candidates/${candidateId}/attachments`,
    headers: AUTH,
    payload: { file_name: '空体.txt', data_base64: Buffer.from(RESUME_TEXT, 'utf8').toString('base64') },
  });
  assert.equal(up.statusCode, 200);
  const id = up.json().id;
  const parse = await app.inject({
    method: 'POST', url: `/api/candidates/${candidateId}/attachments/${id}/parse`,
    headers: { ...AUTH, 'content-type': 'application/json' },
  });
  assert.equal(parse.statusCode, 200, parse.body);
  assert.ok(parse.json().summary.includes('张三'));
  const del = await app.inject({
    method: 'DELETE', url: `/api/attachments/${id}`,
    headers: { ...AUTH, 'content-type': 'application/json' },
  });
  assert.equal(del.statusCode, 200, del.body);
  assert.equal(del.json().ok, true);
});
