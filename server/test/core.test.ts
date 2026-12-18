import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, toDateOnly, isDateStr } from '../src/lib/util.js';
import { hashPassword, verifyPassword, newToken, hashToken } from '../src/lib/password.js';
import { hasPermission, ROLE_SEEDS } from '../src/lib/permissions.js';
import { stepsSchema, whenSchema } from '../src/lib/workflow.js';

test('addDays：支持 YYYY-MM-DD 字符串与 PGlite 返回的 Date 对象', () => {
  assert.equal(addDays('2027-01-05', -3), '2027-01-02');
  assert.equal(addDays('2027-01-05', 3), '2027-01-08');
  assert.equal(addDays(new Date('2027-02-01T00:00:00.000Z'), -3), '2027-01-29');
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2027-02-28', 1), '2027-03-01');
});

test('addDays：非法日期显式抛错，不产生 Invalid Date', () => {
  assert.throws(() => addDays('not-a-date', 1), /无效日期/);
  assert.throws(() => addDays(null, 1), /无效日期/);
});

test('toDateOnly / isDateStr', () => {
  assert.equal(toDateOnly(new Date('2027-02-01T00:00:00.000Z')), '2027-02-01');
  assert.equal(toDateOnly('2027-02-01T09:30:00.000Z'), '2027-02-01');
  assert.equal(toDateOnly(null), null);
  assert.equal(isDateStr('2027-02-01'), true);
  assert.equal(isDateStr('2027-2-1'), false);
});

test('密码哈希：随机盐、可验证、错误密码拒绝', () => {
  const a = hashPassword('demo1234');
  const b = hashPassword('demo1234');
  assert.notEqual(a, b);
  assert.equal(verifyPassword('demo1234', a), true);
  assert.equal(verifyPassword('wrong-pass', a), false);
  assert.equal(a.includes('demo1234'), false);
});

test('会话令牌：随机且只存哈希', () => {
  const t1 = newToken();
  const t2 = newToken();
  assert.notEqual(t1, t2);
  assert.equal(hashToken(t1), hashToken(t1));
  assert.notEqual(hashToken(t1), t1);
});

test('权限：通配符与角色矩阵', () => {
  assert.equal(hasPermission(new Set(['*']), 'role:write'), true);
  assert.equal(hasPermission(new Set(['employee:read']), 'employee:write'), false);
  const recruiter = ROLE_SEEDS.find((r) => r.code === 'recruiter')!;
  assert.equal(hasPermission(new Set(recruiter.permissions), 'recruiting:write'), true);
  assert.equal(hasPermission(new Set(recruiter.permissions), 'user:write'), false);
  assert.equal(ROLE_SEEDS.find((r) => r.code === 'manager')!.data_scope, 'org');
  assert.equal(ROLE_SEEDS.find((r) => r.code === 'employee')!.data_scope, 'self');
});

test('审批流定义校验：条件节点与步骤结构', () => {
  const parsed = stepsSchema.safeParse([
    { key: 'hiring_manager', name: '用人经理', approver: { type: 'manager' } },
    { key: 'hr_director', name: 'HR 负责人', approver: { type: 'role', value: 'hr_admin' } },
    { key: 'gm', name: '总经理', approver: { type: 'role', value: 'super_admin' }, when: { op: 'gte', field: 'annual_salary', value: 600000 } },
  ]);
  assert.equal(parsed.success, true);
  assert.equal(stepsSchema.safeParse([]).success, false);
  assert.equal(stepsSchema.safeParse([{ key: 'x', name: 'X', approver: { type: 'role' } }]).success, false);
  assert.equal(whenSchema.safeParse({ op: 'between', field: 'x', value: 1 }).success, false);
});
