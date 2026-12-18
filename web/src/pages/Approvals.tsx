import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CheckCircle2, XCircle, Clock, History, Workflow, Settings2, ArrowRightLeft, UserPlus, Search, ChevronRight, RotateCcw, Plus, Trash2, Pencil, ShieldCheck, Inbox, ExternalLink, GitBranch,
} from 'lucide-react';
import { api, fmtDateTime, timeAgo } from '../api';
import { useAuth } from '../auth';
import {
  PageHeader, Button, Card, Badge, Tabs, Modal, Drawer, Field, Input, Select, Textarea, Spinner, ErrorState, EmptyState, Pagination, useToast, Desc, Section, Avatar, Progress,
} from '../ui';
import { WF_STATUS, ROLE_CODE_LABEL } from '../constants';

const PAGE_SIZE = 10;
const TASK_TONE: Record<string, any> = { pending: 'amber', approved: 'green', rejected: 'red', cancelled: 'gray', skipped: 'gray', transferred: 'blue' };
const TASK_LABEL: Record<string, string> = { pending: '待处理', approved: '已通过', rejected: '已驳回', cancelled: '已取消', skipped: '已跳过', transferred: '已转交' };
const EVENT_LABEL: Record<string, string> = { submit: '提交审批', approve: '通过', reject: '驳回', transfer: '转交', add_sign: '加签', withdraw: '撤回', cancel: '取消', skip: '跳过', auto_approve: '自动通过' };
const APPROVER_TYPE: Record<string, string> = { manager: '直属上级 / 用人经理', role: '指定角色', user: '指定人员' };
const ENTITY_LABEL: Record<string, string> = { requisition: '招聘需求', offer: 'Offer', employee: '员工', onboarding: '入职' };
const PAYLOAD_LABEL: Record<string, string> = {
  offer_no: 'Offer 编号', annual_salary: '年薪（元）', candidate_name: '候选人', req_no: '需求编号', title: '职位', headcount: '招聘人数', priority: '优先级', org_name: '用人部门', salary_min: '薪资下限', salary_max: '薪资上限', employee_no: '工号', name: '姓名',
};

function payloadText(v: any): string {
  if (v == null || v === '') return '—';
  if (typeof v === 'number' && /salary|amount/i.test('')) return String(v);
  if (typeof v === 'object') return JSON.stringify(v);
  if (typeof v === 'boolean') return v ? '是' : '否';
  return String(v);
}

