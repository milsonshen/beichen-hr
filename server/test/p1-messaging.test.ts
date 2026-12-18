import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_PERMISSIONS, ROLE_SEEDS, hasPermission } from '../src/lib/permissions.js';
import {
  MESSAGE_CHANNELS,
  MESSAGE_CATEGORIES,
  MESSAGE_TARGET_TYPES,
  messageSendSchema,
  messageListQuerySchema,
} from '../src/modules/messaging.js';

const UUID = '3f1c1b0e-2a1d-4d5e-8f90-0a1b2c3d4e5f';

test('权限位：message:read / message:write 已登记且不重复', () => {
  assert.equal(ALL_PERMISSIONS.includes('message:read'), true);
  assert.equal(ALL_PERMISSIONS.includes('message:write'), true);
  assert.equal(ALL_PERMISSIONS.length, new Set(ALL_PERMISSIONS).size);
});

test('角色矩阵：hr_admin / recruiter 拥有消息权限，manager / employee 不拥有', () => {
  const perms = (code: string) => new Set(ROLE_SEEDS.find((r) => r.code === code)!.permissions);
  const hrAdmin = perms('hr_admin');
  const recruiter = perms('recruiter');
  const manager = perms('manager');
  const employee = perms('employee');

  assert.equal(hasPermission(hrAdmin, 'message:read'), true);
  assert.equal(hasPermission(hrAdmin, 'message:write'), true);
  assert.equal(hasPermission(recruiter, 'message:read'), true);
  assert.equal(hasPermission(recruiter, 'message:write'), true);
  assert.equal(hasPermission(manager, 'message:read'), false);
  assert.equal(hasPermission(manager, 'message:write'), false);
  assert.equal(hasPermission(employee, 'message:read'), false);
  assert.equal(hasPermission(employee, 'message:write'), false);
  // super_admin 为通配符，自动拥有
  assert.equal(hasPermission(new Set(['*']), 'message:read'), true);
});

test('消息常量：渠道 / 分类 / 目标类型与契约一致', () => {
  assert.deepEqual([...MESSAGE_CHANNELS], ['internal', 'email', 'sms', 'wecom']);
  assert.deepEqual([...MESSAGE_CATEGORIES], ['interview', 'offer', 'onboarding', 'requisition', 'other']);
  assert.deepEqual([...MESSAGE_TARGET_TYPES], ['candidate', 'employee', 'user']);
});

test('群发参数校验：合法载荷通过，非法渠道 / 目标类型 / UUID / 长度被拒绝', () => {
  const ok = {
    channel: 'internal',
    category: 'interview',
    subject: '面试邀约',
    body: '请于本周五 10:00 到访公司参加面试',
    target_type: 'candidate',
    target_ids: [UUID],
  };
  assert.equal(messageSendSchema.safeParse(ok).success, true);
  assert.equal(messageSendSchema.safeParse({ ...ok, channel: 'wechat' }).success, false);
  assert.equal(messageSendSchema.safeParse({ ...ok, target_type: 'robot' }).success, false);
  assert.equal(messageSendSchema.safeParse({ ...ok, target_ids: [] }).success, false);
  assert.equal(messageSendSchema.safeParse({ ...ok, target_ids: ['not-a-uuid'] }).success, false);
  assert.equal(messageSendSchema.safeParse({ ...ok, subject: 'x'.repeat(121) }).success, false);
  assert.equal(messageSendSchema.safeParse({ ...ok, body: 'x'.repeat(2001) }).success, false);
  assert.equal(messageSendSchema.safeParse({ ...ok, category: 'c'.repeat(41) }).success, false);
  assert.equal(messageSendSchema.safeParse({ ...ok, subject: '   ' }).success, false);
  // 分类允许自由文本（限长 40）
  assert.equal(messageSendSchema.safeParse({ ...ok, category: '自定义分类' }).success, true);
});

test('列表查询校验：空串视为未传，非法枚举与越界分页被拒绝', () => {
  const parsed = messageListQuerySchema.parse({
    page: '2',
    pageSize: '15',
    channel: '',
    status: '',
    category: '',
    q: '',
  });
  assert.equal(parsed.page, 2);
  assert.equal(parsed.pageSize, 15);
  assert.equal(parsed.channel, undefined);
  assert.equal(parsed.status, undefined);
  assert.equal(parsed.category, undefined);
  assert.equal(parsed.q, undefined);

  assert.equal(messageListQuerySchema.safeParse({ channel: 'wechat' }).success, false);
  assert.equal(messageListQuerySchema.safeParse({ status: 'unknown' }).success, false);
  assert.equal(messageListQuerySchema.safeParse({ page: '0' }).success, false);
  assert.equal(messageListQuerySchema.safeParse({ pageSize: '500' }).success, false);
  assert.equal(messageListQuerySchema.safeParse({ channel: 'email', q: '面试' }).success, true);
});
