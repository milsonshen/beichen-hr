import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Plus, Pencil, Trash2, Search, Tags as TagsIcon, Users, Tag as TagIcon, ChevronRight, RotateCcw, ListChecks, XCircle, Send, Layers,
} from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import {
  PageHeader, Button, IconButton, Card, Badge, Modal, Field, Input, Select, Textarea, Spinner, ErrorState, EmptyState, Pagination, useToast, Avatar,
} from '../ui';
import { SOURCE, STAGE_MAP } from '../constants';

const PAGE_SIZE = 12;
const PRESET_COLORS = ['#4f46e5', '#0891b2', '#059669', '#d97706', '#dc2626', '#7c3aed', '#db2777', '#2563eb'];
const CATEGORY_LABEL: Record<string, string> = { skill: '技能', source: '来源', level: '层级', custom: '自定义' };
const BULK_STAGES = [
  { key: 'applied', label: '已投递' },
  { key: 'screening', label: '筛选中' },
  { key: 'interview', label: '面试中' },
  { key: 'offer', label: 'Offer 中' },
];

interface TagItem {
  id: string;
  name: string;
  color: string;
  category: string;
  description: string | null;
  candidate_count: number;
  created_at: string;
}
interface CandidateRow {
  id: string;
  name: string;
  current_title: string | null;
  current_company: string | null;
  years_experience: number | null;
  education: string | null;
  source: string | null;
  expected_salary: number | null;
  location: string | null;
  avatar_color: string | null;
  tags: string[];
  stage: string | null;
}
interface BulkResult {
  total: number;
  succeeded: number;
  failed: Array<{ candidate_id: string; name: string; message: string }>;
}

const EMPTY_FORM = { name: '', color: PRESET_COLORS[0], category: 'custom', description: '' };

