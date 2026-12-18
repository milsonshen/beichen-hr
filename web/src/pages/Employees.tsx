import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Plus, Search, Download, Upload, Pencil, UserCog, UserMinus, FileSpreadsheet, X, CheckCircle2, AlertCircle,
  Briefcase, History, IdCard, SlidersHorizontal, ChevronRight, Mail, Phone, MapPin, CalendarDays, RefreshCw,
} from 'lucide-react';
import { api, downloadFile, fmtDate, fmtDateTime, toDateInput, cn } from '../api';
import { useAuth } from '../auth';
import {
  Avatar, Badge, Button, Card, Desc, Drawer, EmptyState, ErrorState, Field, IconButton, Input, Modal, PageHeader,
  Pagination, Select, Spinner, Tabs, Textarea, useToast, Section, Segmented,
} from '../ui';
import { EMP_STATUS, EMPLOYMENT_TYPE, CHANGE_TYPE, ASSIGNEE_ROLE } from '../constants';

const AVATAR_COLORS = ['#4f46e5', '#0d9488', '#ec4899', '#d97706', '#2563eb', '#7c3aed', '#059669', '#dc2626', '#0891b2', '#9333ea'];

export default function Employees() {
  const { can } = useAuth();
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const [q, setQ] = useState(sp.get('q') || '');
  const [orgUnitId, setOrgUnitId] = useState(sp.get('orgUnitId') || '');
  const [status, setStatus] = useState('');
  const [employmentType, setEmploymentType] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [units, setUnits] = useState<any[]>([]);
  const [positions, setPositions] = useState<any[]>([]);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const r = await api('/api/employees', { query: { q, orgUnitId, status, employmentType, page, pageSize: 15 } });
      setData(r);
    } catch (e: any) { setError(e?.message || '加载失败'); } finally { setLoading(false); }
  }, [q, orgUnitId, status, employmentType, page]);

  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  useEffect(() => {
    api('/api/org/tree').then((r) => setUnits(r.units || [])).catch(() => {});
    api('/api/positions').then((r) => setPositions(r.items || [])).catch(() => {});
  }, []);
  useEffect(() => {
    if (sp.get('new') === '1' && can('employee:write')) {
      setCreateOpen(true);
      const next = new URLSearchParams(sp); next.delete('new'); setSp(next, { replace: true });
    }
  }, [sp, can, setSp]);

  const filtersActive = !!(q || orgUnitId || status || employmentType);
  function resetFilters() { setQ(''); setOrgUnitId(''); setStatus(''); setEmploymentType(''); setPage(1); }
  async function doExport() {
    setExporting(true);
    try {
      const qs = new URLSearchParams();
      if (q) qs.set('q', q); if (orgUnitId) qs.set('orgUnitId', orgUnitId); if (status) qs.set('status', status); if (employmentType) qs.set('employmentType', employmentType);
      await downloadFile(`/api/employees/export${qs.toString() ? '?' + qs.toString() : ''}`, `员工花名册_${new Date().toISOString().slice(0, 10)}.csv`);
      toast.success('导出成功');
    } catch (e: any) { toast.error(e?.message || '导出失败'); } finally { setExporting(false); }
  }

  const summary = data?.summary || {};
  const items: any[] = data?.items || [];

  return (
    <div className="page">
      <PageHeader title="员工档案" desc="集中管理员工基本信息、任职记录与异动历史，人员数据全程留痕。" actions={
        <>
          {can('employee:write') && <Button icon={<Upload size={15} />} onClick={() => setImportOpen(true)}>批量导入</Button>}
          <Button icon={<Download size={15} />} loading={exporting} onClick={doExport}>导出花名册</Button>
          {can('employee:write') && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setCreateOpen(true)}>新增员工</Button>}
        </>
      } />

      <div className="stat-grid emp-stat-grid">
        {[
          { key: '', label: '全部员工', value: summary.total ?? data?.total ?? 0, tone: 'gray' },
          { key: 'probation', label: '试用期', value: summary.probation ?? 0, tone: 'amber' },
          { key: 'active', label: '正式', value: summary.active ?? 0, tone: 'green' },
          { key: 'leave', label: '休假', value: summary.leave ?? 0, tone: 'blue' },
          { key: 'terminated', label: '已离职', value: summary.terminated ?? 0, tone: 'gray' },
        ].map((s) => (
          <button key={s.key} className="card" style={{ padding: '13px 16px', textAlign: 'left', cursor: 'pointer', borderColor: status === s.key ? '#818cf8' : undefined, boxShadow: status === s.key ? '0 0 0 3px rgba(99,102,241,.12)' : undefined }} onClick={() => { setStatus(s.key); setPage(1); }}>
            <div className="text-xs muted">{s.label}</div>
            <div className="row gap-8 mt-4"><span style={{ fontSize: 23, fontWeight: 700, lineHeight: 1.2 }}>{s.value}</span><span className="text-xs muted">人</span></div>
          </button>
        ))}
      </div>

      <div className="filters">
        <div className="search-box"><Search size={15} /><input className="input" placeholder="搜索姓名、工号、手机号或邮箱…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></div>
        <Select value={orgUnitId} onChange={(e) => { setOrgUnitId(e.target.value); setPage(1); }}>
          <option value="">全部组织</option>
          {units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </Select>
        <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">全部状态</option>{Object.entries(EMP_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </Select>
        <Select value={employmentType} onChange={(e) => { setEmploymentType(e.target.value); setPage(1); }}>
          <option value="">全部用工类型</option>{Object.entries(EMPLOYMENT_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        {filtersActive && <Button variant="ghost" size="sm" icon={<X size={14} />} onClick={resetFilters}>清除筛选</Button>}
        <span className="grow" />
        <span className="text-xs muted">共 {data?.total ?? 0} 人</span>
      </div>

      <Card className="list-card">
        {loading ? <Spinner label="正在加载员工档案…" /> : error ? <ErrorState message={error} onRetry={load} /> : items.length === 0 ? (
          <EmptyState title="没有找到符合条件的员工" desc={filtersActive ? '试试调整搜索关键词或筛选条件。' : '点击右上角「新增员工」建立第一份档案。'} action={filtersActive ? <Button onClick={resetFilters}>清除筛选</Button> : undefined} />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>员工</th><th>部门 / 职位</th><th>直属上级</th><th>用工类型</th><th>入职日期</th><th>状态</th><th>联系方式</th><th className="th-right">操作</th></tr></thead>
                <tbody>
                  {items.map((e) => (
                    <tr key={e.id} className="clickable" onClick={() => setDetailId(e.id)}>
                      <td><div className="user-cell"><Avatar name={e.name} color={e.avatar_color} size={34} /><div><div className="cell-main">{e.name}</div><div className="cell-sub mono">{e.employee_no}</div></div></div></td>
                      <td><div>{e.org_name || '—'}</div><div className="cell-sub">{e.position_name || '—'}{e.grade ? ` · ${e.grade}` : ''}</div></td>
                      <td>{e.manager_name || <span className="muted">—</span>}</td>
                      <td>{EMPLOYMENT_TYPE[e.employment_type] || e.employment_type}</td>
                      <td>{fmtDate(e.hire_date)}</td>
                      <td><Badge tone={(EMP_STATUS[e.status] || { tone: 'gray' }).tone as any} dot>{(EMP_STATUS[e.status] || { label: e.status }).label}</Badge></td>
                      <td><div className="text-xs muted">{e.phone || '—'}</div></td>
                      <td className="td-right"><IconButton title="查看档案" onClick={(ev) => { ev.stopPropagation(); setDetailId(e.id); }}><ChevronRight size={17} /></IconButton></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={data.page || page} pageSize={data.pageSize || 15} total={data.total || 0} onChange={setPage} />
          </>
        )}
      </Card>

      {detailId && <EmployeeDrawer id={detailId} onClose={() => setDetailId(null)} onChanged={load} units={units} positions={positions} />}
      {createOpen && <EmployeeFormModal mode="create" onClose={() => setCreateOpen(false)} onSaved={(id: string) => { setCreateOpen(false); load(); if (id) setDetailId(id); }} units={units} positions={positions} />}
      {importOpen && <ImportModal onClose={() => setImportOpen(false)} onDone={() => { setImportOpen(false); load(); }} />}
    </div>
  );
}

/* ==================== 详情抽屉 ==================== */
function EmployeeDrawer({ id, onClose, onChanged, units, positions }: any) {
  const { can } = useAuth();
  const toast = useToast();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('info');
  const [editOpen, setEditOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [termOpen, setTermOpen] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    api(`/api/employees/${id}`).then(setData).catch((e) => toast.error(e?.message || '加载员工详情失败')).finally(() => setLoading(false));
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const e = data?.employee;
  const canWrite = can('employee:write');

  return (
    <>
      <Drawer open onClose={onClose} width={760} title={loading && !data ? '加载中…' : e ? <span className="row gap-8"><Avatar name={e.name} color={e.avatar_color} size={34} />{e.name}</span> : '员工详情'}
        subtitle={e ? <><span className="mono">{e.employee_no}</span><span>·</span><span>{e.position_name}</span><span>·</span><span>{e.org_name}</span><Badge tone={(EMP_STATUS[e.status] || { tone: 'gray' }).tone as any} dot>{(EMP_STATUS[e.status] || { label: e.status }).label}</Badge></> : undefined}
        footer={e && canWrite ? (
          <>
            {e.status !== 'terminated' && <Button variant="danger" icon={<UserMinus size={15} />} onClick={() => setTermOpen(true)}>办理离职</Button>}
            <Button icon={<UserCog size={15} />} disabled={e.status === 'terminated'} onClick={() => setAssignOpen(true)}>调整任职</Button>
            <Button variant="primary" icon={<Pencil size={15} />} onClick={() => setEditOpen(true)}>编辑资料</Button>
          </>
        ) : undefined}>
        {loading && !data ? <Spinner label="加载员工档案…" /> : !e ? <ErrorState message="未找到员工" onRetry={load} /> : (
          <>
            <div className="card card-pad" style={{ marginBottom: 14 }}>
              <div className="row gap-16 wrap" style={{ alignItems: 'center' }}>
                <Avatar name={e.name} color={e.avatar_color} size={56} />
                <div className="grow">
                  <div className="row gap-8 wrap"><h3 style={{ fontSize: 18, fontWeight: 650 }}>{e.name}</h3><span className="text-sm muted">{e.gender === 'male' ? '男' : e.gender === 'female' ? '女' : ''}</span></div>
                  <div className="text-sm muted mt-4">{e.org_path ? e.org_path.split('/').filter(Boolean).length > 1 ? `${e.org_name}` : e.org_name : e.org_name} · {e.position_name} {e.grade ? `· ${e.grade}` : ''}</div>
                </div>
                <div className="row gap-16">
                  <div><div className="text-xs muted">入职日期</div><div className="text-sm strong mt-4">{fmtDate(e.hire_date)}</div></div>
                  <div><div className="text-xs muted">司龄</div><div className="text-sm strong mt-4">{calcTenure(e.hire_date)}</div></div>
                </div>
              </div>
              <div className="divider" />
              <div className="row wrap gap-24 text-sm">
                <span className="row gap-6"><Mail size={14} color="#94a3b8" />{e.email || '—'}</span>
                <span className="row gap-6"><Phone size={14} color="#94a3b8" />{e.phone || '—'}</span>
                <span className="row gap-6"><MapPin size={14} color="#94a3b8" />{e.work_location || '—'}</span>
                <span className="row gap-6"><Briefcase size={14} color="#94a3b8" />{EMPLOYMENT_TYPE[e.employment_type] || e.employment_type}</span>
              </div>
            </div>

            <Tabs value={tab} onChange={setTab} tabs={[
              { key: 'info', label: '基本信息', icon: <IdCard size={15} /> },
              { key: 'assignments', label: '任职记录', count: data.assignments?.length || 0, icon: <Briefcase size={15} /> },
              { key: 'events', label: '异动事件', count: data.events?.length || 0, icon: <History size={15} /> },
              { key: 'custom', label: '自定义字段', count: data.custom_fields?.length || 0, icon: <SlidersHorizontal size={15} /> },
            ]} />

            {tab === 'info' && (
              <div className="card card-pad">
                <Desc cols={2} items={[
                  { label: '姓名', value: e.name }, { label: '性别', value: e.gender === 'male' ? '男' : e.gender === 'female' ? '女' : e.gender || '—' },
                  { label: '员工工号', value: <span className="mono">{e.employee_no}</span> }, { label: '职级', value: e.grade || '—' },
                  { label: '所属部门', value: e.org_name || '—' }, { label: '职位', value: e.position_name || '—' },
                  { label: '直属上级', value: e.manager_name || '—' }, { label: '工作地点', value: e.work_location || '—' },
                  { label: '手机号', value: e.phone || '—' }, { label: '邮箱', value: e.email || '—' },
                  { label: '入职日期', value: fmtDate(e.hire_date) }, { label: '用工类型', value: EMPLOYMENT_TYPE[e.employment_type] || e.employment_type },
                  { label: '出生日期', value: e.birth_date ? fmtDate(e.birth_date) : '—' }, { label: '最高学历', value: e.education || '—' },
                  { label: '毕业院校', value: e.school || '—' }, { label: '专业', value: e.major || '—' },
                  { label: '证件类型', value: e.id_type || '—' }, { label: '证件号码', value: e.id_number || '—' },
                  { label: '紧急联系人', value: e.emergency_contact || '—' }, { label: '紧急联系电话', value: e.emergency_phone || '—' },
                ]} />
                {e.sensitive_masked && <div className="note-box mt-16 text-xs">🔒 证件号码、出生日期等敏感字段已按权限脱敏显示。</div>}
                {e.status === 'terminated' && (
                  <div className="note-box red mt-16">
                    <div className="strong">已办理离职</div>
                    <div className="mt-4">离职日期：{fmtDate(e.terminated_at)} · 原因：{e.termination_reason || '—'}</div>
                  </div>
                )}
              </div>
            )}

            {tab === 'assignments' && (
              <div>
                {(data.assignments || []).length === 0 ? <Card><EmptyState title="暂无任职记录" /></Card> : (data.assignments || []).map((a: any, i: number) => (
                  <div key={a.id} className="iv-card" style={{ borderLeft: `3px solid ${i === 0 ? '#6366f1' : '#cbd5e1'}` }}>
                    <div className="iv-head">
                      <div className="row gap-8"><span className="iv-title">{a.position_name || a.job_title}</span><Badge tone={a.change_type === 'hire' ? 'indigo' : a.change_type === 'promotion' ? 'green' : a.change_type === 'demotion' ? 'red' : a.change_type === 'regularization' ? 'teal' : 'blue'}>{CHANGE_TYPE[a.change_type] || a.change_type}</Badge>{a.effective_to === null && <Badge tone="green" dot>当前任职</Badge>}</div>
                      <span className="text-xs muted">{fmtDate(a.effective_from)} {a.effective_to ? `→ ${fmtDate(a.effective_to)}` : '至今'}</span>
                    </div>
                    <div className="iv-meta">
                      <span><Briefcase size={13} />{a.org_name || '—'}</span>
                      <span>职级 {a.grade || '—'}</span>
                      <span>上级 {a.manager_name || '—'}</span>
                      <span>{EMPLOYMENT_TYPE[a.employment_type] || a.employment_type}</span>
                    </div>
                    {(a.change_reason || a.created_by_name) && <div className="text-xs muted mt-8">{a.change_reason || '—'} · 操作人 {a.created_by_name || '系统'}</div>}
                  </div>
                ))}
              </div>
            )}

            {tab === 'events' && (
              <div className="card card-pad">
                {(data.events || []).length === 0 ? <EmptyState title="暂无事件记录" /> : (
                  <div className="timeline">
                    {(data.events || []).map((ev: any) => (
                      <div key={ev.id} className="tl-item">
                        <div className="row gap-8 wrap"><span className="tl-title">{ev.title}</span><span className="tag" style={{ fontSize: 11 }}>{CHANGE_TYPE[ev.event_type] || ev.event_type}</span></div>
                        <div className="tl-meta">{fmtDate(ev.effective_date)} · {ev.actor_name || '系统'}</div>
                        {ev.description && <div className="tl-body">{ev.description}</div>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'custom' && (
              <div className="card card-pad">
                {(data.custom_fields || []).length === 0 ? <EmptyState title="暂无自定义字段" desc="管理员可在「系统设置 → 自定义字段」中为员工档案添加扩展字段。" /> : (
                  <Desc cols={2} items={(data.custom_fields || []).map((f: any) => ({ label: f.label, value: renderCustomValue(f, e.custom?.[f.key]) }))} />
                )}
              </div>
            )}
          </>
        )}
      </Drawer>

      {editOpen && e && <EmployeeFormModal mode="edit" employee={e} onClose={() => setEditOpen(false)} onSaved={() => { setEditOpen(false); load(); onChanged?.(); }} units={units} positions={positions} />}
      {assignOpen && e && <AssignmentModal employee={e} units={units} positions={positions} onClose={() => setAssignOpen(false)} onSaved={() => { setAssignOpen(false); load(); onChanged?.(); }} />}
      {termOpen && e && <TerminateModal employee={e} onClose={() => setTermOpen(false)} onSaved={() => { setTermOpen(false); load(); onChanged?.(); }} />}
    </>
  );
}

function renderCustomValue(f: any, v: any) {
  if (v === undefined || v === null || v === '') return <span className="muted">未填写</span>;
  if (f.field_type === 'boolean') return v ? '是' : '否';
  if (f.field_type === 'date') return fmtDate(v);
  return String(v);
}
function calcTenure(hire?: string) {
  if (!hire) return '—';
  const start = new Date(hire); const now = new Date();
  let months = (now.getFullYear() - start.getFullYear()) * 12 + (now.getMonth() - start.getMonth());
  if (now.getDate() < start.getDate()) months -= 1;
  if (months < 0) return '未入职';
  const y = Math.floor(months / 12), m = months % 12;
  if (y === 0) return `${m} 个月`;
  return m ? `${y} 年 ${m} 个月` : `${y} 年`;
}

/* ==================== 新增 / 编辑 ==================== */
function EmployeeFormModal({ mode, employee, onClose, onSaved, units, positions }: any) {
  const toast = useToast();
  const { can } = useAuth();
  const e = employee || {};
  const [form, setForm] = useState<any>({
    name: e.name || '', employee_no: e.employee_no || '', gender: e.gender || '', phone: e.phone || '', email: e.email || '',
    hire_date: toDateInput(e.hire_date) || new Date().toISOString().slice(0, 10), employment_type: e.employment_type || 'full_time', status: e.status || 'probation',
    org_unit_id: e.current_org_unit_id || '', position_id: e.current_position_id || '', manager_id: e.current_manager_id || '',
    work_location: e.work_location || '上海', education: e.education || '', school: e.school || '', major: e.major || '', grade: e.grade || '',
    emergency_contact: e.emergency_contact || '', emergency_phone: e.emergency_phone || '', birth_date: toDateInput(e.birth_date),
    id_type: e.id_type || '', id_number: e.id_number || '',
  });
  const [custom, setCustom] = useState<Record<string, any>>(e.custom || {});
  const [defs, setDefs] = useState<any[]>([]);
  const [people, setPeople] = useState<any[]>([]);
  const [saving, setSaving] = useState(false);
  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));

  useEffect(() => {
    api('/api/custom-fields', { query: { entityType: 'employee', active: 1 } }).then((r) => setDefs(r.items || [])).catch(() => {});
    api('/api/employees', { query: { pageSize: 500, status: 'active' } }).then((r) => setPeople(r.items || [])).catch(() => {});
  }, []);

  async function save() {
    if (!form.name.trim()) { toast.error('请填写姓名'); return; }
    if (mode === 'create') {
      if (!form.hire_date) { toast.error('请选择入职日期'); return; }
      if (!form.org_unit_id || !form.position_id) { toast.error('请选择所属部门与职位'); return; }
    }
    if (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) { toast.error('邮箱格式不正确'); return; }
    setSaving(true);
    try {
      const cleanCustom: Record<string, any> = {};
      for (const d of defs) { const v = custom[d.key]; if (v !== undefined && v !== '') cleanCustom[d.key] = d.field_type === 'number' ? Number(v) : v; }
      let body: any;
      if (mode === 'create') {
        body = { name: form.name.trim(), hire_date: form.hire_date, org_unit_id: form.org_unit_id, position_id: form.position_id, employment_type: form.employment_type, status: form.status, work_location: form.work_location || undefined, custom: cleanCustom };
        if (form.employee_no.trim()) body.employee_no = form.employee_no.trim();
        if (form.gender) body.gender = form.gender;
        if (form.phone.trim()) body.phone = form.phone.trim();
        if (form.email.trim()) body.email = form.email.trim();
        if (form.manager_id) body.manager_id = form.manager_id;
        if (form.education.trim()) body.education = form.education.trim();
        if (form.grade.trim()) body.grade = form.grade.trim();
        const r = await api('/api/employees', { method: 'POST', body });
        toast.success(`员工 ${form.name} 已建档`);
        onSaved(r?.id || r?.employee?.id || r?.employee_id || null);
      } else {
        body = { name: form.name.trim(), custom: cleanCustom };
        for (const k of ['gender', 'phone', 'email', 'education', 'school', 'major', 'work_location', 'grade', 'emergency_contact', 'emergency_phone']) {
          if (form[k] !== (e[k] || '')) body[k] = form[k].trim() === '' ? null : form[k].trim();
        }
        if (form.birth_date && form.birth_date !== toDateInput(e.birth_date)) body.birth_date = form.birth_date;
        if (can('employee:sensitive')) { if (form.id_type !== (e.id_type || '')) body.id_type = form.id_type.trim() || null; if (form.id_number !== (e.id_number || '')) body.id_number = form.id_number.trim() || null; }
        await api(`/api/employees/${e.id}`, { method: 'PATCH', body });
        toast.success('员工资料已更新'); onSaved(e.id);
      }
    } catch (err: any) { toast.error(err?.message || '保存失败'); } finally { setSaving(false); }
  }

  return (
    <Modal open onClose={onClose} title={mode === 'create' ? '新增员工' : `编辑资料 · ${e.name}`} subtitle={mode === 'create' ? '建档后可通过「调整任职」办理转正、调岗与晋升' : '仅可修改基本信息；部门、职位与状态请通过「调整任职」办理'} width={700}
      footer={<><Button onClick={onClose}>取消</Button><Button variant="primary" loading={saving} onClick={save}>{mode === 'create' ? '创建档案' : '保存修改'}</Button></>}>
      <div className="form-grid">
        <Field label="姓名" required><Input value={form.name} onChange={(ev) => set('name', ev.target.value)} /></Field>
        <Field label="工号" hint={mode === 'create' ? '留空自动生成' : '工号不可修改'}><Input className="mono" value={form.employee_no} disabled={mode === 'edit'} onChange={(ev) => set('employee_no', ev.target.value)} placeholder="如：EMP-0025" /></Field>
        <Field label="性别"><Select value={form.gender} onChange={(ev) => set('gender', ev.target.value)}><option value="">未填写</option><option value="male">男</option><option value="female">女</option><option value="other">其他</option></Select></Field>
        <Field label="手机号"><Input value={form.phone} onChange={(ev) => set('phone', ev.target.value)} /></Field>
        <Field label="邮箱"><Input type="email" value={form.email} onChange={(ev) => set('email', ev.target.value)} /></Field>
        {mode === 'create' ? (
          <>
            <Field label="入职日期" required><Input type="date" value={form.hire_date} onChange={(ev) => set('hire_date', ev.target.value)} /></Field>
            <Field label="所属部门" required><Select value={form.org_unit_id} onChange={(ev) => set('org_unit_id', ev.target.value)}><option value="">请选择部门</option>{units.map((u: any) => <option key={u.id} value={u.id}>{u.name}（{u.code}）</option>)}</Select></Field>
            <Field label="职位" required><Select value={form.position_id} onChange={(ev) => set('position_id', ev.target.value)}><option value="">请选择职位</option>{positions.filter((p: any) => p.status !== 'inactive').map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
            <Field label="直属上级"><Select value={form.manager_id} onChange={(ev) => set('manager_id', ev.target.value)}><option value="">暂不指定</option>{people.filter((p: any) => p.status !== 'terminated').map((p: any) => <option key={p.id} value={p.id}>{p.name} · {p.position_name || ''}</option>)}</Select></Field>
            <Field label="用工类型"><Select value={form.employment_type} onChange={(ev) => set('employment_type', ev.target.value)}>{Object.entries(EMPLOYMENT_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
            <Field label="初始状态"><Select value={form.status} onChange={(ev) => set('status', ev.target.value)}><option value="probation">试用期</option><option value="active">正式</option><option value="leave">休假</option></Select></Field>
          </>
        ) : (
          <>
            <Field label="工作地点"><Input value={form.work_location} onChange={(ev) => set('work_location', ev.target.value)} /></Field>
            <Field label="职级"><Input value={form.grade} onChange={(ev) => set('grade', ev.target.value)} /></Field>
            <Field label="最高学历"><Input value={form.education} onChange={(ev) => set('education', ev.target.value)} /></Field>
            <Field label="毕业院校"><Input value={form.school} onChange={(ev) => set('school', ev.target.value)} /></Field>
            <Field label="专业"><Input value={form.major} onChange={(ev) => set('major', ev.target.value)} /></Field>
            {can('employee:sensitive') && <Field label="出生日期"><Input type="date" value={form.birth_date} onChange={(ev) => set('birth_date', ev.target.value)} /></Field>}
            <Field label="紧急联系人"><Input value={form.emergency_contact} onChange={(ev) => set('emergency_contact', ev.target.value)} /></Field>
            <Field label="紧急联系电话"><Input value={form.emergency_phone} onChange={(ev) => set('emergency_phone', ev.target.value)} /></Field>
            {can('employee:sensitive') && <><Field label="证件类型"><Input value={form.id_type} onChange={(ev) => set('id_type', ev.target.value)} /></Field><Field label="证件号码"><Input value={form.id_number} onChange={(ev) => set('id_number', ev.target.value)} /></Field></>}
          </>
        )}
        {defs.length > 0 && (
          <div className="col-span-full">
            <div className="divider" />
            <div className="panel-title"><SlidersHorizontal size={14} /> 扩展信息</div>
            <div className="form-grid">
              {defs.map((d) => (
                <Field key={d.id} label={d.label} required={d.required}>
                  {d.field_type === 'select' ? (
                    <Select value={custom[d.key] ?? ''} onChange={(ev) => setCustom((c) => ({ ...c, [d.key]: ev.target.value }))}><option value="">未选择</option>{(d.options || []).map((o: string) => <option key={o} value={o}>{o}</option>)}</Select>
                  ) : d.field_type === 'textarea' ? (
                    <Textarea value={custom[d.key] ?? ''} onChange={(ev) => setCustom((c) => ({ ...c, [d.key]: ev.target.value }))} style={{ minHeight: 60 }} />
                  ) : d.field_type === 'boolean' ? (
                    <Select value={custom[d.key] === true ? 'true' : custom[d.key] === false ? 'false' : ''} onChange={(ev) => setCustom((c) => ({ ...c, [d.key]: ev.target.value === '' ? '' : ev.target.value === 'true' }))}><option value="">未选择</option><option value="true">是</option><option value="false">否</option></Select>
                  ) : (
                    <Input type={d.field_type === 'number' ? 'number' : d.field_type === 'date' ? 'date' : 'text'} value={custom[d.key] ?? ''} onChange={(ev) => setCustom((c) => ({ ...c, [d.key]: ev.target.value }))} />
                  )}
                </Field>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ==================== 调整任职 ==================== */
function AssignmentModal({ employee, units, positions, onClose, onSaved }: any) {
  const toast = useToast();
  const [people, setPeople] = useState<any[]>([]);
  const [form, setForm] = useState<any>({
    change_type: employee.status === 'probation' ? 'regularization' : 'transfer', effective_from: new Date().toISOString().slice(0, 10),
    org_unit_id: employee.current_org_unit_id || '', position_id: employee.current_position_id || '', manager_id: employee.current_manager_id || '',
    grade: employee.grade || '', employment_type: employee.employment_type || 'full_time', change_reason: '',
  });
  const [saving, setSaving] = useState(false);
  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));
  useEffect(() => { api('/api/employees', { query: { pageSize: 500, status: 'active' } }).then((r) => setPeople(r.items || [])).catch(() => {}); }, []);
  const isReg = form.change_type === 'regularization';

  async function save() {
    if (!form.effective_from) { toast.error('请选择生效日期'); return; }
    setSaving(true);
    try {
      const body: any = { change_type: form.change_type, effective_from: form.effective_from };
      if (form.change_reason.trim()) body.change_reason = form.change_reason.trim();
      if (!isReg) {
        if (form.org_unit_id !== (employee.current_org_unit_id || '')) body.org_unit_id = form.org_unit_id;
        if (form.position_id !== (employee.current_position_id || '')) body.position_id = form.position_id;
        if (form.manager_id !== (employee.current_manager_id || '')) body.manager_id = form.manager_id || null;
        if (form.grade !== (employee.grade || '')) body.grade = form.grade.trim() || null;
        if (form.employment_type !== employee.employment_type) body.employment_type = form.employment_type;
        if (!['org_unit_id', 'position_id', 'manager_id', 'grade', 'employment_type'].some((k) => k in body)) { toast.error('请至少调整一项任职信息（部门、职位、上级、职级或用工类型）'); setSaving(false); return; }
      }
      await api(`/api/employees/${employee.id}/assignments`, { method: 'POST', body });
      toast.success(isReg ? '转正办理成功' : '任职调整已生效'); onSaved();
    } catch (e: any) { toast.error(e?.message || '操作失败'); } finally { setSaving(false); }
  }

  return (
    <Modal open onClose={onClose} title={`调整任职 · ${employee.name}`} subtitle="变更会生成新的任职记录与异动事件，历史记录完整保留" width={620}
      footer={<><Button onClick={onClose}>取消</Button><Button variant="primary" loading={saving} onClick={save}>确认生效</Button></>}>
      <div className="form-grid">
        <Field label="变更类型" required>
          <Select value={form.change_type} onChange={(e) => set('change_type', e.target.value)}>
            <option value="regularization">转正（仅试用期员工）</option>
            <option value="transfer">调岗</option><option value="promotion">晋升</option><option value="demotion">降职</option><option value="adjustment">任职调整</option>
          </Select>
        </Field>
        <Field label="生效日期" required hint="不早于入职日期与最近一次任职生效日"><Input type="date" value={form.effective_from} onChange={(e) => set('effective_from', e.target.value)} /></Field>
        {isReg ? (
          <div className="col-span-full"><div className="note-box green text-sm">转正后员工状态将变为「正式」，原任职记录结束并生成新的任职记录。</div></div>
        ) : (
          <>
            <Field label="所属部门"><Select value={form.org_unit_id} onChange={(e) => set('org_unit_id', e.target.value)}>{units.map((u: any) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></Field>
            <Field label="职位"><Select value={form.position_id} onChange={(e) => set('position_id', e.target.value)}>{positions.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
            <Field label="直属上级"><Select value={form.manager_id} onChange={(e) => set('manager_id', e.target.value)}><option value="">无上级</option>{people.filter((p: any) => p.id !== employee.id).map((p: any) => <option key={p.id} value={p.id}>{p.name} · {p.position_name || ''}</option>)}</Select></Field>
            <Field label="职级"><Input value={form.grade} onChange={(e) => set('grade', e.target.value)} placeholder="如：P6" /></Field>
            <Field label="用工类型"><Select value={form.employment_type} onChange={(e) => set('employment_type', e.target.value)}>{Object.entries(EMPLOYMENT_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          </>
        )}
        <Field label="变更原因" className="col-span-full"><Textarea value={form.change_reason} onChange={(e) => set('change_reason', e.target.value)} placeholder="请说明本次调整的原因（选填）" style={{ minHeight: 70 }} /></Field>
      </div>
    </Modal>
  );
}

/* ==================== 离职 ==================== */
function TerminateModal({ employee, onClose, onSaved }: any) {
  const toast = useToast();
  const [effective_date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  async function save() {
    if (reason.trim().length < 2) { toast.error('请填写离职原因（至少 2 个字）'); return; }
    if (!window.confirm(`确认为「${employee.name}」办理离职？该操作会结束当前任职并变更员工状态。`)) return;
    setSaving(true);
    try {
      const body: any = { reason: reason.trim() };
      if (effective_date) body.effective_date = effective_date;
      await api(`/api/employees/${employee.id}/terminate`, { method: 'POST', body });
      toast.success('离职手续已办理'); onSaved();
    } catch (e: any) { toast.error(e?.message || '办理失败'); } finally { setSaving(false); }
  }
  return (
    <Modal open onClose={onClose} title={`办理离职 · ${employee.name}`} width={480} footer={<><Button onClick={onClose}>取消</Button><Button variant="danger" loading={saving} onClick={save}>确认办理离职</Button></>}>
      <div className="note-box amber mb-16 text-sm">离职生效后，员工的当前任职将结束，状态变更为「已离职」。历史档案与任职记录仍会保留。</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <Field label="离职生效日期" hint="不能晚于今天"><Input type="date" value={effective_date} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="离职原因" required><Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="如：个人发展原因、协商解除等" /></Field>
      </div>
    </Modal>
  );
}

/* ==================== 批量导入 ==================== */
function ImportModal({ onClose, onDone }: any) {
  const toast = useToast();
  const [csv, setCsv] = useState('');
  const [dry, setDry] = useState<any>(null);
  const [result, setResult] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const SAMPLE = '姓名,部门编码,职位编码,入职日期,性别,手机,邮箱,用工类型,工作地点,学历\n张小明,RD-BE,BE-001,2027-01-04,男,13800001234,zhangxm@beichen.tech,full_time,上海,本科';

  function pickFile(f: File | null) {
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => { setCsv(String(reader.result || '').replace(/^\uFEFF/, '')); setDry(null); setResult(null); };
    reader.readAsText(f, 'utf-8');
  }
  async function validate() {
    if (!csv.trim()) { toast.error('请粘贴或上传 CSV 内容'); return; }
    setBusy(true); setResult(null);
    try {
      const r = await api('/api/employees/import', { method: 'POST', body: { csv, dryRun: true } });
      setDry(r);
      if (r.invalid === 0) toast.success(`校验通过，共 ${r.valid} 条可导入`); else toast.info(`校验完成：${r.valid} 条有效，${r.invalid} 条有问题`);
    } catch (e: any) { toast.error(e?.message || '校验失败'); } finally { setBusy(false); }
  }
  async function commit() {
    if (!dry) { toast.error('请先校验数据'); return; }
    setBusy(true);
    try {
      const r = await api('/api/employees/import', { method: 'POST', body: { csv, dryRun: false } });
      setResult(r);
      toast.success(`成功导入 ${r.imported ?? r.items?.length ?? 0} 名员工`);
    } catch (e: any) { toast.error(e?.message || '导入失败'); } finally { setBusy(false); }
  }

  return (
    <Modal open onClose={onClose} title="批量导入员工" subtitle="通过 CSV 一次建档多名员工；请先校验，再正式导入" width={720}
      footer={result ? <Button variant="primary" onClick={onDone}>完成</Button> : <><Button onClick={onClose}>取消</Button><Button loading={busy} onClick={validate}>① 校验数据</Button><Button variant="primary" disabled={!dry || dry.invalid > 0 || dry.valid === 0} loading={busy} onClick={commit}>② 确认导入{dry ? `（${dry.valid} 条）` : ''}</Button></>}>
      {result ? (
        <div style={{ textAlign: 'center', padding: '18px 0' }}>
          <div className="empty-icon" style={{ margin: '0 auto 12px', background: 'var(--green-50)', color: 'var(--green)' }}><CheckCircle2 size={28} /></div>
          <h3 style={{ fontSize: 17 }}>导入完成</h3>
          <p className="muted mt-4">成功导入 <b className="text-green">{result.imported ?? result.items?.length ?? 0}</b> 名员工，档案与入职事件已同步生成。</p>
        </div>
      ) : (
        <>
          <div className="note-box blue mb-12 text-sm">
            <div className="strong mb-4">CSV 列说明</div>
            <div>必填列：<span className="mono">姓名, 部门编码, 职位编码, 入职日期</span>（日期格式 YYYY-MM-DD）</div>
            <div>可选列：<span className="mono">性别, 手机, 邮箱, 用工类型, 工作地点, 学历</span>；部门/职位编码需已存在于系统。</div>
          </div>
          <div className="row gap-8 mb-8">
            <Button size="sm" icon={<Upload size={14} />} onClick={() => fileRef.current?.click()}>选择 CSV 文件</Button>
            <input ref={fileRef} type="file" accept=".csv,text/csv" style={{ display: 'none' }} onChange={(e) => pickFile(e.target.files?.[0] || null)} />
            <Button size="sm" variant="ghost" onClick={() => { setCsv(SAMPLE); setDry(null); }}>填入示例行</Button>
            <span className="text-xs muted">或直接从 Excel 复制粘贴到下方文本框</span>
          </div>
          <Textarea value={csv} onChange={(e) => { setCsv(e.target.value); setDry(null); }} placeholder="在此粘贴 CSV 内容…" style={{ minHeight: 130, fontFamily: 'monospace', fontSize: 12.5 }} />
          {dry && (
            <div className="mt-12">
              <div className="row gap-8 mb-8">
                <Badge tone="green">有效 {dry.valid}</Badge>
                <Badge tone={dry.invalid > 0 ? 'red' : 'gray'}>无效 {dry.invalid}</Badge>
                <span className="text-xs muted">共 {dry.total} 条数据</span>
              </div>
              {dry.errors?.length > 0 && (
                <div className="note-box red mb-8" style={{ maxHeight: 130, overflowY: 'auto' }}>
                  {dry.errors.map((er: any, i: number) => <div key={i} className="text-sm"><AlertCircle size={13} style={{ verticalAlign: -2, marginRight: 4 }} />第 {er.row ?? er.line ?? er.index ?? '?'} 行：{er.message || er.error || JSON.stringify(er)}</div>)}
                </div>
              )}
              {dry.preview?.length > 0 && (
                <div className="table-wrap" style={{ border: '1px solid var(--line)', maxHeight: 190, overflowY: 'auto' }}>
                  <table className="table table-compact">
                    <thead><tr><th>姓名</th><th>部门编码</th><th>职位编码</th><th>入职日期</th><th>性别</th><th>手机</th></tr></thead>
                    <tbody>{dry.preview.map((r: any, i: number) => <tr key={i}><td>{r.name || r['姓名']}</td><td className="mono">{r.org_code || r['部门编码']}</td><td className="mono">{r.position_code || r['职位编码']}</td><td>{r.hire_date || r['入职日期']}</td><td>{r.gender || r['性别'] || '—'}</td><td>{r.phone || r['手机'] || '—'}</td></tr>)}</tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
