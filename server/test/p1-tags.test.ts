import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  toTagList, mergeTag, removeTag, assertTagNameUnique, validateBulkAction,
  createTagSchema, updateTagSchema, bulkSchema, BULK_STAGES, TAG_CATEGORIES,
} from '../src/modules/candidateTags.js';

/* ------------------------------------------------------------------ jsonb 标签数组工具 */

test('toTagList：兼容 jsonb 数组 / JSON 字符串 / 空值', () => {
  assert.deepEqual(toTagList(['大厂背景', '内推']), ['大厂背景', '内推']);
  assert.deepEqual(toTagList('["大厂背景","内推"]'), ['大厂背景', '内推']);
  assert.deepEqual(toTagList('[]'), []);
  assert.deepEqual(toTagList(null), []);
  assert.deepEqual(toTagList(undefined), []);
  assert.deepEqual(toTagList('不是 JSON'), []);
  assert.deepEqual(toTagList([1, 2]), ['1', '2']);
});

test('mergeTag：标签去重，已存在不重复追加', () => {
  assert.deepEqual(mergeTag(['大厂背景'], '内推'), ['大厂背景', '内推']);
  assert.deepEqual(mergeTag(['大厂背景'], '大厂背景'), ['大厂背景']);
  assert.deepEqual(mergeTag(['大厂背景', '大厂背景'], '内推'), ['大厂背景', '内推']);
  assert.deepEqual(mergeTag([], '硕士'), ['硕士']);
  assert.deepEqual(mergeTag('["大厂背景"]', '大厂背景'), ['大厂背景']);
});

test('removeTag：移除指定标签并保留其余顺序', () => {
  assert.deepEqual(removeTag(['大厂背景', '内推', '硕士'], '内推'), ['大厂背景', '硕士']);
  assert.deepEqual(removeTag(['大厂背景'], '不存在'), ['大厂背景']);
  assert.deepEqual(removeTag(['大厂背景', '内推'], '大厂背景'), ['内推']);
  assert.deepEqual(removeTag([], '大厂背景'), []);
});

/* ------------------------------------------------------------------ 标签重名冲突 */

test('assertTagNameUnique：租户内重名抛 409 冲突', () => {
  const rows = [{ id: 't1', name: '大厂背景' }, { id: 't2', name: '内推' }];
  assert.throws(
    () => assertTagNameUnique(rows, '大厂背景'),
    (e: any) => e.status === 409 && e.message === '标签名称已存在',
  );
  assert.doesNotThrow(() => assertTagNameUnique(rows, '硕士'));
  // 编辑自身同名不算冲突
  assert.doesNotThrow(() => assertTagNameUnique(rows, '大厂背景', 't1'));
  assert.throws(
    () => assertTagNameUnique(rows, '大厂背景', 't2'),
    (e: any) => e.status === 409,
  );
});

/* ------------------------------------------------------------------ 批量操作参数校验 */

test('validateBulkAction：tag / untag 必须带标签名', () => {
  assert.doesNotThrow(() => validateBulkAction({ action: 'tag', tag: '硕士' }));
  assert.doesNotThrow(() => validateBulkAction({ action: 'untag', tag: '硕士' }));
  assert.throws(() => validateBulkAction({ action: 'tag' }), (e: any) => e.status === 400 && /标签/.test(e.message));
  assert.throws(() => validateBulkAction({ action: 'untag', tag: '   ' }), (e: any) => e.status === 400);
  assert.throws(() => validateBulkAction({ action: 'tag', tag: 'x'.repeat(21) }), (e: any) => e.status === 400);
});

test('validateBulkAction：stage 只允许 applied/screening/interview/offer', () => {
  for (const s of BULK_STAGES) assert.doesNotThrow(() => validateBulkAction({ action: 'stage', stage: s }));
  assert.throws(() => validateBulkAction({ action: 'stage' }), (e: any) => e.status === 400);
  assert.throws(
    () => validateBulkAction({ action: 'stage', stage: 'hired' }),
    (e: any) => e.status === 400 && /不能通过批量操作直接置入/.test(e.message),
  );
  assert.throws(
    () => validateBulkAction({ action: 'stage', stage: 'rejected' }),
    (e: any) => e.status === 400 && /淘汰或录用流程/.test(e.message),
  );
  assert.throws(
    () => validateBulkAction({ action: 'stage', stage: 'withdrawn' }),
    (e: any) => e.status === 400,
  );
  assert.throws(() => validateBulkAction({ action: 'stage', stage: 'unknown' }), (e: any) => e.status === 400);
});

test('validateBulkAction：reject 需原因，assign_requisition 需需求 ID', () => {
  assert.doesNotThrow(() => validateBulkAction({ action: 'reject', reason: '技能不匹配' }));
  assert.throws(() => validateBulkAction({ action: 'reject' }), (e: any) => e.status === 400 && /淘汰原因/.test(e.message));
  assert.doesNotThrow(() => validateBulkAction({ action: 'assign_requisition', requisition_id: 'req-1' }));
  assert.throws(() => validateBulkAction({ action: 'assign_requisition' }), (e: any) => e.status === 400);
});

/* ------------------------------------------------------------------ Zod schema */

test('createTagSchema：名称去空格、非空、长度 ≤ 20，分类枚举', () => {
  const ok = createTagSchema.parse({ name: '  高潜人才  ', color: '#4f46e5', category: 'skill' });
  assert.equal(ok.name, '高潜人才');
  assert.equal(createTagSchema.safeParse({ name: '   ' }).success, false);
  assert.equal(createTagSchema.safeParse({ name: '' }).success, false);
  assert.equal(createTagSchema.safeParse({ name: 'x'.repeat(21) }).success, false);
  assert.equal(createTagSchema.safeParse({ name: 'x'.repeat(20) }).success, true);
  assert.equal(createTagSchema.safeParse({ name: '标签', category: 'unknown' }).success, false);
  for (const c of TAG_CATEGORIES) assert.equal(createTagSchema.safeParse({ name: '标签', category: c }).success, true);
  assert.equal(createTagSchema.safeParse({ name: '标签', color: 'red' }).success, false);
  assert.equal(createTagSchema.safeParse({ name: '标签', description: 'x'.repeat(201) }).success, false);
  // 全部可选
  assert.equal(createTagSchema.safeParse({ name: '标签' }).success, true);
  assert.equal(updateTagSchema.safeParse({}).success, true);
});

test('bulkSchema：候选人 ID 必须是非空 UUID 数组，action 受限', () => {
  const uuid = '11111111-1111-4111-8111-111111111111';
  assert.equal(bulkSchema.safeParse({ candidate_ids: [uuid], action: 'tag', tag: '硕士' }).success, true);
  assert.equal(bulkSchema.safeParse({ candidate_ids: [], action: 'tag' }).success, false);
  assert.equal(bulkSchema.safeParse({ candidate_ids: ['not-a-uuid'], action: 'tag' }).success, false);
  assert.equal(bulkSchema.safeParse({ candidate_ids: [uuid], action: 'unknown' }).success, false);
  assert.equal(bulkSchema.safeParse({ candidate_ids: [uuid] }).success, false);
  assert.equal(bulkSchema.safeParse({ candidate_ids: [uuid], action: 'stage', stage: 'offer' }).success, true);
  assert.equal(bulkSchema.safeParse({ candidate_ids: [uuid], action: 'assign_requisition', requisition_id: 'bad' }).success, false);
});
