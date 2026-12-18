import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Plus, Search, Rocket, CalendarDays, CheckCircle2, Circle, Trash2, XCircle, Pencil, UserPlus, ListChecks, PartyPopper, ExternalLink, Building2, UserRound,
} from 'lucide-react';
import { api, fmtDate, fmtDateTime, toDateInput } from '../api';
import { useAuth } from '../auth';
import {
  PageHeader, Button, Card, Badge, Tabs, Modal, Drawer, Field, Input, Select, Spinner, ErrorState, EmptyState, Pagination, Progress, useToast, Desc, Section, Avatar,
} from '../ui';
import { ONB_STATUS, ASSIGNEE_ROLE, EMPLOYMENT_TYPE, OFFER_STATUS, GENDER_LABEL } from '../constants';

const PAGE_SIZE = 10;

const CATEGORY_LABEL: Record<string, string> = {
  candidate: '候选人资料', background: '背景调查', contract: '合同签署', it: 'IT 与设备', training: '培训', admin: '人事手续', manager: '试用期', other: '其他',
};
const CATEGORY_ORDER = ['candidate', 'background', 'contract', 'it', 'admin', 'training', 'manager', 'other'];
const ROLE_LABEL: Record<string, string> = { ...ASSIGNEE_ROLE, admin: '行政 / HR' };

const EMPTY_CASE = { name: '', phone: '', email: '', job_title: '', planned_hire_date: '', org_unit_id: '', position_id: '', manager_id: '' };