export default function CandidateTags() {
  const toast = useToast();
  const nav = useNavigate();
  const { can } = useAuth();
  const writable = can('recruiting:write');

  const [tags, setTags] = useState<TagItem[]>([]);
  const [tagsLoading, setTagsLoading] = useState(true);
  const [tagsError, setTagsError] = useState('');

  const [activeId, setActiveId] = useState<string>('');
  const [rows, setRows] = useState<CandidateRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState('');

  const [selected, setSelected] = useState<Set<string>>(new Set());

  // 标签表单
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<TagItem | null>(null);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState<TagItem | null>(null);

  // 批量操作
  const [tagTarget, setTagTarget] = useState('');
  const [stageTarget, setStageTarget] = useState('');
  const [reqTarget, setReqTarget] = useState('');
  const [reqs, setReqs] = useState<any[]>([]);
  const [bulkRunning, setBulkRunning] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [failOpen, setFailOpen] = useState(false);
  const [failRows, setFailRows] = useState<BulkResult['failed']>([]);

  const activeTag = useMemo(() => tags.find((t) => t.id === activeId) || null, [tags, activeId]);

  /* ---------------------------------------------- 数据加载 ---------------------------------------------- */
  const loadTags = useCallback(async (keepActive?: string) => {
    setTagsLoading(true); setTagsError('');
    try {
      const r = await api('/api/candidate-tags');
      const items: TagItem[] = r.items || [];
      setTags(items);
      const stillThere = keepActive && items.some((t) => t.id === keepActive);
      setActiveId((prev) => (stillThere ? keepActive! : (items[0]?.id || '')));
    } catch (e: any) {
      setTagsError(e?.message || '加载标签失败');
    } finally {
      setTagsLoading(false);
    }
  }, []);

  useEffect(() => { loadTags(); }, [loadTags]);

  useEffect(() => {
    api('/api/requisitions', { query: { pageSize: 100 } })
      .then((r) => setReqs(r.items || []))
      .catch(() => setReqs([]));
  }, []);

  const loadRows = useCallback(async () => {
    if (!activeId) { setRows([]); setTotal(0); return; }
    setListLoading(true); setListError('');
    try {
      const r = await api(`/api/candidate-tags/${activeId}/candidates`, { query: { page, pageSize: PAGE_SIZE, q: q || undefined } });
      setRows(r.items || []);
      setTotal(r.total || 0);
    } catch (e: any) {
      setListError(e?.message || '加载候选人失败');
      setRows([]);
      setTotal(0);
    } finally {
      setListLoading(false);
    }
  }, [activeId, page, q]);

  useEffect(() => { loadRows(); }, [loadRows]);
  useEffect(() => { setPage(1); }, [activeId, q]);
  useEffect(() => { setSelected(new Set()); }, [activeId, page]);

  /* ---------------------------------------------- 标签增删改 ---------------------------------------------- */
  function openCreate() { setEditing(null); setForm({ ...EMPTY_FORM }); setFormOpen(true); }
  function openEdit(t: TagItem) {
    setEditing(t);
    setForm({ name: t.name, color: t.color || PRESET_COLORS[0], category: t.category || 'custom', description: t.description || '' });
    setFormOpen(true);
  }
  function setF(k: string, v: any) { setForm((p: any) => ({ ...p, [k]: v })); }

  async function saveTag() {
    const name = form.name.trim();
    if (!name) { toast.error('请填写标签名称'); return; }
    if (name.length > 20) { toast.error('标签名称不能超过 20 个字'); return; }
    setSaving(true);
    try {
      const body = { name, color: form.color, category: form.category, description: form.description.trim() || null };
      if (editing) {
        await api(`/api/candidate-tags/${editing.id}`, { method: 'PATCH', body });
        toast.success('标签已更新');
        await loadTags(editing.id);
      } else {
        const r = await api('/api/candidate-tags', { method: 'POST', body });
        toast.success(`标签「${r.name}」已创建`);
        await loadTags(r.id);
      }
      setFormOpen(false);
    } catch (e: any) {
      toast.error(e?.message || '保存失败');
    } finally {
      setSaving(false);
    }
  }

  async function deleteTag() {
    if (!confirmDel) return;
    try {
      const r = await api(`/api/candidate-tags/${confirmDel.id}`, { method: 'DELETE' });
      toast.success(`标签「${confirmDel.name}」已删除${r?.affected ? `，同时移除 ${r.affected} 位候选人的该标签` : ''}`);
      setConfirmDel(null);
      await loadTags();
    } catch (e: any) {
      toast.error(e?.message || '删除失败');
      setConfirmDel(null);
    }
  }

  /* ---------------------------------------------- 批量操作 ---------------------------------------------- */
  const selectedIds = useMemo(() => Array.from(selected), [selected]);

  function toggleRow(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  function toggleAll() {
    setSelected((prev) => (prev.size === rows.length ? new Set() : new Set(rows.map((r) => r.id))));
  }

  async function runBulk(action: string, extra: Record<string, any> = {}) {
    if (!selectedIds.length) { toast.error('请先勾选候选人'); return; }
    setBulkRunning(true);
    try {
      const r: BulkResult = await api('/api/candidates/bulk', {
        method: 'POST',
        body: { candidate_ids: selectedIds, action, ...extra },
      });
      const failed = r.failed || [];
      setFailRows(failed);
      if (failed.length) setFailOpen(true);
      toast.success(`成功 ${r.succeeded} 条，失败 ${failed.length} 条`);
      setSelected(new Set());
      await loadTags(activeId);
      await loadRows();
    } catch (e: any) {
      toast.error(e?.message || '批量操作失败');
    } finally {
      setBulkRunning(false);
    }
  }

  async function bulkTag() {
    if (!tagTarget) { toast.error('请选择要添加的标签'); return; }
    await runBulk('tag', { tag: tagTarget });
  }
  async function bulkUntag() {
    if (!tagTarget) { toast.error('请选择要移除的标签'); return; }
    await runBulk('untag', { tag: tagTarget });
  }
  async function bulkStage() {
    if (!stageTarget) { toast.error('请选择目标阶段'); return; }
    await runBulk('stage', { stage: stageTarget });
  }
  async function bulkAssign() {
    if (!reqTarget) { toast.error('请选择招聘需求'); return; }
    await runBulk('assign_requisition', { requisition_id: reqTarget });
  }
  async function bulkReject() {
    const reason = rejectReason.trim();
    if (!reason) { toast.error('请填写淘汰原因'); return; }
    await runBulk('reject', { reason });
    setRejectOpen(false);
    setRejectReason('');
  }

  /* ---------------------------------------------- 渲染 ---------------------------------------------- */
  return (
    <div className="page">
      <PageHeader
        eyebrow="TALENT POOL"
        title="标签与批量"
        desc="用标签沉淀候选人画像，再在批量工作台里一次完成打标签、推进阶段与淘汰，把重复操作压缩成一次点击。"
        actions={writable ? <Button variant="primary" icon={<Plus size={16} />} onClick={openCreate}>新建标签</Button> : undefined}
      />

      <div style={{ display: 'grid', gridTemplateColumns: '320px minmax(0, 1fr)', gap: 16, alignItems: 'start' }}>
        {/* ============ 左栏：标签管理 ============ */}
        <Card className="list-card">
          <div className="row-between" style={{ padding: '14px 16px 12px', borderBottom: '1px solid var(--line-2)' }}>
            <div className="panel-title" style={{ margin: 0 }}><TagsIcon size={15} color="#6366f1" /> 标签库 <span className="badge badge-gray">{tags.length}</span></div>
            {writable && <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={openCreate}>新建</Button>}
          </div>
          {tagsLoading ? <Spinner label="加载标签…" /> : tagsError ? <ErrorState message={tagsError} onRetry={() => loadTags()} /> : tags.length === 0 ? (
            <EmptyState title="暂无标签" desc="创建第一个标签，用来给候选人分组。" icon={<TagIcon size={24} />}
              action={writable ? <Button variant="primary" icon={<Plus size={15} />} onClick={openCreate}>新建标签</Button> : undefined} />
          ) : (
            <div style={{ padding: 8 }}>
              {tags.map((t) => {
                const on = t.id === activeId;
                return (
                  <div
                    key={t.id}
                    onClick={() => setActiveId(t.id)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10, padding: '10px 10px', borderRadius: 11,
                      cursor: 'pointer', background: on ? '#eef2ff' : 'transparent', border: `1px solid ${on ? '#c7d2fe' : 'transparent'}`,
                    }}
                  >
                    <span style={{ width: 10, height: 10, borderRadius: 999, background: t.color || '#4f46e5', flexShrink: 0 }} />
                    <div className="grow" style={{ minWidth: 0 }}>
                      <div className="text-sm strong" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.name}</div>
                      <div className="text-xs muted mt-4">
                        <Users size={11} style={{ verticalAlign: -1 }} /> {t.candidate_count ?? 0} 人
                        <span className="dot-sep">·</span>
                        {CATEGORY_LABEL[t.category] || t.category}
                      </div>
                    </div>
                    {writable && (
                      <div className="row gap-4" onClick={(e) => e.stopPropagation()}>
                        <IconButton title="编辑" onClick={() => openEdit(t)}><Pencil size={14} /></IconButton>
                        <IconButton className="danger" title="删除" onClick={() => setConfirmDel(t)}><Trash2 size={14} /></IconButton>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        {/* ============ 右栏：候选人 + 批量工作台 ============ */}
        <div style={{ minWidth: 0 }}>
          {!activeTag ? (
            <Card><EmptyState title="请选择左侧标签" desc="选中一个标签后，这里会列出带有该标签的候选人，并支持批量操作。" icon={<Layers size={26} />} /></Card>
          ) : (
            <>
              <div className="filters">
                <div className="search-box">
                  <Search size={15} />
                  <Input placeholder={`在「${activeTag.name}」中搜索姓名、公司、职位…`} value={q} onChange={(e) => setQ(e.target.value)} />
                </div>
                {q && <Button variant="ghost" icon={<RotateCcw size={14} />} onClick={() => setQ('')}>重置</Button>}
                <div className="grow" />
                <span className="text-sm muted" style={{ alignSelf: 'center' }}>
                  共 <b style={{ color: 'var(--ink)' }}>{total}</b> 位候选人
                </span>
              </div>

              {writable && (
                <div className="bulk-bar" style={{ flexWrap: 'wrap', rowGap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <ListChecks size={15} />
                    <span className="strong">已选 {selected.size} 人</span>
                    <span style={{ fontSize: 11.5, color: 'var(--text-3, #94a3b8)' }}>（每次批量操作完成后会清空勾选，需重新选择）</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <Select value={tagTarget} onChange={(e) => setTagTarget(e.target.value)} style={{ width: 140, height: 30, fontSize: 12.5 }}>
                      <option value="">选择标签…</option>
                      {tags.map((t) => <option key={t.id} value={t.name}>{t.name}</option>)}
                    </Select>
                    <Button size="sm" loading={bulkRunning} onClick={bulkTag}>批量打标签</Button>
                    <Button size="sm" loading={bulkRunning} onClick={bulkUntag}>批量移除标签</Button>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <Select value={stageTarget} onChange={(e) => setStageTarget(e.target.value)} style={{ width: 130, height: 30, fontSize: 12.5 }}>
                      <option value="">推进到…</option>
                      {BULK_STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                    </Select>
                    <Button size="sm" loading={bulkRunning} onClick={bulkStage}>批量推进阶段</Button>
                    <Button size="sm" variant="danger" icon={<XCircle size={13} />} disabled={bulkRunning} onClick={() => setRejectOpen(true)}>批量淘汰</Button>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <Select value={reqTarget} onChange={(e) => setReqTarget(e.target.value)} style={{ width: 170, height: 30, fontSize: 12.5 }}>
                      <option value="">投递到需求…</option>
                      {reqs.map((r: any) => <option key={r.id} value={r.id}>{r.req_no} {r.title}</option>)}
                    </Select>
                    <Button size="sm" loading={bulkRunning} icon={<Send size={13} />} onClick={bulkAssign}>批量投递</Button>
                  </div>
                </div>
              )}

              <Card>
                {listLoading ? <Spinner label="正在加载候选人…" /> : listError ? <ErrorState message={listError} onRetry={loadRows} /> : rows.length === 0 ? (
                  <EmptyState title="该标签下暂无候选人" desc={q ? '换个关键词试试' : '可以用上方的批量操作条给候选人打上这个标签。'} icon={<Users size={26} />} />
                ) : (
                  <>
                    <div className="table-wrap">
                      <table className="table">
                        <thead>
                          <tr>
                            <th style={{ width: 40 }}>
                              <input type="checkbox" checked={selected.size > 0 && selected.size === rows.length} onChange={toggleAll} aria-label="全选" />
                            </th>
                            <th>候选人</th>
                            <th>当前职位 / 公司</th>
                            <th>经验 / 学历</th>
                            <th>标签</th>
                            <th>期望月薪</th>
                            <th>应聘阶段</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((it) => (
                            <tr key={it.id} className={selected.has(it.id) ? 'clickable' : ''} style={selected.has(it.id) ? { background: '#f7f8ff' } : undefined}>
                              <td>
                                <input type="checkbox" checked={selected.has(it.id)} onChange={() => toggleRow(it.id)} aria-label={`选择 ${it.name}`} />
                              </td>
                              <td>
                                <div className="user-cell">
                                  <Avatar name={it.name} color={it.avatar_color} size={34} />
                                  <div>
                                    <div className="cell-main">{it.name}</div>
                                    <div className="cell-sub">{it.location || '—'}<span className="dot-sep">·</span>{SOURCE[it.source || ''] || it.source || '—'}</div>
                                  </div>
                                </div>
                              </td>
                              <td>
                                <div className="cell-main" style={{ fontWeight: 500 }}>{it.current_title || '—'}</div>
                                <div className="cell-sub">{it.current_company || '—'}</div>
                              </td>
                              <td>
                                <div className="cell-main" style={{ fontWeight: 500 }}>{it.years_experience ?? '—'} 年经验</div>
                                <div className="cell-sub">{it.education || '—'}</div>
                              </td>
                              <td style={{ maxWidth: 190 }}>
                                <div className="chips">
                                  {(it.tags || []).slice(0, 3).map((t: string) => <span key={t} className="tag">{t}</span>)}
                                  {(it.tags || []).length > 3 && <span className="tag">+{it.tags.length - 3}</span>}
                                  {!(it.tags || []).length && <span className="muted">—</span>}
                                </div>
                              </td>
                              <td style={{ whiteSpace: 'nowrap' }}>{it.expected_salary ? `¥${Math.round(it.expected_salary / 1000)}K/月` : '面议'}</td>
                              <td style={{ whiteSpace: 'nowrap' }}>
                                {it.stage
                                  ? <Badge tone={(STAGE_MAP[it.stage] || {}).tone || 'gray'}>{(STAGE_MAP[it.stage] || {}).label || it.stage}</Badge>
                                  : <span className="muted">无进行中申请</span>}
                              </td>
                              <td className="td-right">
                                <Button size="sm" variant="ghost" icon={<ChevronRight size={14} />} onClick={() => nav(`/candidates?q=${encodeURIComponent(it.name)}`)}>档案</Button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div style={{ padding: '0 16px 12px' }}>
                      <Pagination page={page} pageSize={PAGE_SIZE} total={total} onChange={setPage} />
                    </div>
                  </>
                )}
              </Card>
            </>
          )}
        </div>
      </div>

      {/* ============ 新建 / 编辑标签 ============ */}
      <Modal open={formOpen} onClose={() => !saving && setFormOpen(false)} title={editing ? '编辑标签' : '新建标签'} subtitle="标签用于候选人分组；同一租户内名称唯一。" width={560}
        footer={<><Button onClick={() => setFormOpen(false)} disabled={saving}>取消</Button><Button variant="primary" loading={saving} onClick={saveTag}>{editing ? '保存修改' : '创建标签'}</Button></>}>
        <div className="form-grid">
          <Field label="标签名称" required hint="不超过 20 个字">
            <Input value={form.name} onChange={(e) => setF('name', e.target.value)} placeholder="如：高潜人才" maxLength={20} />
          </Field>
          <Field label="分类">
            <Select value={form.category} onChange={(e) => setF('category', e.target.value)}>
              {Object.entries(CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </Field>
          <Field label="颜色" className="col-span-2">
            <div className="row wrap gap-8">
              {PRESET_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setF('color', c)}
                  aria-label={`选择颜色 ${c}`}
                  style={{
                    width: 28, height: 28, borderRadius: 9, background: c, cursor: 'pointer',
                    border: form.color === c ? '2px solid var(--ink)' : '1px solid var(--line)',
                    boxShadow: form.color === c ? '0 0 0 2px #fff inset' : 'none',
                  }}
                />
              ))}
              <Input value={form.color} onChange={(e) => setF('color', e.target.value)} style={{ width: 120 }} placeholder="#4f46e5" />
            </div>
          </Field>
          <Field label="描述" className="col-span-2" hint="说明这个标签的判定标准，便于团队统一口径。">
            <Textarea rows={3} value={form.description} onChange={(e) => setF('description', e.target.value)} placeholder="如：面试评估 5 分及以上，需重点跟进" />
          </Field>
        </div>
      </Modal>

      {/* ============ 删除确认 ============ */}
      <Modal open={!!confirmDel} onClose={() => setConfirmDel(null)} title="删除标签" width={440}
        footer={<><Button onClick={() => setConfirmDel(null)}>取消</Button><Button variant="danger" onClick={deleteTag}>删除标签</Button></>}>
        <div className="note-box amber">
          确定删除标签「{confirmDel?.name}」吗？删除后将从所有候选人的标签中移除该标签，操作不可恢复。
        </div>
      </Modal>

      {/* ============ 批量淘汰 ============ */}
      <Modal open={rejectOpen} onClose={() => setRejectOpen(false)} title="批量淘汰" subtitle={`将对已选的 ${selected.size} 位候选人生效`} width={480}
        footer={<><Button onClick={() => setRejectOpen(false)}>取消</Button><Button variant="danger" onClick={bulkReject}>确认淘汰</Button></>}>
        <Field label="淘汰原因" required hint="原因会写入应聘流转记录，便于复盘。">
          <Textarea rows={4} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="如：技能与岗位不匹配 / 薪资预期超出预算" />
        </Field>
      </Modal>

      {/* ============ 失败明细 ============ */}
      <Modal open={failOpen} onClose={() => setFailOpen(false)} title="批量操作失败明细" subtitle={`共 ${failRows.length} 条未生效`} width={520}
        footer={<Button variant="primary" onClick={() => setFailOpen(false)}>知道了</Button>}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {failRows.map((f, i) => (
            <div key={`${f.candidate_id}-${i}`} className="note-box red row-between">
              <span className="strong">{f.name || '（已删除的候选人）'}</span>
              <span>{f.message}</span>
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
}