export default function Approvals() {
  const toast = useToast();
  const { user, can, refreshUnread } = useAuth();
  const [sp, setSp] = useSearchParams();
  const [tab, setTab] = useState(sp.get('tab') || 'todo');
  const [todo, setTodo] = useState<any>({ items: [], total: 0 });
  const [done, setDone] = useState<any>({ items: [], total: 0 });
  const [insts, setInsts] = useState<any>({ items: [], total: 0, counts: {} });
  const [defs, setDefs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [instPage, setInstPage] = useState(1);
  const [instQ, setInstQ] = useState('');
  const [instStatus, setInstStatus] = useState('');
  const [mine, setMine] = useState(false);

  const [detailId, setDetailId] = useState<string | null>(sp.get('instance'));
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState('');

  const [act, setAct] = useState<{ type: 'approve' | 'reject' | 'transfer' | 'addSign'; task: any } | null>(null);
  const [comment, setComment] = useState('');
  const [targetId, setTargetId] = useState('');
  const [users, setUsers] = useState<any[]>([]);
  const [usersErr, setUsersErr] = useState('');

  const [defOpen, setDefOpen] = useState(false);
  const [editingDef, setEditingDef] = useState<any>(null);
  const [defForm, setDefForm] = useState<any>({ code: '', name: '', description: '', is_active: true, steps: [] });
  const [defSaving, setDefSaving] = useState(false);
  const [confirm, setConfirm] = useState<{ title: string; desc: string; danger?: boolean; okText?: string; onOk: () => Promise<void> } | null>(null);

  const loadTodo = useCallback(async () => {
    try { setTodo(await api('/api/approvals/todo')); } catch (e: any) { /* 无审批权限的角色不展示待办 */ setTodo({ items: [], total: 0 }); }
  }, []);
  const loadDone = useCallback(async () => {
    try { setDone(await api('/api/approvals/done')); } catch { setDone({ items: [], total: 0 }); }
  }, []);
  const loadInsts = useCallback(async () => {
    try { setInsts(await api('/api/approvals/instances', { query: { status: instStatus, q: instQ, mine: mine ? '1' : '', page: instPage, pageSize: PAGE_SIZE } })); }
    catch (e: any) { toast.error(e?.message || '加载审批流程失败'); }
  }, [instStatus, instQ, mine, instPage, toast]);
  const loadDefs = useCallback(async () => {
    try { const r = await api('/api/workflow-definitions'); setDefs(r.items || []); } catch (e: any) { toast.error(e?.message || '加载流程定义失败'); }
  }, [toast]);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      if (tab === 'todo') await loadTodo();
      else if (tab === 'done') await loadDone();
      else if (tab === 'all') await loadInsts();
      else if (tab === 'defs') await loadDefs();
    } catch (e: any) { setError(e?.message || '加载失败'); } finally { setLoading(false); }
  }, [tab, loadTodo, loadDone, loadInsts, loadDefs]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (tab === 'todo') loadTodo(); if (tab === 'done') loadDone(); }, [tab, loadTodo, loadDone]);
  useEffect(() => { setInstPage(1); }, [instQ, instStatus, mine]);
  useEffect(() => { const t = setTimeout(() => { if (tab === 'all') loadInsts(); }, 250); return () => clearTimeout(t); }, [instQ]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    try { setDetail(await api(`/api/approvals/instances/${id}`)); }
    catch (e: any) { toast.error(e?.message || '加载审批详情失败'); }
    finally { setDetailLoading(false); }
  }, [toast]);
  function openDetail(id: string) { setDetailId(id); setDetail(null); loadDetail(id); }
  function closeDetail() {
    setDetailId(null); setDetail(null);
    if (sp.get('instance')) { sp.delete('instance'); setSp(sp, { replace: true }); }
  }
  useEffect(() => { if (detailId && !detail) loadDetail(detailId); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function refreshAfterAction(id?: string) {
    await Promise.all([loadTodo(), tab === 'done' ? loadDone() : Promise.resolve(), tab === 'all' ? loadInsts() : Promise.resolve(), id || detailId ? loadDetail((id || detailId)!) : Promise.resolve()]);
    refreshUnread();
  }

  async function quickApprove(t: any) {
    setBusy(t.task_id);
    try { await api(`/api/approvals/tasks/${t.task_id}/approve`, { method: 'POST', body: { comment: null } }); toast.success('已通过该审批'); await refreshAfterAction(t.instance_id); }
    catch (e: any) { toast.error(e?.message || '审批失败'); } finally { setBusy(''); }
  }

  async function openAction(type: 'approve' | 'reject' | 'transfer' | 'addSign', task: any) {
    setAct({ type, task }); setComment(''); setTargetId(''); setUsersErr('');
    if (type === 'transfer' || type === 'addSign') {
      try {
        const r = await api('/api/users', { query: { status: 'active', pageSize: 500 } });
        setUsers((r.items || []).filter((u: any) => u.id !== user?.id));
      } catch (e: any) { setUsersErr(e?.message || '无法加载用户列表，请联系管理员'); }
    }
  }

  async function submitAction() {
    if (!act) return;
    if (act.type === 'reject' && !comment.trim()) { toast.error('驳回时请填写审批意见'); return; }
    if ((act.type === 'transfer' || act.type === 'addSign') && !targetId) { toast.error(act.type === 'transfer' ? '请选择转交对象' : '请选择加签对象'); return; }
    setBusy(act.task.id);
    try {
      if (act.type === 'approve') await api(`/api/approvals/tasks/${act.task.id}/approve`, { method: 'POST', body: { comment: comment.trim() || null } });
      else if (act.type === 'reject') await api(`/api/approvals/tasks/${act.task.id}/reject`, { method: 'POST', body: { comment: comment.trim() } });
      else if (act.type === 'transfer') await api(`/api/approvals/tasks/${act.task.id}/transfer`, { method: 'POST', body: { target_user_id: targetId, comment: comment.trim() || null } });
      else await api(`/api/approvals/tasks/${act.task.id}/add-sign`, { method: 'POST', body: { target_user_id: targetId, comment: comment.trim() || null } });
      toast.success(act.type === 'approve' ? '审批已通过' : act.type === 'reject' ? '已驳回，流程已退回发起人' : act.type === 'transfer' ? '已转交审批' : '已加签，等待加签人审批');
      const instId = act.task.instance_id;
      setAct(null);
      await refreshAfterAction(instId);
    } catch (e: any) { toast.error(e?.message || '操作失败'); } finally { setBusy(''); }
  }

  async function withdraw(instId: string) {
    setBusy('withdraw');
    try { await api(`/api/approvals/instances/${instId}/withdraw`, { method: 'POST' }); toast.success('审批已撤回'); await refreshAfterAction(instId); }
    catch (e: any) { toast.error(e?.message || '撤回失败'); } finally { setBusy(''); }
  }

  /* ---------------- 流程定义编辑 ---------------- */
  function openDefEdit(d: any) {
    setEditingDef(d);
    setDefForm({ code: d.code, name: d.name, description: d.description || '', is_active: d.is_active, steps: (d.steps || []).map((s: any) => ({ key: s.key || '', name: s.name || '', approver_type: s.approver?.type || 'role', approver_value: s.approver?.value || '', when_field: s.when?.field || '', when_op: s.when?.op || 'eq', when_value: s.when?.value != null ? String(s.when.value) : '' })) });
    setDefOpen(true);
  }
  function newDef() {
    setEditingDef(null);
    setDefForm({ code: '', name: '', description: '', is_active: true, steps: [{ key: 'step1', name: '', approver_type: 'role', approver_value: '', when_field: '', when_op: 'eq', when_value: '' }] });
    setDefOpen(true);
  }
  function setStep(i: number, k: string, v: any) { setDefForm((p: any) => ({ ...p, steps: p.steps.map((s: any, idx: number) => idx === i ? { ...s, [k]: v } : s) })); }
  function addStep() { setDefForm((p: any) => ({ ...p, steps: [...p.steps, { key: `step${p.steps.length + 1}`, name: '', approver_type: 'role', approver_value: '', when_field: '', when_op: 'eq', when_value: '' }] })); }
  function removeStep(i: number) { setDefForm((p: any) => ({ ...p, steps: p.steps.filter((_: any, idx: number) => idx !== i) })); }

  async function saveDef() {
    if (!defForm.name.trim()) { toast.error('请填写流程名称'); return; }
    if (!defForm.steps.length) { toast.error('至少保留一个审批节点'); return; }
    const steps: any[] = [];
    for (let i = 0; i < defForm.steps.length; i++) {
      const s = defForm.steps[i];
      if (!s.name.trim()) { toast.error(`第 ${i + 1} 个节点请填写名称`); return; }
      const key = (s.key || `step${i + 1}`).trim().replace(/[^A-Za-z0-9_]/g, '_');
      const approver: any = { type: s.approver_type };
      if (s.approver_type !== 'manager') { if (!s.approver_value) { toast.error(`第 ${i + 1} 个节点请填写${s.approver_type === 'role' ? '角色编码' : '审批人'}`); return; } approver.value = s.approver_value.trim(); }
      const st: any = { key, name: s.name.trim(), approver };
      if (s.when_field && s.when_value !== '') { st.when = { op: s.when_op, field: s.when_field.trim(), value: /^-?\d+(\.\d+)?$/.test(s.when_value) ? Number(s.when_value) : s.when_value }; }
      steps.push(st);
    }
    setDefSaving(true);
    try {
      const body: any = { name: defForm.name.trim(), description: defForm.description || null, steps, is_active: defForm.is_active };
      if (editingDef) { await api(`/api/workflow-definitions/${editingDef.id}`, { method: 'PATCH', body }); toast.success('审批流程已更新'); }
      else {
        if (!/^[a-z][a-z0-9_]{2,40}$/.test(defForm.code)) { toast.error('流程编码需为小写字母开头的 3-40 位小写字母、数字或下划线'); setDefSaving(false); return; }
        await api('/api/workflow-definitions', { method: 'POST', body: { ...body, code: defForm.code, entity_type: 'requisition' } }); toast.success('审批流程已创建');
      }
      setDefOpen(false); await loadDefs();
    } catch (e: any) { toast.error(e?.message || '保存失败'); } finally { setDefSaving(false); }
  }
  async function deleteDef(d: any) {
    try { await api(`/api/workflow-definitions/${d.id}`, { method: 'DELETE' }); toast.success('流程定义已删除'); await loadDefs(); }
    catch (e: any) { toast.error(e?.message || '删除失败'); }
  }
  async function toggleDef(d: any) {
    try { await api(`/api/workflow-definitions/${d.id}`, { method: 'PATCH', body: { is_active: !d.is_active } }); toast.success(d.is_active ? '已停用该流程' : '已启用该流程'); await loadDefs(); }
    catch (e: any) { toast.error(e?.message || '操作失败'); }
  }

  const tabs = [
    { key: 'todo', label: '待我审批', count: todo.total },
    { key: 'done', label: '我已处理', count: done.total },
    { key: 'all', label: '全部流程' },
    ...(can('workflow:read') ? [{ key: 'defs', label: '流程配置', count: defs.length || undefined }] : []),
  ];

  const inst: any = detail;
  const myPending = inst ? (inst.tasks || []).find((t: any) => t.status === 'pending' && t.assignee_user_id === user?.id && inst.status === 'running') : null;
  const canWithdraw = inst && inst.status === 'running' && inst.applicant_id === user?.id;
  const stMap = WF_STATUS[inst?.status] || { label: inst?.status, tone: 'gray' as const };

  return (
    <div className="page">
      <PageHeader eyebrow="APPROVAL CENTER" title="审批中心" desc="集中处理招聘需求与 Offer 审批：通过、驳回、转交、加签，并查看完整流转记录；管理员可配置多级审批流程。" />

      <Tabs tabs={tabs} value={tab} onChange={(k) => { setTab(k); if (k === 'todo') loadTodo(); if (k === 'done') loadDone(); }} />

      {loading ? <Card><Spinner label="正在加载审批数据…" /></Card> : error ? <Card><ErrorState message={error} onRetry={load} /></Card> : (
        <>
          {tab === 'todo' && (todo.items.length === 0 ? <Card><EmptyState title="没有待你审批的事项" desc="所有审批任务都已处理完毕，新任务会通过站内通知提醒你。" icon={<ShieldCheck size={26} />} /></Card> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {todo.items.map((t: any) => (
                <Card key={t.task_id} className="approval-card">
                  <div className="row-between wrap gap-4">
                    <div className="row gap-4" style={{ alignItems: 'flex-start' }}>
                      <span className="stat-icon" style={{ background: 'var(--amber-50)', color: '#b45309', width: 40, height: 40, flexShrink: 0 }}><Inbox size={18} /></span>
                      <div>
                        <div className="row gap-4 wrap">
                          <span className="approval-title">{t.title}</span>
                          {t.is_add_sign && <Badge tone="purple">加签</Badge>}
                          <Badge tone="amber" dot>{t.step_name}</Badge>
                        </div>
                        <div className="text-sm muted" style={{ marginTop: 4 }}>{t.summary || '—'}</div>
                        <div className="row gap-4 wrap text-xs faint" style={{ marginTop: 8 }}>
                          <span><Workflow size={12} style={{ verticalAlign: -1 }} /> {t.definition_name}</span>
                          <span>· 发起人 {t.applicant_name}（{t.applicant_title || '—'}）</span>
                          <span>· {timeAgo(t.submitted_at || t.task_created_at)}提交</span>
                          {t.entity_id && <span className="mono">· {String(t.entity_id).slice(0, 8)}</span>}
                        </div>
                      </div>
                    </div>
                    <div className="row gap-4 wrap">
                      <Button size="sm" variant="ghost" icon={<ChevronRight size={14} />} onClick={() => openDetail(t.instance_id)}>详情</Button>
                      <Button size="sm" icon={<ArrowRightLeft size={13} />} onClick={() => openAction('transfer', { ...t, id: t.task_id })}>转交</Button>
                      <Button size="sm" icon={<UserPlus size={13} />} onClick={() => openAction('addSign', { ...t, id: t.task_id })}>加签</Button>
                      <Button size="sm" variant="danger" icon={<XCircle size={13} />} onClick={() => openAction('reject', { ...t, id: t.task_id })}>驳回</Button>
                      <Button size="sm" variant="success" icon={<CheckCircle2 size={13} />} loading={busy === t.task_id} onClick={() => openAction('approve', { ...t, id: t.task_id })}>通过</Button>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          ))}

          {tab === 'done' && (done.items.length === 0 ? <Card><EmptyState title="暂无已处理的审批" desc="你通过、驳回或加签过的任务会显示在这里。" icon={<History size={26} />} /></Card> : (
            <Card><div className="table-wrap"><table className="table">
              <thead><tr><th>审批事项</th><th>审批节点</th><th>我的处理</th><th>审批意见</th><th>处理时间</th><th>流程状态</th><th></th></tr></thead>
              <tbody>
                {done.items.map((t: any) => (
                  <tr key={t.task_id} className="clickable" onClick={() => openDetail(t.instance_id)}>
                    <td><div className="cell-main">{t.title}</div><div className="cell-sub">{t.definition_name} · 发起人 {t.applicant_name}</div></td>
                    <td>{t.step_name}</td>
                    <td><Badge tone={TASK_TONE[t.task_status] || 'gray'} dot>{TASK_LABEL[t.task_status] || t.task_status}</Badge></td>
                    <td className="text-sm" style={{ maxWidth: 220 }}><span className="clamp-2">{t.comment || '—'}</span></td>
                    <td className="text-sm">{fmtDateTime(t.acted_at)}</td>
                    <td><Badge tone={(WF_STATUS[t.instance_status] || {}).tone || 'gray'}>{(WF_STATUS[t.instance_status] || {}).label || t.instance_status}</Badge></td>
                    <td><ChevronRight size={15} className="muted" /></td>
                  </tr>
                ))}
              </tbody>
            </table></div></Card>
          ))}

          {tab === 'all' && (
            <>
              <div className="filters">
                <div className="search-box"><Search size={15} /><Input placeholder="搜索审批标题、摘要、发起人…" value={instQ} onChange={(e) => setInstQ(e.target.value)} /></div>
                <Select value={instStatus} onChange={(e) => setInstStatus(e.target.value)} style={{ width: 150 }}>
                  <option value="">全部状态</option><option value="running">审批中</option><option value="approved">已通过</option><option value="rejected">已驳回</option><option value="withdrawn">已撤回</option><option value="cancelled">已取消</option>
                </Select>
                <label className="row gap-4 text-sm" style={{ cursor: 'pointer', userSelect: 'none' }}><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> 仅看我发起的</label>
              </div>
              {insts.items.length === 0 ? <Card><EmptyState title="暂无审批流程" desc="调整筛选条件，或提交招聘需求 / Offer 审批后在此查看。" icon={<Workflow size={26} />} /></Card> : (
                <Card>
                  <div className="table-wrap"><table className="table">
                    <thead><tr><th>审批事项</th><th>类型</th><th>发起人</th><th>当前节点</th><th>进度</th><th>状态</th><th>发起时间</th><th></th></tr></thead>
                    <tbody>
                      {insts.items.map((it: any) => {
                        const st = WF_STATUS[it.status] || { label: it.status, tone: 'gray' as const };
                        const pct = it.total_tasks ? Math.round((it.done_tasks / it.total_tasks) * 100) : 0;
                        return (
                          <tr key={it.id} className="clickable" onClick={() => openDetail(it.id)}>
                            <td><div className="cell-main" style={{ fontWeight: 500 }}>{it.title}</div><div className="cell-sub">{it.summary || it.definition_name}</div></td>
                            <td><Badge tone="indigo">{ENTITY_LABEL[it.entity_type] || it.entity_type || '审批'}</Badge></td>
                            <td><div className="cell-main">{it.applicant_name || '—'}</div><div className="cell-sub">{it.applicant_title || ''}</div></td>
                            <td className="text-sm">{it.status === 'running' ? (it.current_step_name || '—') : '—'}</td>
                            <td style={{ width: 120 }}><Progress value={pct} tone={it.status === 'approved' ? 'green' : it.status === 'rejected' ? 'red' : 'indigo'} /><div className="text-xs faint" style={{ marginTop: 3 }}>{it.done_tasks}/{it.total_tasks} 已完成</div></td>
                            <td><Badge tone={st.tone} dot>{st.label}</Badge></td>
                            <td className="text-sm">{fmtDateTime(it.created_at)}</td>
                            <td><ChevronRight size={15} className="muted" /></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table></div>
                  <div style={{ padding: '0 16px 12px' }}><Pagination page={insts.page || instPage} pageSize={PAGE_SIZE} total={insts.total || 0} onChange={setInstPage} /></div>
                </Card>
              )}
            </>
          )}

          {tab === 'defs' && (
            <>
              <div className="row-between wrap gap-4" style={{ marginBottom: 12 }}>
                <div className="text-sm muted">审批流按节点顺序执行；可配置条件节点（如年薪 ≥ 60 万才需总经理审批）。修改仅对新提交的流程生效。</div>
                {can('workflow:write') && <Button variant="primary" icon={<Plus size={15} />} onClick={newDef}>新建审批流程</Button>}
              </div>
              {defs.length === 0 ? <Card><EmptyState title="暂无流程定义" icon={<GitBranch size={26} />} /></Card> : (
                <div className="settings-grid def-grid">
                  {defs.map((d: any) => (
                    <Card key={d.id} className="card-pad">
                      <div className="row-between wrap gap-4">
                        <div>
                          <div className="row gap-4 wrap"><span className="strong" style={{ fontSize: 15 }}>{d.name}</span><Badge tone={d.is_active ? 'green' : 'gray'} dot>{d.is_active ? '启用中' : '已停用'}</Badge></div>
                          <div className="text-xs mono muted" style={{ marginTop: 2 }}>{d.code} · {ENTITY_LABEL[d.entity_type] || d.entity_type || '通用'}</div>
                        </div>
                        {can('workflow:write') && <div className="row gap-4">
                          <Button size="sm" variant="ghost" onClick={() => toggleDef(d)}>{d.is_active ? '停用' : '启用'}</Button>
                          <Button size="sm" icon={<Pencil size={13} />} onClick={() => openDefEdit(d)}>编辑</Button>
                          {!d.is_system && d.instance_count === 0 && <Button size="sm" variant="ghost" icon={<Trash2 size={13} />} onClick={() => setConfirm({ title: '删除审批流程', desc: `确认删除流程「${d.name}」？删除后不可恢复。`, danger: true, okText: '确认删除', onOk: () => deleteDef(d) })} />}
                        </div>}
                      </div>
                      {d.description && <p className="text-sm muted" style={{ margin: '10px 0 0', lineHeight: 1.65 }}>{d.description}</p>}
                      <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 0 }}>
                        {(d.steps || []).map((s: any, i: number) => (
                          <div key={i} className="def-step">
                            <span className="def-step-no">{i + 1}</span>
                            <div className="grow">
                              <div className="row gap-4 wrap"><span className="strong text-sm">{s.name}</span>{s.when && <span className="tag" style={{ fontSize: 11 }}>条件：{s.when.field} {({ eq: '=', neq: '≠', gte: '≥', gt: '>', lte: '≤', lt: '<' } as any)[s.when.op] || s.when.op} {String(s.when.value)}</span>}</div>
                              <div className="text-xs muted" style={{ marginTop: 2 }}>审批人：{APPROVER_TYPE[s.approver?.type] || s.approver?.type}{s.approver?.type === 'role' ? `（${ROLE_CODE_LABEL[s.approver.value] || s.approver.value}）` : s.approver?.type === 'user' ? `（${s.approver.value}）` : ''}</div>
                            </div>
                            {i < d.steps.length - 1 && <span className="def-step-arrow">→</span>}
                          </div>
                        ))}
                      </div>
                      <div className="row gap-4 text-xs faint" style={{ marginTop: 12 }}><span>累计实例 {d.instance_count ?? 0}</span><span>· 进行中 {d.running_count ?? 0}</span></div>
                    </Card>
                  ))}
                </div>
              )}
            </>
          )}
        </>
      )}

      {/* 审批详情抽屉 */}
      <Drawer open={!!detailId} onClose={closeDetail} width={820}
        title={inst ? <span className="row gap-4 wrap"><span>{inst.title}</span><Badge tone={stMap.tone} dot>{stMap.label}</Badge></span> : '审批详情'}
        subtitle={inst ? <span>{inst.definition_name} · 发起人 {inst.applicant_name}（{inst.applicant_title || '—'}）· {fmtDateTime(inst.created_at)}</span> : undefined}
        footer={inst && (myPending || canWithdraw) ? (
          <div className="row-between wrap gap-4" style={{ width: '100%' }}>
            <div className="row gap-4 wrap">
              {canWithdraw && <Button variant="ghost" icon={<RotateCcw size={15} />} loading={busy === 'withdraw'} onClick={() => setConfirm({ title: '撤回审批申请', desc: '撤回后审批流程终止，相关单据将回到可编辑状态，可修改后重新提交。确认撤回？', danger: true, okText: '确认撤回', onOk: () => withdraw(inst.id) })}>撤回申请</Button>}
            </div>
            <div className="row gap-4 wrap">
              {myPending && <>
                <Button icon={<ArrowRightLeft size={15} />} onClick={() => openAction('transfer', { ...myPending, instance_id: inst.id, title: inst.title, task_id: myPending.id })}>转交</Button>
                <Button icon={<UserPlus size={15} />} onClick={() => openAction('addSign', { ...myPending, instance_id: inst.id, title: inst.title, task_id: myPending.id })}>加签</Button>
                <Button variant="danger" icon={<XCircle size={15} />} onClick={() => openAction('reject', { ...myPending, instance_id: inst.id, title: inst.title, task_id: myPending.id })}>驳回</Button>
                <Button variant="success" icon={<CheckCircle2 size={15} />} onClick={() => openAction('approve', { ...myPending, instance_id: inst.id, title: inst.title, task_id: myPending.id })}>通过</Button>
              </>}
            </div>
          </div>
        ) : undefined}>
        {detailLoading && !detail ? <Spinner label="加载审批详情…" /> : !inst ? <EmptyState title="未找到该审批流程" /> : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {inst.status === 'approved' && <div className="note-box green"><CheckCircle2 size={15} style={{ verticalAlign: -2 }} /> 审批已全部通过，业务单据已生效{inst.entity_link ? '，可在对应模块继续处理。' : '。'}</div>}
            {inst.status === 'rejected' && <div className="note-box red"><XCircle size={15} style={{ verticalAlign: -2 }} /> 审批已被驳回，流程终止。发起人可修改单据后重新提交。</div>}
            {inst.status === 'withdrawn' && <div className="note-box amber">发起人已撤回该审批申请。</div>}
            {myPending && <div className="note-box amber"><ShieldCheck size={15} style={{ verticalAlign: -2 }} /> 当前轮到你审批「{myPending.step_name}」，请在底部完成通过、驳回、转交或加签。</div>}
            {canWithdraw && inst.status === 'running' && !myPending && <div className="note-box blue">审批正在进行中，你可以撤回申请后修改单据重新提交。</div>}

            <Card className="card-pad">
              <Desc cols={2} items={[
                { label: '审批事项', value: inst.title },
                { label: '审批说明', value: inst.summary || '—' },
                { label: '发起人', value: `${inst.applicant_name || '—'}${inst.applicant_title ? `（${inst.applicant_title}）` : ''}` },
                { label: '发起时间', value: fmtDateTime(inst.created_at) },
                { label: '完成时间', value: inst.completed_at ? fmtDateTime(inst.completed_at) : '—' },
                { label: '流程状态', value: <Badge tone={stMap.tone} dot>{stMap.label}</Badge> },
              ]} />
              {inst.payload && Object.keys(inst.payload || {}).length > 0 && (
                <div style={{ marginTop: 12 }}>
                  <div className="text-xs muted strong" style={{ marginBottom: 6 }}>单据快照</div>
                  <div className="payload-grid">
                    {Object.entries(inst.payload || {}).map(([k, v]) => (
                      <div key={k} className="payload-item"><span className="muted">{PAYLOAD_LABEL[k] || k}</span><span className="strong">{typeof v === 'number' && /salary/i.test(k) ? `¥${v.toLocaleString('zh-CN')}` : payloadText(v)}</span></div>
                    ))}
                  </div>
                </div>
              )}
            </Card>

            <Section title="审批流程">
              <Card className="card-pad">
                <div className="wf-steps">
                  {(inst.tasks || []).map((t: any, i: number, arr: any[]) => {
                    const tone = t.status === 'approved' ? 'approved' : t.status === 'rejected' ? 'rejected' : t.status === 'pending' ? 'pending' : 'skipped';
                    const latest = t.status === 'approved' || t.status === 'rejected';
                    return (
                      <div key={t.id} className={`wf-step ${tone}`}>
                        <div className="wf-ico">{t.status === 'approved' ? <CheckCircle2 size={18} /> : t.status === 'rejected' ? <XCircle size={18} /> : t.status === 'pending' ? <Clock size={18} /> : <span style={{ fontSize: 12 }}>{i + 1}</span>}</div>
                        <div className="grow">
                          <div className="row gap-4 wrap"><span className="wf-name">{t.step_name}{t.is_add_sign ? '（加签）' : ''}</span><Badge tone={TASK_TONE[t.status] || 'gray'}>{TASK_LABEL[t.status] || t.status}</Badge></div>
                          <div className="wf-meta">
                            <span className="row gap-4" style={{ display: 'inline-flex' }}><Avatar name={t.assignee_name} size={18} /> {t.assignee_name}<span className="faint">· {t.assignee_title || '—'}</span></span>
                            {t.status === 'approved' && t.acted_at && <span> · 通过于 {fmtDateTime(t.acted_at)}</span>}
                            {t.status === 'rejected' && t.acted_at && <span> · 驳回于 {fmtDateTime(t.acted_at)}</span>}
                            {t.status === 'pending' && <span> · 等待处理</span>}
                            {t.status === 'cancelled' && <span> · 流程结束自动取消</span>}
                          </div>
                          {t.comment && <div className="wf-comment"><b>{t.status === 'rejected' ? '驳回意见' : '审批意见'}：</b>{t.comment}</div>}
                        </div>
                        {i < arr.length - 1 && <div className={`wf-line ${t.status === 'approved' ? 'done' : ''}`} />}
                      </div>
                    );
                  })}
                  {(!inst.tasks || inst.tasks.length === 0) && <div className="text-sm muted">暂无审批任务</div>}
                </div>
              </Card>
            </Section>

            <Section title="流转记录">
              <Card className="card-pad">
                <div className="timeline">
                  {(inst.events || []).map((ev: any) => (
                    <div key={ev.id} className="tl-item">
                      <div className="tl-title">{ev.actor_name || '系统'} <span className="muted" style={{ fontWeight: 400 }}>· {EVENT_LABEL[ev.action] || ev.action}{ev.step_name ? `「${ev.step_name}」` : ''}</span></div>
                      <div className="tl-meta">{fmtDateTime(ev.created_at)}{ev.actor_title ? ` · ${ev.actor_title}` : ''}</div>
                      {ev.comment && <div className="tl-body">{ev.comment}</div>}
                    </div>
                  ))}
                  {(!inst.events || inst.events.length === 0) && <div className="text-sm muted">暂无流转记录</div>}
                </div>
              </Card>
            </Section>

            {inst.entity_link && (
              <div className="row gap-4">
                <Button variant="secondary" icon={<ExternalLink size={14} />} onClick={() => { const link = inst.entity_link; closeDetail(); window.location.href = link; }}>打开关联单据</Button>
                <span className="text-xs muted" style={{ alignSelf: 'center' }}>审批通过后业务单据才会生效，可前往对应模块查看或继续操作。</span>
              </div>
            )}
          </div>
        )}
      </Drawer>

      {/* 审批动作弹窗 */}
      <Modal open={!!act} onClose={() => !busy && setAct(null)} width={520}
        title={act ? { approve: '通过审批', reject: '驳回审批', transfer: '转交审批', addSign: '加签审批' }[act.type] : ''}
        subtitle={act ? `${act.task.step_name} · ${act.task.title}` : undefined}
        footer={<><Button onClick={() => setAct(null)} disabled={!!busy}>取消</Button><Button variant={act?.type === 'reject' ? 'danger' : act?.type === 'approve' ? 'success' : 'primary'} loading={!!busy} onClick={submitAction}>
          {act?.type === 'approve' ? '确认通过' : act?.type === 'reject' ? '确认驳回' : act?.type === 'transfer' ? '确认转交' : '确认加签'}
        </Button></>}>
        {act && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {act.type === 'approve' && <div className="note-box green">通过后流程将自动流转到下一审批节点；若为最后一个节点，审批即完成，业务单据（招聘需求 / Offer）正式生效。</div>}
            {act.type === 'reject' && <div className="note-box red">驳回后流程立即终止，后续节点自动取消，发起人会收到通知并可修改单据后重新提交。请填写明确的驳回原因。</div>}
            {act.type === 'transfer' && <div className="note-box blue">转交后该审批任务将由所选人员处理，你将不再收到此任务的待办。</div>}
            {act.type === 'addSign' && <div className="note-box purple">加签会在当前节点新增一位审批人，需加签人与你均通过后才流转到下一节点。</div>}
            {(act.type === 'transfer' || act.type === 'addSign') && (
              <Field label={act.type === 'transfer' ? '转交对象' : '加签对象'} required hint={usersErr || '仅显示启用状态的账号'}>
                <Select value={targetId} onChange={(e) => setTargetId(e.target.value)} disabled={!!usersErr}>
                  <option value="">请选择人员</option>
                  {users.map((u: any) => <option key={u.id} value={u.id}>{u.name} · {u.title || '—'}{u.role_names ? `（${u.role_names}）` : ''}</option>)}
                </Select>
              </Field>
            )}
            <Field label={act.type === 'reject' ? '驳回原因' : '审批意见'} required={act.type === 'reject'} hint={act.type === 'reject' ? '必填，最多 500 字' : '选填，最多 500 字'}>
              <Textarea rows={4} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500}
                placeholder={act.type === 'approve' ? '如：同意，按计划推进招聘 / 同意发放该 Offer' : act.type === 'reject' ? '请说明驳回原因，如：薪资超出预算范围，请调整后重新提交' : act.type === 'transfer' ? '如：我近期出差，转交你处理' : '如：请人力资源负责人一并审核'} />
            </Field>
          </div>
        )}
      </Modal>

      {/* 流程定义编辑 */}
      <Modal open={defOpen} onClose={() => !defSaving && setDefOpen(false)} title={editingDef ? `编辑审批流程 · ${editingDef.name}` : '新建审批流程'} width={900}
        footer={<><Button onClick={() => setDefOpen(false)} disabled={defSaving}>取消</Button><Button variant="primary" loading={defSaving} onClick={saveDef}>保存</Button></>}>
        <div className="form-grid">
          {!editingDef && <Field label="流程编码" required hint="小写字母开头，3-40 位小写字母、数字或下划线，如 expense_approval"><Input value={defForm.code} onChange={(e) => setDefForm({ ...defForm, code: e.target.value })} placeholder="custom_approval" /></Field>}
          <Field label="流程名称" required className={editingDef ? 'col-span-2' : ''}><Input value={defForm.name} onChange={(e) => setDefForm({ ...defForm, name: e.target.value })} /></Field>
          <Field label="流程说明" className="col-span-2"><Textarea rows={2} value={defForm.description} onChange={(e) => setDefForm({ ...defForm, description: e.target.value })} /></Field>
          <Field label="启用状态" className="col-span-2"><label className="row gap-4 text-sm" style={{ cursor: 'pointer' }}><input type="checkbox" checked={!!defForm.is_active} onChange={(e) => setDefForm({ ...defForm, is_active: e.target.checked })} /> 启用该审批流程（停用后不可用于新提交）</label></Field>
        </div>
        <div className="row-between" style={{ margin: '16px 0 8px' }}>
          <div><span className="strong">审批节点</span><span className="text-xs muted" style={{ marginLeft: 8 }}>按顺序依次审批；可设置条件字段使节点按需触发</span></div>
          <Button size="sm" variant="secondary" icon={<Plus size={13} />} onClick={addStep}>添加节点</Button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {defForm.steps.map((s: any, i: number) => (
            <Card key={i} className="card-pad" style={{ background: '#fafbfc', boxShadow: 'none' }}>
              <div className="row-between" style={{ marginBottom: 8 }}>
                <span className="tag">节点 {i + 1}</span>
                {defForm.steps.length > 1 && <button type="button" className="icon-btn" onClick={() => removeStep(i)} title="删除节点"><Trash2 size={14} /></button>}
              </div>
              <div className="form-grid step-grid-main">
                <Field label="节点标识"><Input value={s.key} onChange={(e) => setStep(i, 'key', e.target.value)} placeholder={`step${i + 1}`} /></Field>
                <Field label="节点名称" required><Input value={s.name} onChange={(e) => setStep(i, 'name', e.target.value)} placeholder="如：财务负责人审批" /></Field>
                <Field label="审批人类型"><Select value={s.approver_type} onChange={(e) => { setStep(i, 'approver_type', e.target.value); setStep(i, 'approver_value', ''); }}>
                  <option value="manager">直属上级 / 用人经理</option><option value="role">指定角色</option><option value="user">指定人员</option>
                </Select></Field>
                {s.approver_type === 'manager' ? <Field label="审批人取值"><Input value="用人经理 / 直属上级（自动）" disabled /></Field> : s.approver_type === 'role' ? (
                  <Field label="角色" required><Select value={s.approver_value} onChange={(e) => setStep(i, 'approver_value', e.target.value)}>
                    <option value="">请选择角色</option>{Object.entries(ROLE_CODE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}（{k}）</option>)}
                  </Select></Field>
                ) : (
                  <Field label="审批人用户 ID" required><Input value={s.approver_value} onChange={(e) => setStep(i, 'approver_value', e.target.value)} placeholder="用户 UUID" /></Field>
                )}
              </div>
              <div className="form-grid step-grid-cond">
                <Field label="触发条件字段（留空表示始终执行）" hint="如：annual_salary、priority、headcount"><Input value={s.when_field} onChange={(e) => setStep(i, 'when_field', e.target.value)} placeholder="如 annual_salary" /></Field>
                <Field label="比较方式"><Select value={s.when_op} onChange={(e) => setStep(i, 'when_op', e.target.value)}><option value="eq">等于 (=)</option><option value="neq">不等于 (≠)</option><option value="gte">大于等于 (≥)</option><option value="gt">大于 (&gt;)</option><option value="lte">小于等于 (≤)</option><option value="lt">小于 (&lt;)</option></Select></Field>
                <Field label="条件值"><Input value={s.when_value} onChange={(e) => setStep(i, 'when_value', e.target.value)} placeholder="如 600000 或 urgent" /></Field>
              </div>
            </Card>
          ))}
        </div>
        <div className="note-box amber" style={{ marginTop: 12 }}>条件不满足的节点会在流程创建时自动跳过；修改流程定义不影响已发起的审批实例。</div>
      </Modal>

      <Modal open={!!confirm} onClose={() => setConfirm(null)} title={confirm?.title} width={460}
        footer={<><Button onClick={() => setConfirm(null)}>取消</Button><Button variant={confirm?.danger ? 'danger' : 'primary'} onClick={async () => { const c = confirm; if (!c) return; setConfirm(null); await c.onOk(); }}>{confirm?.okText || '确认'}</Button></>}>
        <p style={{ margin: 0, lineHeight: 1.7, color: 'var(--ink-2)' }}>{confirm?.desc}</p>
      </Modal>
    </div>
  );
}