export default function Onboarding() {
  const toast = useToast();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const { can } = useAuth();
  const writable = can('onboarding:write');

  const [data, setData] = useState<any>({ items: [], total: 0, counts: {} });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');

  const [units, setUnits] = useState<any[]>([]);
  const [positions, setPositions] = useState<any[]>([]);
  const [emps, setEmps] = useState<any[]>([]);

  const [detailId, setDetailId] = useState<string | null>(sp.get('focus'));
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [newTask, setNewTask] = useState({ title: '', category: 'admin', assignee_role: 'hr', due_date: '' });
  const [addingTask, setAddingTask] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState<any>(EMPTY_CASE);
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState<{ title: string; desc: string; danger?: boolean; okText?: string; onOk: () => Promise<void> } | null>(null);
  const [celebrate, setCelebrate] = useState<any>(null);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setData(await api('/api/onboarding/cases', { query: { q, status, page, pageSize: PAGE_SIZE } })); }
    catch (e: any) { setError(e?.message || '加载失败'); } finally { setLoading(false); }
  }, [q, status, page]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setPage(1); }, [q, status]);

  const loadRefs = useCallback(async () => {
    try {
      const [t, p, e] = await Promise.all([
        api('/api/org/tree').catch(() => ({ units: [] })),
        api('/api/positions', { query: { status: 'active' } }).catch(() => ({ items: [] })),
        api('/api/employees', { query: { pageSize: 500 } }).catch(() => ({ items: [] })),
      ]);
      setUnits((t as any).units || []);
      setPositions((p as any).items || []);
      setEmps(((e as any).items || []).filter((x: any) => x.status !== 'terminated'));
    } catch {}
  }, []);
  useEffect(() => { loadRefs(); }, [loadRefs]);

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    try { setDetail(await api(`/api/onboarding/cases/${id}`)); }
    catch (e: any) { toast.error(e?.message || '加载入职流程失败'); }
    finally { setDetailLoading(false); }
  }, [toast]);

  function openDetail(id: string) { setDetailId(id); setDetail(null); setAddingTask(false); loadDetail(id); }
  function closeDetail() {
    setDetailId(null);
    if (sp.get('focus')) { sp.delete('focus'); setSp(sp, { replace: true }); }
  }
  useEffect(() => {
    if (detailId && !detail && !detailLoading) loadDetail(detailId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailId]);

  function blank(): any {
    const d = new Date(); d.setDate(d.getDate() + 7);
    return { ...EMPTY_CASE, planned_hire_date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` };
  }
  function openCreate() { setEditing(null); setForm(blank()); setFormOpen(true); }
  function openEdit(c: any) {
    setEditing(c);
    setForm({
      name: c.name || '', phone: c.phone || '', email: c.email || '', job_title: c.job_title || '', planned_hire_date: toDateInput(c.planned_hire_date),
      org_unit_id: c.org_unit_id || '', position_id: c.position_id || '', manager_id: c.manager_id || '',
    });
    setFormOpen(true);
  }
  function setF(k: string, v: any) {
    setForm((p: any) => {
      const next = { ...p, [k]: v };
      if (k === 'position_id' && v) {
        const pos = positions.find((x: any) => x.id === v);
        if (pos && !p.job_title) next.job_title = pos.name;
      }
      return next;
    });
  }

  async function save() {
    if (!form.name.trim()) { toast.error('请填写姓名'); return; }
    if (!form.org_unit_id) { toast.error('请选择入职部门'); return; }
    if (!form.position_id) { toast.error('请选择职位'); return; }
    if (!form.planned_hire_date) { toast.error('请选择预计入职日期'); return; }
    const body: any = {
      name: form.name.trim(), phone: form.phone || null, email: form.email || null, job_title: form.job_title || null,
      planned_hire_date: form.planned_hire_date, org_unit_id: form.org_unit_id, position_id: form.position_id, manager_id: form.manager_id || null,
    };
    setSaving(true);
    try {
      if (editing) { await api(`/api/onboarding/cases/${editing.id}`, { method: 'PATCH', body }); toast.success('入职信息已更新'); setFormOpen(false); await load(); await loadDetail(editing.id); }
      else {
        const r = await api('/api/onboarding/cases', { method: 'POST', body });
        toast.success(`已创建入职流程 ${r.case_no || ''}，并生成默认任务清单`);
        setFormOpen(false); await load(); openDetail(r.id);
      }
    } catch (e: any) { toast.error(e?.message || '保存失败'); } finally { setSaving(false); }
  }

  async function toggleTask(t: any) {
    if (!detailId || !writable) return;
    setBusy(t.id);
    try {
      await api(`/api/onboarding/tasks/${t.id}`, { method: 'PATCH', body: { status: t.status === 'done' ? 'todo' : 'done' } });
      await Promise.all([loadDetail(detailId), load()]);
    } catch (e: any) { toast.error(e?.message || '更新任务失败'); } finally { setBusy(''); }
  }

  async function addTask() {
    if (!detailId) return;
    if (!newTask.title.trim()) { toast.error('请填写任务名称'); return; }
    setBusy('add');
    try {
      await api(`/api/onboarding/cases/${detailId}/tasks`, { method: 'POST', body: { title: newTask.title.trim(), category: newTask.category, assignee_role: newTask.assignee_role, due_date: newTask.due_date || null } });
      toast.success('任务已添加'); setNewTask({ title: '', category: 'admin', assignee_role: 'hr', due_date: '' }); setAddingTask(false);
      await Promise.all([loadDetail(detailId), load()]);
    } catch (e: any) { toast.error(e?.message || '添加任务失败'); } finally { setBusy(''); }
  }

  async function deleteTask(t: any) {
    setBusy(t.id);
    try { await api(`/api/onboarding/tasks/${t.id}`, { method: 'DELETE' }); toast.success('任务已删除'); await Promise.all([loadDetail(detailId!), load()]); }
    catch (e: any) { toast.error(e?.message || '删除任务失败'); } finally { setBusy(''); }
  }

  async function completeCase() {
    if (!detailId) return;
    setBusy('complete');
    try {
      const r = await api(`/api/onboarding/cases/${detailId}/complete`, { method: 'POST' });
      setCelebrate({ ...r, name: detail?.case?.name });
      toast.success(`入职完成，已生成员工档案 ${r.employee_no || ''}`);
      await Promise.all([load(), loadDetail(detailId)]);
    } catch (e: any) { toast.error(e?.message || '无法完成入职'); } finally { setBusy(''); }
  }

  async function cancelCase() {
    if (!detailId) return;
    setBusy('cancel');
    try { await api(`/api/onboarding/cases/${detailId}/cancel`, { method: 'POST' }); toast.success('入职流程已取消'); await Promise.all([load(), loadDetail(detailId)]); }
    catch (e: any) { toast.error(e?.message || '取消失败'); } finally { setBusy(''); }
  }

  const counts = data.counts || {};
  const tabs = [
    { key: '', label: '全部', count: (counts.pending || 0) + (counts.in_progress || 0) + (counts.completed || 0) + (counts.cancelled || 0) },
    { key: 'in_progress', label: '入职中', count: counts.in_progress || 0 },
    { key: 'pending', label: '待启动', count: counts.pending || 0 },
    { key: 'completed', label: '已入职', count: counts.completed || 0 },
    { key: 'cancelled', label: '已取消', count: counts.cancelled || 0 },
  ];
  const stats = [
    { label: '入职流程总数', value: tabs[0].count, icon: <ListChecks size={18} />, bg: 'var(--indigo-50)', color: 'var(--indigo-600)' },
    { label: '入职进行中', value: counts.in_progress || 0, icon: <Rocket size={18} />, bg: 'var(--amber-50)', color: '#b45309' },
    { label: '已完成入职', value: counts.completed || 0, icon: <CheckCircle2 size={18} />, bg: 'var(--green-50)', color: '#047857' },
    { label: '已取消', value: counts.cancelled || 0, icon: <XCircle size={18} />, bg: '#f3f4f6', color: '#6b7280' },
  ];

  const c: any = detail?.case;
  const tasks: any[] = detail?.tasks || [];
  const progress = detail?.progress || { total: 0, done: 0, percent: 0 };
  const grouped = useMemo(() => {
    const m = new Map<string, any[]>();
    for (const t of tasks) { const k = t.category || 'other'; if (!m.has(k)) m.set(k, []); m.get(k)!.push(t); }
    return Array.from(m.entries()).sort((a, b) => (CATEGORY_ORDER.indexOf(a[0]) + 99) % 99 - (CATEGORY_ORDER.indexOf(b[0]) + 99) % 99);
  }, [tasks]);
  const allDone = tasks.length > 0 && tasks.every((t) => t.status === 'done');
  const editable = c && ['pending', 'in_progress'].includes(c.status);

  return (
    <div className="page">
      <PageHeader eyebrow="ONBOARDING" title="入职管理" desc="Offer 接受后自动生成入职任务清单，覆盖资料收集、背景调查、合同、IT 准备与培训；全部完成后一键生成员工档案。"
        actions={writable ? <Button variant="primary" icon={<Plus size={16} />} onClick={openCreate}>手动发起入职</Button> : undefined} />

      <div className="stat-grid">
        {stats.map((s) => (
          <Card key={s.label} className="stat-card">
            <div className="stat-top"><span className="stat-label">{s.label}</span><span className="stat-icon" style={{ background: s.bg, color: s.color }}>{s.icon}</span></div>
            <div className="stat-value">{s.value}</div>
            <div className="stat-sub">实时统计</div>
          </Card>
        ))}
      </div>

      <div className="filters">
        <div className="search-box"><Search size={15} /><Input placeholder="搜索姓名、工号、职位、Offer 编号…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      </div>
      <Tabs tabs={tabs} value={status} onChange={setStatus} />

      {loading ? <Card><Spinner label="正在加载入职流程…" /></Card> : error ? <Card><ErrorState message={error} onRetry={load} /></Card> : data.items.length === 0 ? (
        <Card><EmptyState title="暂无入职流程" desc={q || status ? '换个筛选条件试试' : '候选人接受 Offer 后会自动在这里生成入职流程；也可以手动为待入职新人发起。'} icon={<Rocket size={26} />}
          action={writable && !q && !status ? <Button variant="primary" icon={<Plus size={15} />} onClick={openCreate}>手动发起入职</Button> : undefined} /></Card>
      ) : (
        <>
          <div className="list-card">
            {data.items.map((it: any) => {
              const st = ONB_STATUS[it.status] || { label: it.status, tone: 'gray' as const };
              return (
                <div key={it.id} className="onb-row" onClick={() => openDetail(it.id)}>
                  <Avatar name={it.name} color={it.avatar_color} size={44} />
                  <div className="onb-main">
                    <div className="row gap-4 wrap">
                      <span className="onb-name">{it.name}</span>
                      <Badge tone={st.tone} dot>{st.label}</Badge>
                      {it.linked_employee_no && <span className="tag mono">工号 {it.linked_employee_no}</span>}
                    </div>
                    <div className="onb-sub">
                      <span>{it.job_title || '—'}{it.org_name ? ` · ${it.org_name}` : ''}</span>
                      <span className="dot-sep">·</span><span><CalendarDays size={12} style={{ verticalAlign: -1 }} /> 预计 {fmtDate(it.planned_hire_date)} 入职</span>
                      {it.manager_name && <><span className="dot-sep">·</span><span>带教 {it.manager_name}</span></>}
                      {it.offer_no && <><span className="dot-sep">·</span><span className="mono">{it.offer_no}</span></>}
                    </div>
                  </div>
                  <div className="onb-progress">
                    <div className="row-between text-xs" style={{ marginBottom: 4 }}><span className="muted">入职准备</span><span className="strong">{it.task_done}/{it.task_total} 项 · {it.progress}%</span></div>
                    <Progress value={it.progress} tone={it.status === 'completed' ? 'green' : it.progress >= 60 ? 'indigo' : 'amber'} />
                  </div>
                  <div className="onb-date"><div className="text-xs muted">{it.case_no}</div><div className="text-xs faint">创建于 {fmtDate(it.created_at)}</div></div>
                </div>
              );
            })}
          </div>
          <Card style={{ marginTop: 12 }}><div style={{ padding: '4px 16px 10px' }}><Pagination page={data.page || page} pageSize={PAGE_SIZE} total={data.total || 0} onChange={setPage} /></div></Card>
        </>
      )}

      {/* 新建 / 编辑入职流程 */}
      <Modal open={formOpen} onClose={() => !saving && setFormOpen(false)} title={editing ? '编辑入职信息' : '手动发起入职'} subtitle={editing ? `${editing.case_no} · ${editing.name}` : '适用于未通过 Offer 流程直接入职的情况，创建后自动生成默认任务清单'} width={760}
        footer={<><Button onClick={() => setFormOpen(false)} disabled={saving}>取消</Button><Button variant="primary" loading={saving} onClick={save}>{editing ? '保存修改' : '创建入职流程'}</Button></>}>
        <div className="form-grid">
          <Field label="姓名" required><Input value={form.name} onChange={(e) => setF('name', e.target.value)} placeholder="待入职员工姓名" /></Field>
          <Field label="手机号"><Input value={form.phone} onChange={(e) => setF('phone', e.target.value)} /></Field>
          <Field label="邮箱"><Input value={form.email} onChange={(e) => setF('email', e.target.value)} /></Field>
          <Field label="预计入职日期" required><Input type="date" value={form.planned_hire_date} onChange={(e) => setF('planned_hire_date', e.target.value)} /></Field>
          <Field label="入职部门" required>
            <Select value={form.org_unit_id} onChange={(e) => setF('org_unit_id', e.target.value)}>
              <option value="">请选择部门</option>
              {units.map((u: any) => <option key={u.id} value={u.id}>{'　'.repeat(Math.max(0, (u.depth || 1) - 1))}{u.name}</option>)}
            </Select>
          </Field>
          <Field label="职位" required>
            <Select value={form.position_id} onChange={(e) => setF('position_id', e.target.value)}>
              <option value="">请选择职位</option>
              {positions.map((p: any) => <option key={p.id} value={p.id}>{p.name}{p.grade ? `（${p.grade}）` : ''}</option>)}
            </Select>
          </Field>
          <Field label="职位名称（展示用）" hint="留空则使用所选职位名称"><Input value={form.job_title} onChange={(e) => setF('job_title', e.target.value)} /></Field>
          <Field label="带教导师 / 用人经理">
            <Select value={form.manager_id} onChange={(e) => setF('manager_id', e.target.value)}>
              <option value="">暂不指定</option>
              {emps.map((e: any) => <option key={e.id} value={e.id}>{e.name} · {e.title || e.position_name || ''}（{e.employee_no}）</option>)}
            </Select>
          </Field>
        </div>
        {!editing && <div className="note-box blue" style={{ marginTop: 12 }}><ListChecks size={15} style={{ verticalAlign: -2 }} /> 系统将自动生成 8 项默认入职任务：提交入职材料、背景调查、签订劳动合同、创建邮箱与账号、准备办公设备、入职培训、社保公积金增员、试用期目标设定。</div>}
      </Modal>

      {/* 详情抽屉 */}
      <Drawer open={!!detailId} onClose={closeDetail} width={860}
        title={c ? <span className="row gap-4 wrap">{c.name}<Badge tone={(ONB_STATUS[c.status] || {}).tone || 'gray'} dot>{(ONB_STATUS[c.status] || {}).label || c.status}</Badge></span> : '入职流程详情'}
        subtitle={c ? <span><span className="mono">{c.case_no}</span> · {c.job_title || '—'}{c.org_name ? ` · ${c.org_name}` : ''}</span> : undefined}
        footer={c && editable && writable ? (
          <div className="row-between wrap gap-4" style={{ width: '100%' }}>
            <div className="row gap-4 wrap">
              <Button icon={<Pencil size={15} />} onClick={() => openEdit(c)}>编辑信息</Button>
              <Button variant="ghost" icon={<XCircle size={15} />} loading={busy === 'cancel'} onClick={() => setConfirm({ title: '取消入职流程', desc: `确认取消 ${c.name} 的入职流程？取消后任务清单不再可用，且不可恢复。`, danger: true, okText: '确认取消', onOk: cancelCase })}>取消入职</Button>
            </div>
            <div className="row gap-4 wrap">
              {!allDone && <span className="text-xs muted">全部任务完成后可办理入职</span>}
              <Button variant="success" icon={<CheckCircle2 size={16} />} disabled={!allDone} loading={busy === 'complete'}
                onClick={() => setConfirm({ title: '办理入职并生成员工档案', desc: `将为 ${c.name} 生成正式员工档案（工号自动分配），记录入职异动，并根据试用期设置员工状态。确认所有入职任务均已完成？`, okText: '确认办理入职', onOk: completeCase })}>完成入职 · 生成员工档案</Button>
            </div>
          </div>
        ) : undefined}>
        {detailLoading && !detail ? <Spinner label="加载入职流程…" /> : !c ? <EmptyState title="未找到该入职流程" /> : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {/* 进度 hero */}
            <Card className="card-pad" style={{ background: 'linear-gradient(135deg,#eef2ff,#faf5ff)', border: '1px solid #e0e7ff' }}>
              <div className="row-between wrap gap-4">
                <div className="row gap-4">
                  <Avatar name={c.name} color={c.avatar_color} size={54} />
                  <div>
                    <div style={{ fontSize: 19, fontWeight: 700 }}>{c.name} <span className="text-sm muted" style={{ fontWeight: 400 }}>即将加入 {c.org_name || '公司'}</span></div>
                    <div className="text-sm muted" style={{ marginTop: 3 }}>{c.job_title || '—'}{c.position_name && c.position_name !== c.job_title ? `（${c.position_name}）` : ''} · 预计 {fmtDate(c.planned_hire_date)} 入职{c.manager_name ? ` · 带教导师 ${c.manager_name}` : ''}</div>
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: 30, fontWeight: 750, color: 'var(--indigo-600)', lineHeight: 1 }}>{progress.percent}%</div>
                  <div className="text-xs muted" style={{ marginTop: 4 }}>已完成 {progress.done} / {progress.total} 项任务</div>
                </div>
              </div>
              <div style={{ marginTop: 14 }}><Progress value={progress.percent} tone={progress.percent === 100 ? 'green' : 'indigo'} /></div>
            </Card>

            {c.status === 'completed' && (
              <div className="note-box green row-between wrap gap-4">
                <span><PartyPopper size={15} style={{ verticalAlign: -2 }} /> 已完成入职，员工档案已生成，工号 <b className="mono">{c.linked_employee_no || c.employee_no || '—'}</b>。</span>
                {c.linked_employee_id && <Button size="sm" variant="secondary" icon={<ExternalLink size={13} />} onClick={() => { closeDetail(); nav(`/employees?focus=${c.linked_employee_id}`); }}>查看员工档案</Button>}
              </div>
            )}
            {c.status === 'cancelled' && <div className="note-box amber">该入职流程已取消，候选人未入职。如需重新入职，可新建入职流程或手动创建员工档案。</div>}
            {c.status === 'in_progress' && progress.percent === 100 && <div className="note-box green"><CheckCircle2 size={15} style={{ verticalAlign: -2 }} /> 所有入职任务已完成，可点击底部「完成入职 · 生成员工档案」办理正式入职。</div>}

            <Section title="候选人 / Offer 信息">
              <Card className="card-pad">
                <Desc cols={2} items={[
                  { label: '姓名', value: c.name },
                  { label: '性别', value: GENDER_LABEL[c.cand_gender || c.gender] || c.cand_gender || c.gender || '—' },
                  { label: '手机号', value: c.phone || '—' },
                  { label: '邮箱', value: c.email || '—' },
                  { label: '学历 / 院校', value: [c.cand_education || c.education, c.cand_school || c.school].filter(Boolean).join(' · ') || '—' },
                  { label: '专业', value: c.cand_major || c.major || '—' },
                  { label: '来源 Offer', value: c.offer_no ? `${c.offer_no}${c.offer_status ? `（${(OFFER_STATUS[c.offer_status] || {}).label || c.offer_status}）` : ''}` : '手动发起' },
                  { label: '原职位 / 公司', value: [c.current_title, c.current_company].filter(Boolean).join(' @ ') || '—' },
                  { label: '入职部门', value: c.org_name || '—' },
                  { label: '职位 / 职级', value: [c.job_title || c.position_name, c.grade].filter(Boolean).join(' · ') || '—' },
                  { label: '带教导师', value: c.manager_name ? `${c.manager_name}${c.manager_employee_no ? `（${c.manager_employee_no}）` : ''}` : '—' },
                  { label: '预计入职日期', value: fmtDate(c.planned_hire_date) },
                  { label: '用工类型', value: EMPLOYMENT_TYPE[c.employment_type] || c.employment_type || '—' },
                  { label: '月薪 / 年薪', value: c.salary_monthly ? `¥${Number(c.salary_monthly).toLocaleString('zh-CN')} × ${c.salary_months || 12} 个月${c.annual_salary ? ` · 年薪约 ¥${Number(c.annual_salary).toLocaleString('zh-CN')}` : ''}` : '—' },
                ]} />
              </Card>
            </Section>

            <Section title={<span className="row gap-4"><ListChecks size={15} /> 入职任务清单 <span className="text-xs muted" style={{ fontWeight: 400 }}>{progress.done}/{progress.total} 已完成</span></span>}
              extra={editable && writable ? <Button size="sm" variant={addingTask ? 'ghost' : 'secondary'} icon={addingTask ? undefined : <Plus size={14} />} onClick={() => setAddingTask((v) => !v)}>{addingTask ? '收起' : '添加任务'}</Button> : undefined}>
              {addingTask && editable && (
                <Card className="card-pad" style={{ marginBottom: 10, borderStyle: 'dashed', borderColor: 'var(--indigo-300)', background: '#fafaff' }}>
                  <div className="form-grid task-add-grid">
                    <Field label="任务名称"><Input value={newTask.title} onChange={(e) => setNewTask({ ...newTask, title: e.target.value })} placeholder="如：办理门禁卡与工牌" /></Field>
                    <Field label="分类"><Select value={newTask.category} onChange={(e) => setNewTask({ ...newTask, category: e.target.value })}>{CATEGORY_ORDER.map((k) => <option key={k} value={k}>{CATEGORY_LABEL[k]}</option>)}</Select></Field>
                    <Field label="负责角色"><Select value={newTask.assignee_role} onChange={(e) => setNewTask({ ...newTask, assignee_role: e.target.value })}>{Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
                    <Field label="截止日期"><Input type="date" value={newTask.due_date} onChange={(e) => setNewTask({ ...newTask, due_date: e.target.value })} /></Field>
                  </div>
                  <div className="row gap-4" style={{ marginTop: 10, justifyContent: 'flex-end' }}><Button size="sm" onClick={() => setAddingTask(false)}>取消</Button><Button size="sm" variant="primary" icon={<Plus size={14} />} loading={busy === 'add'} onClick={addTask}>添加任务</Button></div>
                </Card>
              )}
              {tasks.length === 0 ? <EmptyState title="暂无入职任务" desc="点击「添加任务」为入职流程补充待办事项。" /> : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {grouped.map(([cat, list]) => (
                    <Card key={cat} className="card-pad">
                      <div className="row-between" style={{ marginBottom: 6 }}>
                        <div className="row gap-4"><span className="strong text-sm">{CATEGORY_LABEL[cat] || cat}</span><span className="text-xs muted">{list.filter((t) => t.status === 'done').length}/{list.length}</span></div>
                      </div>
                      {list.map((t) => {
                        const done = t.status === 'done';
                        const overdue = !done && t.due_date && new Date(t.due_date) < new Date(new Date().toDateString());
                        return (
                          <div key={t.id} className={`task-row ${done ? 'done' : ''}`}>
                            <button type="button" className={`task-check ${done ? 'checked' : ''}`} onClick={() => toggleTask(t)} disabled={!editable || !writable || busy === t.id} title={done ? '标记为未完成' : '标记为已完成'}>
                              {done ? <CheckCircle2 size={18} /> : <Circle size={18} />}
                            </button>
                            <div className="grow" onClick={() => editable && writable && toggleTask(t)} style={{ cursor: editable && writable ? 'pointer' : 'default' }}>
                              <div className="task-title">{t.title}</div>
                              <div className="task-meta">
                                <span className="tag" style={{ padding: '1px 7px', fontSize: 11 }}>{ROLE_LABEL[t.assignee_role] || t.assignee_role}</span>
                                {t.due_date && <span style={{ color: overdue ? 'var(--red-600)' : undefined }}>截止 {fmtDate(t.due_date)}{overdue ? ' · 已逾期' : ''}</span>}
                                {done && t.completed_at && <span className="faint">完成于 {fmtDateTime(t.completed_at)}</span>}
                              </div>
                            </div>
                            {editable && writable && <button type="button" className="icon-btn" title="删除任务" onClick={() => deleteTask(t)} disabled={busy === t.id}><Trash2 size={14} /></button>}
                          </div>
                        );
                      })}
                    </Card>
                  ))}
                </div>
              )}
            </Section>

            {c.resume_summary && <Section title="候选人简历摘要"><Card className="card-pad"><div className="text-sm" style={{ lineHeight: 1.75, color: 'var(--ink-2)' }}>{c.resume_summary}</div></Card></Section>}
          </div>
        )}
      </Drawer>

      {/* 入职完成庆祝 */}
      <Modal open={!!celebrate} onClose={() => setCelebrate(null)} width={480}
        footer={<><Button onClick={() => setCelebrate(null)}>留在本页</Button>{celebrate?.employee_id && <Button variant="primary" icon={<ExternalLink size={14} />} onClick={() => { const id = celebrate.employee_id; setCelebrate(null); closeDetail(); nav(`/employees?focus=${id}`); }}>查看员工档案</Button>}</>}>
        <div style={{ textAlign: 'center', padding: '8px 0 4px' }}>
          <div style={{ width: 64, height: 64, borderRadius: 20, background: 'linear-gradient(135deg,#10b981,#059669)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: '#fff', boxShadow: '0 8px 20px -6px rgba(16,185,129,.5)' }}><PartyPopper size={30} /></div>
          <h2 style={{ margin: '14px 0 6px', fontSize: 21 }}>欢迎加入北辰大家庭！</h2>
          <p style={{ margin: 0, color: 'var(--ink-2)', lineHeight: 1.7 }}>{celebrate?.name || '新员工'} 已完成全部入职任务，员工档案已自动生成。<br />工号 <b className="mono">{celebrate?.employee_no}</b> · 入职流程 <span className="mono">{celebrate?.case_no}</span></p>
          <div className="note-box green" style={{ marginTop: 14, textAlign: 'left' }}><Building2 size={15} style={{ verticalAlign: -2 }} /> 已同步生成任职记录与「入职」异动事件，可在员工花名册中查看完整档案、调整任职或发起后续异动。</div>
        </div>
      </Modal>

      <Modal open={!!confirm} onClose={() => setConfirm(null)} title={confirm?.title} width={480}
        footer={<><Button onClick={() => setConfirm(null)}>取消</Button><Button variant={confirm?.danger ? 'danger' : 'primary'} onClick={async () => { const x = confirm; if (!x) return; setConfirm(null); await x.onOk(); }}>{confirm?.okText || '确认'}</Button></>}>
        <p style={{ margin: 0, lineHeight: 1.75, color: 'var(--ink-2)' }}>{confirm?.desc}</p>
      </Modal>
    </div>
  );
}
