import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Search, Pencil, Trash2, Send, Pause, Play, XCircle, RotateCcw, Sparkles, ChevronRight, Users, Briefcase } from 'lucide-react';
import { api, ApiError, fmtDate, fmtDateTime, fmtSalaryRange } from '../api';
import { useAuth } from '../auth';
import {
  PageHeader, Button, Card, Badge, Tabs, Modal, Drawer, Field, Input, Select, Textarea, Spinner, ErrorState, EmptyState, Pagination, useToast, Desc, Section, Avatar, Progress,
} from '../ui';
import { REQ_STATUS, PRIORITY, REQ_REASON, EMPLOYMENT_TYPE, WF_STATUS, TASK_STATUS_WF } from '../constants';

const PAGE_SIZE = 10;
const EMPTY_FORM = {
  title: '', org_unit_id: '', position_id: '', grade: '', headcount: 1, employment_type: 'full_time', location: '上海',
  salary_min: '', salary_max: '', priority: 'normal', reason: 'new_headcount', hiring_manager_id: '', expected_onboard_date: '',
  job_description: '', requirements: '',
};

export default function Requisitions() {
  const toast = useToast();
  const nav = useNavigate();
  const { can } = useAuth();
  const writable = can('recruiting:write');
  const [data, setData] = useState<any>({ items: [], total: 0, counts: {} });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [orgFilter, setOrgFilter] = useState('');
  const [orgUnits, setOrgUnits] = useState<any[]>([]);
  const [positions, setPositions] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailTab, setDetailTab] = useState('info');
  const [acting, setActing] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState<any>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [confirm, setConfirm] = useState<{ title: string; desc: string; danger?: boolean; onOk: () => Promise<void> } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const r = await api('/api/requisitions', { query: { q, status, priority, orgUnitId: orgFilter, page, pageSize: PAGE_SIZE } });
      setData(r);
    } catch (e: any) {
      setError(e?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, [q, status, priority, orgFilter, page]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { setPage(1); }, [q, status, priority, orgFilter]);

  useEffect(() => {
    Promise.all([
      api('/api/org/tree').then((r) => setOrgUnits(r.units || [])).catch(() => {}),
      api('/api/positions').then((r) => setPositions(r.items || [])).catch(() => {}),
      api('/api/employees', { query: { pageSize: 500 } }).then((r) => setEmployees(r.items || [])).catch(() => {}),
    ]);
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    try {
      const r = await api(`/api/requisitions/${id}`);
      setDetail(r);
    } catch (e: any) {
      toast.error(e?.message || '加载详情失败');
    } finally {
      setDetailLoading(false);
    }
  }, [toast]);

  function openDetail(id: string) {
    setDetailId(id);
    setDetail(null);
    setDetailTab('info');
    loadDetail(id);
  }
  async function refreshAll(id?: string | null) {
    await load();
    const target = id ?? detailId;
    if (target) await loadDetail(target);
  }

  const counts = data.counts || {};
  const tabs = [
    { key: '', label: '全部', count: counts.all },
    { key: 'draft', label: '草稿', count: counts.draft },
    { key: 'pending_approval', label: '审批中', count: counts.pending_approval },
    { key: 'open', label: '招聘中', count: counts.open },
    { key: 'paused', label: '已暂停', count: counts.paused },
    { key: 'closed', label: '已完成', count: counts.closed },
    { key: 'rejected', label: '已驳回', count: counts.rejected },
  ];

  function openCreate() {
    setEditing(null);
    setForm({ ...EMPTY_FORM });
    setFormOpen(true);
  }
  function openEdit(r: any) {
    setEditing(r);
    setForm({
      ...EMPTY_FORM, ...r,
      salary_min: r.salary_min ? String(Math.round(r.salary_min / 1000)) : '',
      salary_max: r.salary_max ? String(Math.round(r.salary_max / 1000)) : '',
      headcount: r.headcount || 1,
      grade: r.grade || '', location: r.location || '', expected_onboard_date: r.expected_onboard_date ? String(r.expected_onboard_date).slice(0, 10) : '',
      hiring_manager_id: r.hiring_manager_id || '', job_description: r.job_description || '', requirements: r.requirements || '',
    });
    setFormOpen(true);
  }

  const formPositions = useMemo(() => {
    if (!form.org_unit_id) return positions;
    const f = positions.filter((p) => p.org_unit_id === form.org_unit_id);
    return f.length ? f : positions;
  }, [positions, form.org_unit_id]);

  function setF(k: string, v: any) { setForm((prev: any) => ({ ...prev, [k]: v })); }

  async function saveForm() {
    if (!form.title.trim()) { toast.error('请填写职位名称'); return; }
    if (!form.org_unit_id) { toast.error('请选择用人部门'); return; }
    if (!form.position_id) { toast.error('请选择关联职位'); return; }
    const min = form.salary_min ? Number(form.salary_min) * 1000 : null;
    const max = form.salary_max ? Number(form.salary_max) * 1000 : null;
    if (min && max && min > max) { toast.error('薪资下限不能高于上限'); return; }
    const body: any = {
      title: form.title.trim(), org_unit_id: form.org_unit_id, position_id: form.position_id, grade: form.grade || null,
      headcount: Number(form.headcount) || 1, employment_type: form.employment_type, location: form.location || null,
      salary_min: min, salary_max: max, priority: form.priority, reason: form.reason,
      hiring_manager_id: form.hiring_manager_id || null, expected_onboard_date: form.expected_onboard_date || null,
      job_description: form.job_description || null, requirements: form.requirements || null,
    };
    setSaving(true);
    try {
      if (editing) {
        await api(`/api/requisitions/${editing.id}`, { method: 'PATCH', body });
        toast.success('招聘需求已更新');
      } else {
        const r = await api('/api/requisitions', { method: 'POST', body });
        toast.success(`已创建草稿 ${r.req_no || ''}`);
      }
      setFormOpen(false);
      await refreshAll(editing?.id);
    } catch (e: any) {
      toast.error(e?.message || '保存失败');
    } finally {
      setSaving(false);
    }
  }

  async function genJd() {
    if (!form.title.trim()) { toast.error('请先填写职位名称'); return; }
    setAiLoading(true);
    try {
      const org = orgUnits.find((u) => u.id === form.org_unit_id);
      const r = await api('/api/ai/job-description', { method: 'POST', body: { title: form.title.trim(), org_name: org?.name, responsibilities: form.job_description || null, requirements: form.requirements || null, tone: 'professional' } });
      setForm((prev: any) => ({ ...prev, job_description: r.job_description, requirements: r.requirements || prev.requirements }));
      toast.success('已生成岗位描述与任职要求，可继续编辑');
    } catch (e: any) {
      if (e instanceof ApiError && e.status === 403) toast.error('当前账号没有使用 AI 助手的权限');
      else toast.error(e?.message || '生成失败');
    } finally { setAiLoading(false); }
  }

  async function doAction(id: string, action: string, okMsg: string) {
    setActing(action);
    try {
      await api(`/api/requisitions/${id}/${action}`, { method: 'POST' });
      toast.success(okMsg);
      await refreshAll(id);
    } catch (e: any) {
      toast.error(e?.message || '操作失败');
    } finally { setActing(''); }
  }

  async function removeReq(id: string) {
    try {
      await api(`/api/requisitions/${id}`, { method: 'DELETE' });
      toast.success('草稿已删除');
      if (detailId === id) setDetailId(null);
      await load();
    } catch (e: any) { toast.error(e?.message || '删除失败'); }
  }

  const r: any = detail?.requisition;
  const wf: any = detail?.workflow;

  return (
    <div className="page">
      <PageHeader
        eyebrow="RECRUITMENT"
        title="招聘需求"
        desc="从编制申请到审批发布，统一管理每一个招聘需求的进度与进展。"
        actions={writable ? <Button variant="primary" icon={<Plus size={16} />} onClick={openCreate}>新建招聘需求</Button> : undefined}
      />

      <div className="filters">
        <div className="search-box">
          <Search size={15} />
          <Input placeholder="搜索需求编号、职位名称…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Select value={orgFilter} onChange={(e) => setOrgFilter(e.target.value)} style={{ width: 170 }}>
          <option value="">全部部门</option>
          {orgUnits.filter((u) => u.type !== 'company').map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </Select>
        <Select value={priority} onChange={(e) => setPriority(e.target.value)} style={{ width: 130 }}>
          <option value="">全部优先级</option>
          <option value="urgent">紧急</option>
          <option value="high">高</option>
          <option value="normal">普通</option>
          <option value="low">低</option>
        </Select>
      </div>

      <Tabs tabs={tabs} value={status} onChange={(k) => setStatus(k)} />

      <Card>
        {loading ? <Spinner label="正在加载招聘需求…" /> : error ? <ErrorState message={error} onRetry={load} /> : data.items.length === 0 ? (
          <EmptyState title="暂无招聘需求" desc={q || status || priority || orgFilter ? '换个筛选条件试试' : '创建第一个招聘需求，提交审批后即可开始招聘'} icon={<Briefcase size={26} />} action={writable && !q && !status ? <Button variant="primary" icon={<Plus size={15} />} onClick={openCreate}>新建招聘需求</Button> : undefined} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>需求 / 职位</th>
                  <th>用人部门</th>
                  <th>招聘人数</th>
                  <th>薪资范围</th>
                  <th>优先级</th>
                  <th>状态</th>
                  <th>招聘进展</th>
                  <th>预计到岗</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((it: any) => {
                  const st = REQ_STATUS[it.status] || { label: it.status, tone: 'gray' as const };
                  const pr = PRIORITY[it.priority] || { label: it.priority, tone: 'gray' as const };
                  return (
                    <tr key={it.id} className="clickable" onClick={() => openDetail(it.id)}>
                      <td>
                        <div className="cell-main">{it.title}</div>
                        <div className="cell-sub mono">{it.req_no}{it.grade ? ` · ${it.grade}` : ''}</div>
                      </td>
                      <td>{it.org_name || '—'}</td>
                      <td><span className="strong">{it.filled_count || 0}</span><span className="muted"> / {it.headcount}</span></td>
                      <td>{fmtSalaryRange(it.salary_min, it.salary_max)}</td>
                      <td><Badge tone={pr.tone}>{pr.label}</Badge></td>
                      <td><Badge tone={st.tone} dot>{st.label}</Badge></td>
                      <td>
                        <div className="row gap-4">
                          <span className="text-xs muted"><Users size={12} style={{ verticalAlign: -1 }} /> {it.applicant_count || 0} 人</span>
                          <span className="text-xs muted">Offer {it.offer_count || 0}</span>
                        </div>
                      </td>
                      <td>{it.expected_onboard_date ? fmtDate(it.expected_onboard_date) : '—'}</td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <div className="row gap-4" style={{ justifyContent: 'flex-end' }}>
                          {writable && ['draft', 'rejected', 'paused'].includes(it.status) && <Button size="sm" variant="ghost" icon={<Pencil size={13} />} onClick={() => openEdit(it)}>编辑</Button>}
                          <Button size="sm" variant="ghost" icon={<ChevronRight size={14} />} onClick={() => openDetail(it.id)}>详情</Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div style={{ padding: '0 16px 12px' }}>
              <Pagination page={data.page || page} pageSize={PAGE_SIZE} total={data.total || 0} onChange={setPage} />
            </div>
          </div>
        )}
      </Card>

      {/* 新建 / 编辑 */}
      <Modal
        open={formOpen}
        onClose={() => !saving && setFormOpen(false)}
        title={editing ? '编辑招聘需求' : '新建招聘需求'}
        subtitle={editing ? `${editing.req_no} · ${editing.title}` : '保存为草稿后，可提交审批；审批通过自动发布为「招聘中」。'}
        width={820}
        footer={<><Button onClick={() => setFormOpen(false)} disabled={saving}>取消</Button><Button variant="primary" loading={saving} onClick={saveForm}>{editing ? '保存修改' : '保存草稿'}</Button></>}
      >
        <div className="form-grid">
          <Field label="职位名称" required className="col-span-2"><Input value={form.title} onChange={(e) => setF('title', e.target.value)} placeholder="如：高级后端开发工程师" /></Field>
          <Field label="用人部门" required>
            <Select value={form.org_unit_id} onChange={(e) => { const v = e.target.value; setForm((p: any) => ({ ...p, org_unit_id: v, position_id: '', hiring_manager_id: '' })); }}>
              <option value="">请选择部门</option>
              {orgUnits.filter((u) => u.type !== 'company').map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
          </Field>
          <Field label="关联职位" required hint="职位由组织架构维护，用于员工任职与编制统计">
            <Select value={form.position_id} onChange={(e) => { const v = e.target.value; const pos = positions.find((p) => p.id === v); setForm((p: any) => ({ ...p, position_id: v, title: p.title || pos?.name || '', grade: p.grade || pos?.grade || '' })); }}>
              <option value="">请选择职位</option>
              {formPositions.map((p) => <option key={p.id} value={p.id}>{p.name}{p.grade ? ` · ${p.grade}` : ''}</option>)}
            </Select>
          </Field>
          <Field label="职级"><Input value={form.grade} onChange={(e) => setF('grade', e.target.value)} placeholder="如：P6" /></Field>
          <Field label="招聘人数" required><Input type="number" min={1} max={200} value={form.headcount} onChange={(e) => setF('headcount', e.target.value)} /></Field>
          <Field label="用工类型">
            <Select value={form.employment_type} onChange={(e) => setF('employment_type', e.target.value)}>
              {Object.entries(EMPLOYMENT_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </Field>
          <Field label="工作地点"><Input value={form.location} onChange={(e) => setF('location', e.target.value)} placeholder="如：上海 / 远程" /></Field>
          <Field label="月薪下限（K）" hint="税前月薪，单位千元"><Input type="number" min={0} value={form.salary_min} onChange={(e) => setF('salary_min', e.target.value)} placeholder="如：25" /></Field>
          <Field label="月薪上限（K）"><Input type="number" min={0} value={form.salary_max} onChange={(e) => setF('salary_max', e.target.value)} placeholder="如：40" /></Field>
          <Field label="优先级">
            <Select value={form.priority} onChange={(e) => setF('priority', e.target.value)}>
              <option value="normal">普通</option><option value="high">高</option><option value="urgent">紧急（触发总经理审批）</option><option value="low">低</option>
            </Select>
          </Field>
          <Field label="需求原因">
            <Select value={form.reason} onChange={(e) => setF('reason', e.target.value)}>
              {Object.entries(REQ_REASON).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </Field>
          <Field label="用人部门负责人" hint="审批流中的「用人部门负责人」节点将提交给该员工的登录账号">
            <Select value={form.hiring_manager_id} onChange={(e) => setF('hiring_manager_id', e.target.value)}>
              <option value="">请选择</option>
              {employees.filter((e) => e.user_id).map((e) => <option key={e.id} value={e.id}>{e.name} · {e.title || e.position_name || ''}{e.org_name ? `（${e.org_name}）` : ''}</option>)}
            </Select>
          </Field>
          <Field label="预计到岗日期"><Input type="date" value={form.expected_onboard_date} onChange={(e) => setF('expected_onboard_date', e.target.value)} /></Field>
          <div className="col-span-2">
            <div className="row-between" style={{ marginBottom: 6 }}>
              <span className="field-label" style={{ margin: 0 }}>岗位描述（JD）</span>
              {can('ai:use') && <Button size="sm" variant="secondary" icon={<Sparkles size={14} />} loading={aiLoading} onClick={genJd}>AI 生成 JD</Button>}
            </div>
            <Textarea rows={8} value={form.job_description} onChange={(e) => setF('job_description', e.target.value)} placeholder="填写岗位职责、团队介绍等；也可以点击「AI 生成 JD」由本地规则引擎生成初稿后修改。" />
          </div>
          <Field label="任职要求" className="col-span-2" hint="每行一条；AI 简历初筛会从岗位描述与任职要求中提取技能关键词，与候选人技能/简历摘要比对。">
            <Textarea rows={6} value={form.requirements} onChange={(e) => setF('requirements', e.target.value)} placeholder="如：&#10;本科及以上学历，3 年以上后端开发经验&#10;熟悉 Java / Go、PostgreSQL、Redis" />
          </Field>
        </div>
      </Modal>

      {/* 详情抽屉 */}
      <Drawer
        open={!!detailId}
        onClose={() => setDetailId(null)}
        width={800}
        title={r ? <span className="row gap-4 wrap">{r.title}<Badge tone={(REQ_STATUS[r.status] || {}).tone || 'gray'}>{((REQ_STATUS[r.status] || {}).label) || r.status}</Badge></span> : '招聘需求详情'}
        subtitle={r ? <span className="mono">{r.req_no} · {r.org_name} · 创建于 {fmtDate(r.created_at)}</span> : undefined}
        footer={r && writable ? (
          <div className="row-between" style={{ width: '100%' }}>
            <div>
              {r.status === 'draft' && <Button variant="danger" icon={<Trash2 size={15} />} onClick={() => setConfirm({ title: '删除草稿', desc: `确定删除招聘需求「${r.title}」吗？此操作不可恢复。`, danger: true, onOk: () => removeReq(r.id) })}>删除草稿</Button>}
            </div>
            <div className="row gap-4">
              {['draft', 'rejected', 'paused'].includes(r.status) && <Button icon={<Pencil size={15} />} onClick={() => openEdit(r)}>编辑</Button>}
              {['draft', 'rejected'].includes(r.status) && <Button variant="primary" icon={<Send size={15} />} loading={acting === 'submit'} onClick={() => setConfirm({ title: '提交审批', desc: '提交后将按「招聘需求审批」流程流转：用人部门负责人 → 人力资源负责人；紧急需求增加总经理审批。确认提交？', onOk: () => doAction(r.id, 'submit', '已提交审批') })}>提交审批</Button>}
              {r.status === 'open' && <Button icon={<Pause size={15} />} loading={acting === 'pause'} onClick={() => setConfirm({ title: '暂停招聘', desc: '暂停后不再接受新的投递推进，可随时恢复。', onOk: () => doAction(r.id, 'pause', '已暂停招聘') })}>暂停招聘</Button>}
              {r.status === 'paused' && <Button icon={<Play size={15} />} loading={acting === 'resume'} onClick={() => setConfirm({ title: '恢复招聘', desc: '恢复为「招聘中」，继续推进候选人。', onOk: () => doAction(r.id, 'resume', '已恢复招聘') })}>恢复招聘</Button>}
              {['open', 'paused'].includes(r.status) && <Button variant="dark" icon={<XCircle size={15} />} loading={acting === 'close'} onClick={() => setConfirm({ title: '关闭需求', desc: '关闭后需求标记为已完成，不再招聘。若仍有空缺，之后可重新打开。', onOk: () => doAction(r.id, 'close', '已关闭需求') })}>关闭需求</Button>}
              {r.status === 'closed' && <Button icon={<RotateCcw size={15} />} loading={acting === 'reopen'} onClick={() => setConfirm({ title: '重新打开', desc: '将需求恢复为「招聘中」。', onOk: () => doAction(r.id, 'reopen', '已重新打开') })}>重新打开</Button>}
            </div>
          </div>
        ) : undefined}
      >
        {detailLoading && !detail ? <Spinner label="加载详情…" /> : !r ? <EmptyState title="未找到该需求" /> : (
          <>
            <Tabs
              tabs={[{ key: 'info', label: '需求详情' }, { key: 'approval', label: '审批流程', count: wf?.tasks?.length }, { key: 'applicants', label: '候选人进展', count: detail.applications?.length || 0 }]}
              value={detailTab}
              onChange={setDetailTab}
            />
            {detailTab === 'info' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <Card className="card-pad">
                  <div className="row-between wrap gap-4" style={{ marginBottom: 14 }}>
                    <div>
                      <div className="text-xs muted">薪资范围</div>
                      <div className="strong" style={{ fontSize: 18 }}>{fmtSalaryRange(r.salary_min, r.salary_max)}</div>
                    </div>
                    <div>
                      <div className="text-xs muted">招聘进度</div>
                      <div className="strong" style={{ fontSize: 18 }}>{r.filled_count || 0} / {r.headcount} 人</div>
                    </div>
                    <div>
                      <div className="text-xs muted">候选人 / Offer</div>
                      <div className="strong" style={{ fontSize: 18 }}>{r.applicant_count || 0} / {r.offer_count || 0}</div>
                    </div>
                    <div>
                      <div className="text-xs muted">优先级</div>
                      <Badge tone={(PRIORITY[r.priority] || {}).tone || 'gray'}>{(PRIORITY[r.priority] || {}).label || r.priority}</Badge>
                    </div>
                  </div>
                  <Progress value={r.headcount ? ((r.filled_count || 0) / r.headcount) * 100 : 0} tone={r.filled_count >= r.headcount ? 'green' : 'indigo'} />
                </Card>
                <Section title="基本信息">
                  <Card className="card-pad">
                    <Desc cols={2} items={[
                      { label: '需求编号', value: <span className="mono">{r.req_no}</span> },
                      { label: '职位名称', value: r.title },
                      { label: '用人部门', value: r.org_name || '—' },
                      { label: '关联职位', value: r.position_name || '—' },
                      { label: '职级', value: r.grade || '—' },
                      { label: '用工类型', value: EMPLOYMENT_TYPE[r.employment_type] || r.employment_type || '—' },
                      { label: '工作地点', value: r.location || '—' },
                      { label: '需求原因', value: REQ_REASON[r.reason] || r.reason || '—' },
                      { label: '需求负责人', value: r.owner_name || '—' },
                      { label: '用人部门负责人', value: r.hiring_manager_name || '—' },
                      { label: '预计到岗日期', value: r.expected_onboard_date ? fmtDate(r.expected_onboard_date) : '—' },
                      { label: '创建时间', value: fmtDateTime(r.created_at) },
                    ]} />
                  </Card>
                </Section>
                <Section title="岗位描述">
                  <Card className="card-pad"><div className="pre" style={{ fontSize: 13, lineHeight: 1.75 }}>{r.job_description || <span className="muted">未填写</span>}</div></Card>
                </Section>
                <Section title="任职要求">
                  <Card className="card-pad"><div className="pre" style={{ fontSize: 13, lineHeight: 1.75 }}>{r.requirements || <span className="muted">未填写</span>}</div></Card>
                </Section>
              </div>
            )}
            {detailTab === 'approval' && (
              wf ? <WorkflowView wf={wf} /> : <EmptyState title="尚未提交审批" desc="提交后将在这里展示审批流程与每一步的处理记录。" action={writable && ['draft', 'rejected'].includes(r.status) ? <Button variant="primary" onClick={() => setConfirm({ title: '提交审批', desc: '确认提交该招聘需求进入审批流程？', onOk: () => doAction(r.id, 'submit', '已提交审批') })}>提交审批</Button> : undefined} />
            )}
            {detailTab === 'applicants' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {(detail.applications || []).length === 0 ? <EmptyState title="还没有候选人投递" desc={['open', 'paused'].includes(r.status) ? '可在「招聘看板」中为该需求添加候选人。' : undefined} action={['open', 'paused'].includes(r.status) && can('recruiting:read') ? <Button onClick={() => nav('/recruiting/pipeline')}>前往招聘看板</Button> : undefined} /> : (detail.applications || []).map((a: any) => (
                  <Card key={a.id} className="card-pad" onClick={() => { setDetailId(null); nav(`/recruiting/pipeline?application=${a.id}`); }}>
                    <div className="row-between">
                      <div className="row gap-4">
                        <Avatar name={a.candidate_name} color={a.avatar_color} size={34} />
                        <div>
                          <div className="strong">{a.candidate_name}</div>
                          <div className="text-xs muted">{a.current_title || '—'}{a.current_company ? ` · ${a.current_company}` : ''}</div>
                        </div>
                      </div>
                      <Badge tone="blue">{(a.stage && ({ applied: '已投递', screening: '筛选中', interview: '面试中', offer: 'Offer 中', hired: '已录用', rejected: '已淘汰', withdrawn: '已放弃' } as any)[a.stage]) || a.stage}</Badge>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </>
        )}
      </Drawer>

      <Modal open={!!confirm} onClose={() => setConfirm(null)} title={confirm?.title} width={440}
        footer={<><Button onClick={() => setConfirm(null)}>取消</Button><Button variant={confirm?.danger ? 'danger' : 'primary'} onClick={async () => { const c = confirm; if (!c) return; setConfirm(null); await c.onOk(); }}>确认</Button></>}>
        <p style={{ margin: 0, lineHeight: 1.7, color: 'var(--ink-2)' }}>{confirm?.desc}</p>
      </Modal>
    </div>
  );
}

/** 审批流程可视化：步骤条 + 任务记录 + 流转事件，复用于需求与 Offer 详情。 */
export function WorkflowView({ wf }: { wf: any }) {
  const steps = (wf.tasks && wf.tasks.length ? wf.tasks : (wf.steps || []));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Card className="card-pad">
        <div className="row-between wrap gap-4">
          <div>
            <div className="text-xs muted">审批流程</div>
            <div className="strong" style={{ fontSize: 16 }}>{wf.definition_name || wf.definition_code}</div>
            <div className="text-sm muted mt-4">{wf.title}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <Badge tone={(WF_STATUS[wf.status] || {}).tone || 'gray'} dot>{(WF_STATUS[wf.status] || {}).label || wf.status}</Badge>
            <div className="text-xs muted mt-4">提交人：{wf.applicant_name || '—'} · {fmtDateTime(wf.submitted_at || wf.created_at)}</div>
          </div>
        </div>
        {wf.summary && <div className="note-box blue mt-4" style={{ marginTop: 12 }}>{wf.summary}</div>}
      </Card>

      <Section title="审批步骤">
        <Card className="card-pad">
          <div className="wf-steps">
            {steps.map((t: any, i: number) => {
              const st = TASK_STATUS_WF[t.status] || { label: t.status || '未开始', tone: 'gray' as const };
              const cls = t.status === 'approved' ? 'approved' : t.status === 'rejected' ? 'rejected' : t.status === 'pending' ? 'pending' : '';
              return (
                <div key={t.id || t.key || i} className={`wf-step ${cls}`}>
                  <div className="wf-ico">{t.status === 'approved' ? '✓' : t.status === 'rejected' ? '✕' : t.status === 'skipped' ? '–' : i + 1}</div>
                  <div className="grow">
                    <div className="row-between wrap gap-4">
                      <div className="wf-name">{t.step_name || t.name}{t.is_add_sign ? <span className="tag" style={{ marginLeft: 6 }}>加签</span> : null}</div>
                      <Badge tone={st.tone}>{st.label}</Badge>
                    </div>
                    <div className="wf-meta">
                      {t.assignee_name ? <>处理人：{t.assignee_name}{t.assignee_title ? `（${t.assignee_title}）` : ''}</> : (t.assignee_email ? <>处理人：{t.assignee_email}</> : '等待前序步骤完成')}
                      {t.acted_at ? ` · ${fmtDateTime(t.acted_at)}` : ''}
                    </div>
                    {t.comment && <div className="wf-comment">“{t.comment}”</div>}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      </Section>

      {(wf.events || []).length > 0 && (
        <Section title="流转记录">
          <Card className="card-pad">
            <div className="timeline">
              {[...wf.events].reverse().map((ev: any, i: number) => (
                <div className="tl-item" key={ev.id || i}>
                  <div className="tl-title">{ev.actor_name || '系统'} <span className="muted" style={{ fontWeight: 400 }}>{eventLabel(ev.action)}</span>{ev.step_name ? <span className="muted" style={{ fontWeight: 400 }}> · {ev.step_name}</span> : null}</div>
                  <div className="tl-meta">{fmtDateTime(ev.created_at)}{ev.actor_title ? ` · ${ev.actor_title}` : ''}</div>
                  {ev.comment && <div className="tl-body">{ev.comment}</div>}
                </div>
              ))}
            </div>
          </Card>
        </Section>
      )}
    </div>
  );
}

export function eventLabel(action?: string) {
  const map: Record<string, string> = {
    submit: '提交了审批', approved: '通过了审批', approve: '通过了审批', reject: '驳回了申请', rejected: '驳回了申请', transfer: '转交了审批', transferred: '转交了审批',
    add_sign: '发起了加签', added_sign: '发起了加签', withdraw: '撤回了审批', withdrawn: '撤回了审批', cancel: '取消了流程', auto_approve: '自动通过', start: '发起了流程', created: '创建了流程',
  };
  return map[action || ''] || action || '更新了流程';
}
