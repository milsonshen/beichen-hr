import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Plus, Search, Send, Pencil, Trash2, XCircle, RotateCcw, CheckCircle2, X, ChevronRight, FileSignature, Banknote, CalendarDays, Rocket, Eye,
  FileText, Briefcase, Users, ChevronLeft, ListChecks,
} from 'lucide-react';
import { api, fmtDate, fmtDateTime, fmtMoney, toDateInput } from '../api';
import { useAuth } from '../auth';
import {
  PageHeader, Button, Card, Badge, Tabs, Modal, Drawer, Field, Input, Select, Textarea, Spinner, ErrorState, EmptyState, Pagination, useToast, Desc, Section, Avatar,
} from '../ui';
import { OFFER_STATUS, EMPLOYMENT_TYPE, STAGE_MAP } from '../constants';
import { WorkflowView } from './Requisitions';

const PAGE_SIZE = 10;

const EMPTY_OFFER = {
  application_id: '', job_title: '', grade: '', salary_monthly: '', salary_months: 12, bonus_target: '', employment_type: 'full_time',
  probation_months: 3, planned_hire_date: '', location: '', offer_letter: '', expires_at: '',
};

const EMPTY_TEMPLATE = {
  id: '', name: '', job_title: '', grade: '', salary_monthly: '', salary_months: 12, bonus_target: '', employment_type: 'full_time',
  probation_months: 3, location: '', validity_days: 7, body_template: '',
};

const EMPTY_BATCH = {
  job_title: '', grade: '', salary_monthly: '', salary_months: '', bonus_target: '', location: '', planned_hire_date: '',
};

const BATCH_STEPS = ['选择需求与候选人', '模板与覆盖字段', '预览确认', '发放结果'];

const PLACEHOLDER_HINT = '支持占位符：{{姓名}} {{职位}} {{职级}} {{月薪}} {{年薪}} {{入职日期}} {{有效期}} {{公司}}';

export default function Offers() {
  const toast = useToast();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const { can } = useAuth();
  const writable = can('offer:write');

  const [data, setData] = useState<any>({ items: [], total: 0, counts: {} });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');

  const [detailId, setDetailId] = useState<string | null>(sp.get('focus'));
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [drawerTab, setDrawerTab] = useState('info');
  const [acting, setActing] = useState('');

  const [apps, setApps] = useState<any[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState<any>(EMPTY_OFFER);
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState<{ title: string; desc: string; danger?: boolean; okText?: string; onOk: () => Promise<void> } | null>(null);
  const [respondOpen, setRespondOpen] = useState(false);
  const [respondDecision, setRespondDecision] = useState<'accepted' | 'declined'>('accepted');
  const [respondNote, setRespondNote] = useState('');
  const [responding, setResponding] = useState(false);

  /* ---------------- Offer 模板 ---------------- */
  const [tplOpen, setTplOpen] = useState(false);
  const [tpls, setTpls] = useState<any[]>([]);
  const [tplForm, setTplForm] = useState<any>(EMPTY_TEMPLATE);
  const [tplSaving, setTplSaving] = useState(false);
  const [tplLoading, setTplLoading] = useState(false);

  /* ---------------- 批量发放 ---------------- */
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchStep, setBatchStep] = useState(1);
  const [batchReqs, setBatchReqs] = useState<any[]>([]);
  const [batchReqId, setBatchReqId] = useState('');
  const [batchApps, setBatchApps] = useState<any[]>([]);
  const [batchAppsLoading, setBatchAppsLoading] = useState(false);
  const [batchSel, setBatchSel] = useState<string[]>([]);
  const [batchTplId, setBatchTplId] = useState('');
  const [batchForm, setBatchForm] = useState<any>(EMPTY_BATCH);
  const [batchSend, setBatchSend] = useState(false);
  const [batchSubmitting, setBatchSubmitting] = useState(false);
  const [batchResult, setBatchResult] = useState<any>(null);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setData(await api('/api/offers', { query: { q, status, page, pageSize: PAGE_SIZE } })); }
    catch (e: any) { setError(e?.message || '加载失败'); } finally { setLoading(false); }
  }, [q, status, page]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setPage(1); }, [q, status]);

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    try { setDetail(await api(`/api/offers/${id}`)); }
    catch (e: any) { toast.error(e?.message || '加载 Offer 详情失败'); }
    finally { setDetailLoading(false); }
  }, [toast]);

  function openDetail(id: string) { setDetailId(id); setDetail(null); setDrawerTab('info'); loadDetail(id); }
  function closeDetail() {
    setDetailId(null);
    if (sp.get('focus')) { sp.delete('focus'); setSp(sp, { replace: true }); }
  }
  async function refreshAll(id?: string | null) {
    await load();
    const target = id ?? detailId;
    if (target) await loadDetail(target);
  }

  const eligibleApps = useCallback(async () => {
    try {
      const r = await api('/api/applications', { query: { status: 'active', pageSize: 500 } });
      const list = (r.items || []).filter((a: any) => ['interview', 'offer'].includes(a.stage));
      setApps(list);
      return list;
    } catch { return []; }
  }, []);

  // 从招聘看板 / 通知跳转过来
  useEffect(() => {
    const createApp = sp.get('create');
    if (createApp) {
      (async () => {
        const list = await eligibleApps();
        const found = list.find((a: any) => a.id === createApp);
        if (found) {
          sp.delete('create'); setSp(sp, { replace: true });
          openCreate(found);
        } else {
          toast.info('该应聘申请当前不在可创建 Offer 的阶段');
        }
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function blankForm(app?: any): any {
    const d = new Date(); d.setDate(d.getDate() + 30);
    return {
      ...EMPTY_OFFER, application_id: app?.id || '', job_title: app?.requisition_title || app?.title || '', grade: app?.req_grade || '',
      employment_type: app?.req_employment_type || 'full_time', location: app?.req_location || '',
      salary_monthly: app?.salary_min && app?.salary_max ? String(Math.round((Number(app.salary_min) + Number(app.salary_max)) / 2)) : '',
      planned_hire_date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
    };
  }

  async function openCreate(app?: any) {
    setEditing(null);
    const list = await eligibleApps();
    if (app) setForm(blankForm(app));
    else setForm(blankForm(list[0]));
    setFormOpen(true);
  }

  async function pickApplication(id: string) {
    setForm((p: any) => ({ ...p, application_id: id }));
    if (!id) return;
    try {
      const r = await api(`/api/applications/${id}`);
      const a = r.application;
      setForm((p: any) => ({
        ...p, job_title: p.job_title || a.requisition_title || '', grade: p.grade || a.req_grade || '',
        employment_type: a.req_employment_type || 'full_time', location: p.location || a.req_location || '',
        salary_monthly: p.salary_monthly || (a.salary_min && a.salary_max ? String(Math.round((Number(a.salary_min) + Number(a.salary_max)) / 2)) : ''),
      }));
    } catch {}
  }

  /* ---------------- Offer 模板：读写 ---------------- */
  function toTemplateForm(t: any) {
    return {
      ...EMPTY_TEMPLATE, ...t,
      grade: t.grade || '', location: t.location || '', body_template: t.body_template || '',
      salary_monthly: t.salary_monthly ?? '', bonus_target: t.bonus_target ?? '',
      salary_months: t.salary_months || 12, probation_months: t.probation_months ?? 3, validity_days: t.validity_days ?? 7,
    };
  }

  const loadTemplates = useCallback(async () => {
    setTplLoading(true);
    try {
      const r = await api('/api/offer-templates');
      const list = r.items || [];
      setTpls(list);
      return list;
    } catch (e: any) {
      toast.error(e?.message || '加载 Offer 模板失败');
      return [];
    } finally {
      setTplLoading(false);
    }
  }, [toast]);

  async function openTemplates() {
    setTplOpen(true);
    const list = await loadTemplates();
    setTplForm(list[0] ? toTemplateForm(list[0]) : { ...EMPTY_TEMPLATE });
  }

  function newTemplate() { setTplForm({ ...EMPTY_TEMPLATE }); }
  function pickTemplate(t: any) { setTplForm(toTemplateForm(t)); }
  function setTF(k: string, v: any) { setTplForm((p: any) => ({ ...p, [k]: v })); }

  async function saveTemplate() {
    if (!tplForm.name.trim()) { toast.error('请填写模板名称'); return; }
    if (!tplForm.job_title.trim()) { toast.error('请填写职位名称'); return; }
    const body: any = {
      name: tplForm.name.trim(), job_title: tplForm.job_title.trim(), grade: tplForm.grade || null,
      salary_monthly: Number(tplForm.salary_monthly || 0), salary_months: Number(tplForm.salary_months || 12),
      bonus_target: tplForm.bonus_target === '' ? 0 : Number(tplForm.bonus_target), employment_type: tplForm.employment_type,
      probation_months: Number(tplForm.probation_months ?? 3), location: tplForm.location || null,
      validity_days: Number(tplForm.validity_days || 7), body_template: tplForm.body_template || null,
    };
    setTplSaving(true);
    try {
      if (tplForm.id) {
        await api(`/api/offer-templates/${tplForm.id}`, { method: 'PATCH', body });
        toast.success('Offer 模板已更新');
      } else {
        await api('/api/offer-templates', { method: 'POST', body });
        toast.success('Offer 模板已创建');
      }
      const list = await loadTemplates();
      const keep = tplForm.id ? list.find((t: any) => t.id === tplForm.id) : list[0];
      setTplForm(keep ? toTemplateForm(keep) : { ...EMPTY_TEMPLATE });
    } catch (e: any) {
      toast.error(e?.message || '保存 Offer 模板失败');
    } finally {
      setTplSaving(false);
    }
  }

  async function removeTemplate() {
    const id = tplForm.id;
    if (!id) return;
    try {
      await api(`/api/offer-templates/${id}`, { method: 'DELETE' });
      toast.success('Offer 模板已删除');
      const list = await loadTemplates();
      setTplForm(list[0] ? toTemplateForm(list[0]) : { ...EMPTY_TEMPLATE });
    } catch (e: any) {
      toast.error(e?.message || '删除 Offer 模板失败');
    }
  }

  /* ---------------- 批量发放 ---------------- */
  async function loadBatchReqs() {
    try {
      const r = await api('/api/requisitions', { query: { pageSize: 200 } });
      setBatchReqs((r.items || []).filter((x: any) => ['open', 'paused'].includes(x.status)));
    } catch (e: any) {
      toast.error(e?.message || '加载招聘需求失败');
    }
  }

  async function openBatch() {
    setBatchOpen(true);
    setBatchStep(1);
    setBatchResult(null);
    setBatchReqId('');
    setBatchApps([]);
    setBatchSel([]);
    setBatchTplId('');
    setBatchForm({ ...EMPTY_BATCH });
    setBatchSend(false);
    await Promise.all([loadTemplates(), loadBatchReqs()]);
  }

  async function pickBatchReq(id: string) {
    setBatchReqId(id);
    setBatchSel([]);
    setBatchApps([]);
    if (!id) return;
    setBatchAppsLoading(true);
    try {
      const r = await api(`/api/requisitions/${id}`);
      setBatchApps((r.applications || []).filter((a: any) => a.status === 'active'));
    } catch (e: any) {
      toast.error(e?.message || '加载候选人失败');
    } finally {
      setBatchAppsLoading(false);
    }
  }

  function toggleCandidate(id: string) {
    setBatchSel((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  }
  function toggleAllCandidates() {
    setBatchSel((p) => (p.length === batchApps.length ? [] : batchApps.map((a: any) => a.candidate_id)));
  }

  function pickBatchTpl(id: string) {
    setBatchTplId(id);
    const t = tpls.find((x: any) => x.id === id);
    if (!t) { setBatchForm({ ...EMPTY_BATCH }); return; }
    setBatchForm({
      job_title: t.job_title || '', grade: t.grade || '',
      salary_monthly: Number(t.salary_monthly || 0) > 0 ? String(t.salary_monthly) : '',
      salary_months: String(t.salary_months || 12),
      bonus_target: Number(t.bonus_target || 0) > 0 ? String(t.bonus_target) : '',
      location: t.location || '', planned_hire_date: '',
    });
  }
  function setBF(k: string, v: any) { setBatchForm((p: any) => ({ ...p, [k]: v })); }

  const batchPreview = useMemo(() => {
    const t = tpls.find((x: any) => x.id === batchTplId);
    const jobTitle = batchForm.job_title || t?.job_title || '';
    const monthly = batchForm.salary_monthly !== '' ? Number(batchForm.salary_monthly) : Number(t?.salary_monthly || 0);
    const months = batchForm.salary_months !== '' ? Number(batchForm.salary_months) : Number(t?.salary_months || 12);
    const bonus = batchForm.bonus_target !== '' ? Number(batchForm.bonus_target) : Number(t?.bonus_target || 0);
    return { jobTitle, monthly, months, bonus, annual: monthly * months + bonus };
  }, [batchForm, batchTplId, tpls]);

  async function submitBatch() {
    if (!batchReqId) { toast.error('请选择招聘需求'); return; }
    if (batchSel.length === 0) { toast.error('请至少选择一位候选人'); return; }
    const overrides: any = {};
    if (batchForm.job_title.trim()) overrides.job_title = batchForm.job_title.trim();
    if (batchForm.grade.trim()) overrides.grade = batchForm.grade.trim();
    if (batchForm.salary_monthly !== '') overrides.salary_monthly = Number(batchForm.salary_monthly);
    if (batchForm.salary_months !== '') overrides.salary_months = Number(batchForm.salary_months);
    if (batchForm.bonus_target !== '') overrides.bonus_target = Number(batchForm.bonus_target);
    if (batchForm.location.trim()) overrides.location = batchForm.location.trim();
    if (batchForm.planned_hire_date) overrides.planned_hire_date = batchForm.planned_hire_date;
    setBatchSubmitting(true);
    try {
      const r = await api('/api/offers/batch', {
        method: 'POST',
        body: {
          template_id: batchTplId || null, requisition_id: batchReqId, candidate_ids: batchSel,
          overrides, send: batchSend,
        },
      });
      setBatchResult(r);
      setBatchStep(4);
      const ok = (r.created || []).length;
      const bad = (r.failed || []).length;
      if (bad) toast.error(`批量发放完成：成功 ${ok} 条，失败 ${bad} 条`);
      else toast.success(`已为 ${ok} 位候选人${batchSend ? '发出' : '创建'} Offer`);
      await load();
    } catch (e: any) {
      toast.error(e?.message || '批量发放失败');
    } finally {
      setBatchSubmitting(false);
    }
  }

  function openEdit(o: any) {
    setEditing(o);
    setForm({
      ...EMPTY_OFFER, ...o, application_id: o.application_id || '',
      salary_monthly: o.salary_monthly ?? '', salary_months: o.salary_months || 12, bonus_target: o.bonus_target ?? '', probation_months: o.probation_months ?? 3,
      planned_hire_date: toDateInput(o.planned_hire_date), expires_at: o.expires_at ? toDateInput(o.expires_at) : '', offer_letter: o.offer_letter || '',
      job_title: o.job_title || '', grade: o.grade || '', location: o.location || '',
    });
    setFormOpen(true);
  }
  function setF(k: string, v: any) { setForm((p: any) => ({ ...p, [k]: v })); }

  const annualPreview = useMemo(() => {
    const m = Number(form.salary_monthly) || 0; const n = Number(form.salary_months) || 12; const b = Number(form.bonus_target) || 0;
    return m * n + b;
  }, [form.salary_monthly, form.salary_months, form.bonus_target]);

  async function save() {
    if (!form.application_id) { toast.error('请选择应聘申请'); return; }
    if (!form.job_title.trim()) { toast.error('请填写 Offer 职位名称'); return; }
    if (!form.salary_monthly || Number(form.salary_monthly) < 1000) { toast.error('请填写有效的月薪（不低于 1000 元）'); return; }
    if (!form.planned_hire_date) { toast.error('请选择预计入职日期'); return; }
    const body: any = {
      job_title: form.job_title.trim(), grade: form.grade || null, salary_monthly: Number(form.salary_monthly), salary_months: Number(form.salary_months) || 12,
      bonus_target: form.bonus_target === '' ? 0 : Number(form.bonus_target), employment_type: form.employment_type, probation_months: Number(form.probation_months ?? 3),
      planned_hire_date: form.planned_hire_date, location: form.location || null, offer_letter: form.offer_letter || null,
      expires_at: form.expires_at ? new Date(`${form.expires_at}T23:59:59`).toISOString() : null,
    };
    setSaving(true);
    try {
      if (editing) { await api(`/api/offers/${editing.id}`, { method: 'PATCH', body }); toast.success('Offer 已更新'); setFormOpen(false); await refreshAll(editing.id); }
      else { const r = await api('/api/offers', { method: 'POST', body: { ...body, application_id: form.application_id } }); toast.success(`已创建 Offer ${r.offer_no || ''}`); setFormOpen(false); await load(); openDetail(r.id); }
    } catch (e: any) { toast.error(e?.message || '保存失败'); } finally { setSaving(false); }
  }

  async function action(id: string, act: string, okMsg: string) {
    setActing(act);
    try { const r = await api(`/api/offers/${id}/${act}`, { method: 'POST' }); toast.success(okMsg); await refreshAll(id); return r; }
    catch (e: any) { toast.error(e?.message || '操作失败'); return null; } finally { setActing(''); }
  }

  async function submitRespond() {
    if (!detailId) return;
    setResponding(true);
    try {
      const r = await api(`/api/offers/${detailId}/respond`, { method: 'POST', body: { decision: respondDecision, note: respondNote || null } });
      setRespondOpen(false);
      if (respondDecision === 'accepted') toast.success(`候选人已接受 Offer，已自动创建入职流程 ${r.case_no || ''}`);
      else toast.success('已记录候选人拒绝 Offer');
      await refreshAll(detailId);
    } catch (e: any) { toast.error(e?.message || '操作失败'); } finally { setResponding(false); }
  }

  async function removeOffer(id: string) {
    try { await api(`/api/offers/${id}`, { method: 'DELETE' }); toast.success('草稿已删除'); closeDetail(); await load(); }
    catch (e: any) { toast.error(e?.message || '删除失败'); }
  }

  const counts = data.counts || {};
  const tabs = [
    { key: '', label: '全部', count: counts.all },
    { key: 'draft', label: '草稿', count: counts.draft },
    { key: 'pending_approval', label: '审批中', count: counts.pending_approval },
    { key: 'approved', label: '待发出', count: counts.approved },
    { key: 'sent', label: '已发出', count: counts.sent },
    { key: 'accepted', label: '已接受', count: counts.accepted },
    { key: 'declined', label: '已拒绝', count: counts.declined },
    { key: 'rejected', label: '已驳回', count: counts.rejected },
  ];

  const o: any = detail?.offer;
  const wf: any = detail?.workflow;

  return (
    <div className="page">
      <PageHeader eyebrow="OFFER MANAGEMENT" title="Offer 管理" desc="从薪酬方案、多级审批到候选人确认，全流程线上闭环；接受 Offer 后自动发起入职流程。"
        actions={writable ? (
          <div className="row gap-8 wrap">
            <Button variant="secondary" icon={<FileText size={16} />} onClick={openTemplates}>Offer 模板</Button>
            <Button variant="primary" icon={<Briefcase size={16} />} onClick={openBatch}>批量发放</Button>
            <Button variant="primary" icon={<Plus size={16} />} onClick={() => openCreate()}>创建 Offer</Button>
          </div>
        ) : undefined} />

      <div className="filters">
        <div className="search-box"><Search size={15} /><Input placeholder="搜索 Offer 编号、候选人、职位…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      </div>

      <Tabs tabs={tabs} value={status} onChange={setStatus} />

      <Card>
        {loading ? <Spinner label="正在加载 Offer…" /> : error ? <ErrorState message={error} onRetry={load} /> : data.items.length === 0 ? (
          <EmptyState title="暂无 Offer" desc={q || status ? '换个筛选条件试试' : '当候选人进入面试或 Offer 阶段后，可为其创建 Offer 并发起审批。'} icon={<FileSignature size={26} />}
            action={writable && !q && !status ? <Button variant="primary" icon={<Plus size={15} />} onClick={() => openCreate()}>创建 Offer</Button> : undefined} />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>候选人</th><th>Offer 职位 / 部门</th><th>年薪方案</th><th>预计入职</th><th>审批</th><th>状态</th><th>有效期至</th><th></th></tr></thead>
                <tbody>
                  {data.items.map((it: any) => {
                    const st = OFFER_STATUS[it.status] || { label: it.status, tone: 'gray' as const };
                    return (
                      <tr key={it.id} className="clickable" onClick={() => openDetail(it.id)}>
                        <td>
                          <div className="user-cell">
                            <Avatar name={it.candidate_name} color={it.avatar_color} size={36} />
                            <div><div className="cell-main">{it.candidate_name}</div><div className="cell-sub mono">{it.offer_no}</div></div>
                          </div>
                        </td>
                        <td><div className="cell-main" style={{ fontWeight: 500 }}>{it.job_title}</div><div className="cell-sub">{it.org_name || '—'}{it.grade ? ` · ${it.grade}` : ''}</div></td>
                        <td>
                          <div className="cell-main strong">{fmtMoney(it.annual_salary)}</div>
                          <div className="cell-sub">月薪 ¥{Number(it.salary_monthly || 0).toLocaleString('zh-CN')} × {it.salary_months || 12} 个月{Number(it.bonus_target) ? ` + 奖金 ${fmtMoney(it.bonus_target)}` : ''}</div>
                        </td>
                        <td>{fmtDate(it.planned_hire_date)}</td>
                        <td>{it.workflow_id ? <Badge tone={it.approval_status === 'approved' ? 'green' : it.approval_status === 'rejected' ? 'red' : 'amber'}>{it.approval_status === 'approved' ? '已通过' : it.approval_status === 'rejected' ? '已驳回' : it.approval_status === 'withdrawn' ? '已撤回' : '审批中'}</Badge> : <span className="muted">—</span>}</td>
                        <td><Badge tone={st.tone} dot>{st.label}</Badge></td>
                        <td className="text-sm">{it.expires_at ? fmtDate(it.expires_at) : '—'}</td>
                        <td onClick={(e) => e.stopPropagation()}><div className="row gap-4" style={{ justifyContent: 'flex-end' }}><Button size="sm" variant="ghost" icon={<ChevronRight size={14} />} onClick={() => openDetail(it.id)}>详情</Button></div></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div style={{ padding: '0 16px 12px' }}><Pagination page={data.page || page} pageSize={PAGE_SIZE} total={data.total || 0} onChange={setPage} /></div>
          </>
        )}
      </Card>

      {/* Offer 模板 */}
      <Modal open={tplOpen} onClose={() => !tplSaving && setTplOpen(false)} title="Offer 模板" subtitle="维护可复用的 Offer 模板，批量发放时一键套用职位、薪资与正文" width={920}
        footer={<>
          <Button onClick={() => setTplOpen(false)} disabled={tplSaving}>关闭</Button>
          {tplForm.id && <Button variant="danger" icon={<Trash2 size={15} />} onClick={() => setConfirm({ title: '删除 Offer 模板', desc: `确认删除模板「${tplForm.name}」？已生成的 Offer 不受影响。`, danger: true, okText: '确认删除', onOk: removeTemplate })}>删除模板</Button>}
          <Button variant="primary" loading={tplSaving} onClick={saveTemplate}>{tplForm.id ? '保存修改' : '创建模板'}</Button>
        </>}>
        <div style={{ display: 'grid', gridTemplateColumns: '236px 1fr', gap: 20, alignItems: 'start' }}>
          {/* 左：模板列表 */}
          <div>
            <Button size="sm" variant="secondary" icon={<Plus size={14} />} onClick={newTemplate} style={{ width: '100%' }}>新建模板</Button>
            <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 430, overflowY: 'auto' }}>
              {tplLoading ? <Spinner label="加载模板…" /> : tpls.length === 0 ? (
                <EmptyState title="暂无 Offer 模板" desc="新建模板后，批量发放可一键套用职位、薪资与正文。" icon={<FileText size={24} />} />
              ) : tpls.map((t: any) => (
                <div key={t.id} role="button" tabIndex={0}
                  onClick={() => pickTemplate(t)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickTemplate(t); } }}
                  style={{
                    cursor: 'pointer', padding: '9px 11px', borderRadius: 10,
                    border: `1px solid ${tplForm.id === t.id ? 'var(--primary)' : 'var(--line)'}`,
                    background: tplForm.id === t.id ? 'var(--primary-50)' : '#fff',
                  }}>
                  <div className="cell-main">{t.name}</div>
                  <div className="cell-sub">{t.job_title}{t.grade ? ` · ${t.grade}` : ''}</div>
                  <div className="cell-sub">月薪 ¥{Number(t.salary_monthly || 0).toLocaleString('zh-CN')} · 试用期 {t.probation_months ?? 0} 个月</div>
                </div>
              ))}
            </div>
          </div>
          {/* 右：模板表单 */}
          <div>
            {tplForm.id ? (
              <div className="row-between" style={{ marginBottom: 12 }}>
                <span className="text-sm muted">正在编辑模板 #{String(tplForm.id).slice(0, 8)}</span>
                <Button size="sm" variant="ghost" onClick={newTemplate}>改为新建</Button>
              </div>
            ) : (
              <div className="note-box blue" style={{ marginBottom: 12 }}>正在新建模板，填写后点击右下角「创建模板」保存。</div>
            )}
            <div className="form-grid">
              <Field label="模板名称" required hint="租户内唯一，重名无法保存">
                <Input value={tplForm.name} onChange={(e) => setTF('name', e.target.value)} placeholder="如：技术序列 P6 标准 Offer" />
              </Field>
              <Field label="职位名称" required>
                <Input value={tplForm.job_title} onChange={(e) => setTF('job_title', e.target.value)} placeholder="如：高级后端开发工程师" />
              </Field>
              <Field label="职级">
                <Input value={tplForm.grade} onChange={(e) => setTF('grade', e.target.value)} placeholder="如：P6" />
              </Field>
              <Field label="工作地点">
                <Input value={tplForm.location} onChange={(e) => setTF('location', e.target.value)} placeholder="如：上海" />
              </Field>
              <Field label="月薪（元）" required hint="批量发放时的默认月薪，可被覆盖">
                <Input type="number" min={0} step={500} value={tplForm.salary_monthly} onChange={(e) => setTF('salary_monthly', e.target.value)} placeholder="如：30000" />
              </Field>
              <Field label="年薪月数" required hint="年薪 = 月薪 × 月数 + 目标奖金">
                <Select value={String(tplForm.salary_months)} onChange={(e) => setTF('salary_months', e.target.value)}>
                  {[12, 13, 14, 15, 16, 18, 24].map((n) => <option key={n} value={n}>{n} 个月</option>)}
                </Select>
              </Field>
              <Field label="目标奖金（元）">
                <Input type="number" min={0} step={1000} value={tplForm.bonus_target} onChange={(e) => setTF('bonus_target', e.target.value)} placeholder="如：60000" />
              </Field>
              <Field label="用工类型">
                <Select value={tplForm.employment_type} onChange={(e) => setTF('employment_type', e.target.value)}>
                  {Object.entries(EMPLOYMENT_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select>
              </Field>
              <Field label="试用期（月）">
                <Select value={String(tplForm.probation_months)} onChange={(e) => setTF('probation_months', e.target.value)}>
                  {[0, 1, 2, 3, 4, 6].map((n) => <option key={n} value={n}>{n === 0 ? '无试用期' : `${n} 个月`}</option>)}
                </Select>
              </Field>
              <Field label="Offer 有效期（天）" required hint="发出后自动计算到期时间，取值 1~90 天">
                <Input type="number" min={1} max={90} value={tplForm.validity_days} onChange={(e) => setTF('validity_days', e.target.value)} />
              </Field>
              <Field label="Offer 正文模板" className="col-span-2" hint={PLACEHOLDER_HINT}>
                <Textarea rows={7} value={tplForm.body_template} onChange={(e) => setTF('body_template', e.target.value)}
                  placeholder={'{{姓名}}，您好：\n\n我们很高兴地邀请您加入{{公司}}，担任「{{职位}}」一职（职级 {{职级}}），月薪 {{月薪}}，税前年薪约 {{年薪}}。\n\n请于 {{入职日期}} 前确认，Offer 有效期至 {{有效期}}。'} />
              </Field>
              <div className="col-span-2">
                <div className="note-box">正文模板留空时，系统按默认文案自动生成 Offer 信件（同样支持上述占位符）。</div>
              </div>
            </div>
          </div>
        </div>
      </Modal>

      {/* 批量发放 */}
      <Modal open={batchOpen} onClose={() => !batchSubmitting && setBatchOpen(false)} title="批量发放 Offer" subtitle="选择招聘需求与候选人，套用模板一次性生成 Offer" width={960}
        footer={batchStep === 4 ? (
          <>
            <Button onClick={() => setBatchOpen(false)}>完成</Button>
            <Button variant="secondary" onClick={() => { setBatchStep(1); setBatchResult(null); setBatchSel([]); }}>再发一批</Button>
          </>
        ) : (
          <>
            {batchStep > 1 && <Button icon={<ChevronLeft size={15} />} onClick={() => setBatchStep((s) => s - 1)} disabled={batchSubmitting}>上一步</Button>}
            {batchStep < 3
              ? <Button variant="primary" onClick={() => setBatchStep((s) => s + 1)} disabled={batchStep === 1 && (!batchReqId || batchSel.length === 0)}>下一步</Button>
              : <Button variant="primary" icon={<Send size={15} />} loading={batchSubmitting} onClick={submitBatch}>{batchSend ? '确认并发出' : '确认创建'}</Button>}
          </>
        )}>
        <div className="row gap-4 wrap" style={{ marginBottom: 16 }}>
          {BATCH_STEPS.map((s, i) => (
            <span key={s} className="tag" style={{
              background: batchStep === i + 1 ? 'var(--primary)' : undefined,
              color: batchStep === i + 1 ? '#fff' : undefined,
              border: 'none',
            }}>{i + 1}. {s}</span>
          ))}
        </div>

        {batchStep === 1 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <Field label="招聘需求" required hint="仅列出招聘中 / 已暂停的招聘需求">
              <Select value={batchReqId} onChange={(e) => pickBatchReq(e.target.value)}>
                <option value="">请选择招聘需求</option>
                {batchReqs.map((r: any) => <option key={r.id} value={r.id}>{r.req_no} · {r.title}（{r.org_name || '—'}）</option>)}
              </Select>
            </Field>
            {batchReqId && (batchAppsLoading ? <Spinner label="正在加载候选人…" /> : batchApps.length === 0 ? (
              <EmptyState title="该需求下暂无可发放的候选人" desc="只有应聘进行中（active）的候选人才能生成 Offer。" icon={<Users size={24} />} />
            ) : (
              <>
                <div className="bulk-bar">
                  <ListChecks size={15} />
                  <span>已选 <b>{batchSel.length}</b> / {batchApps.length} 位候选人</span>
                  <div className="grow" />
                  <Button size="sm" variant="secondary" onClick={toggleAllCandidates}>{batchSel.length === batchApps.length ? '取消全选' : '全选'}</Button>
                </div>
                <div className="table-wrap" style={{ maxHeight: 320, overflowY: 'auto' }}>
                  <table className="table table-compact">
                    <thead>
                      <tr><th style={{ width: 36 }}><input type="checkbox" checked={batchSel.length === batchApps.length && batchApps.length > 0} onChange={toggleAllCandidates} aria-label="全选候选人" /></th><th>候选人</th><th>当前职位 / 公司</th><th>年限</th><th>期望月薪</th><th>阶段</th></tr>
                    </thead>
                    <tbody>
                      {batchApps.map((a: any) => (
                        <tr key={a.id}>
                          <td><input type="checkbox" checked={batchSel.includes(a.candidate_id)} onChange={() => toggleCandidate(a.candidate_id)} aria-label={`选择 ${a.candidate_name}`} /></td>
                          <td>
                            <div className="user-cell">
                              <Avatar name={a.candidate_name} color={a.avatar_color} size={28} />
                              <div><div className="cell-main">{a.candidate_name}</div><div className="cell-sub">{a.email || a.phone || '—'}</div></div>
                            </div>
                          </td>
                          <td><div className="cell-main">{a.current_title || '—'}</div><div className="cell-sub">{a.current_company || '—'}</div></td>
                          <td>{a.years_experience != null ? `${a.years_experience} 年` : '—'}</td>
                          <td>{a.expected_salary ? `¥${Number(a.expected_salary).toLocaleString('zh-CN')}` : '—'}</td>
                          <td><Badge tone={STAGE_MAP[a.stage]?.tone || 'gray'}>{STAGE_MAP[a.stage]?.label || a.stage}</Badge></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ))}
          </div>
        )}

        {batchStep === 2 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <Field label="Offer 模板" hint="可选：模板提供职位、薪资、试用期与有效期的默认值">
              <Select value={batchTplId} onChange={(e) => pickBatchTpl(e.target.value)}>
                <option value="">不使用模板（按招聘需求信息生成）</option>
                {tpls.map((t: any) => <option key={t.id} value={t.id}>{t.name} · {t.job_title} · 月薪 ¥{Number(t.salary_monthly || 0).toLocaleString('zh-CN')}</option>)}
              </Select>
            </Field>
            {batchTplId && (() => {
              const t = tpls.find((x: any) => x.id === batchTplId);
              if (!t) return null;
              return (
                <div className="note-box blue">
                  模板「{t.name}」：职位 {t.job_title}，月薪 ¥{Number(t.salary_monthly || 0).toLocaleString('zh-CN')}，试用期 {t.probation_months ?? 0} 个月，有效期 {t.validity_days ?? 7} 天。下方留空的字段沿用模板或招聘需求的值。
                </div>
              );
            })()}
            <div className="form-grid">
              <Field label="职位名称" hint="留空则使用模板 / 招聘需求的职位">
                <Input value={batchForm.job_title} onChange={(e) => setBF('job_title', e.target.value)} placeholder="如：高级后端开发工程师" />
              </Field>
              <Field label="职级" hint="留空则使用模板的职级">
                <Input value={batchForm.grade} onChange={(e) => setBF('grade', e.target.value)} placeholder="如：P6" />
              </Field>
              <Field label="月薪（元）" hint="留空则使用模板月薪；模板未填时取需求薪资区间中值">
                <Input type="number" min={0} step={500} value={batchForm.salary_monthly} onChange={(e) => setBF('salary_monthly', e.target.value)} placeholder="如：30000" />
              </Field>
              <Field label="年薪月数" hint="留空则使用模板的月数">
                <Select value={String(batchForm.salary_months)} onChange={(e) => setBF('salary_months', e.target.value)}>
                  <option value="">默认（{tpls.find((x: any) => x.id === batchTplId)?.salary_months || 12} 个月）</option>
                  {[12, 13, 14, 15, 16, 18, 24].map((n) => <option key={n} value={n}>{n} 个月</option>)}
                </Select>
              </Field>
              <Field label="目标奖金（元）" hint="留空则使用模板的奖金">
                <Input type="number" min={0} step={1000} value={batchForm.bonus_target} onChange={(e) => setBF('bonus_target', e.target.value)} placeholder="如：60000" />
              </Field>
              <Field label="工作地点" hint="留空则使用模板 / 需求的工作地点">
                <Input value={batchForm.location} onChange={(e) => setBF('location', e.target.value)} placeholder="如：上海" />
              </Field>
              <Field label="预计入职日期" className="col-span-2" hint="留空则使用需求的期望入职日期（无则默认今天 + 30 天）">
                <Input type="date" value={batchForm.planned_hire_date} onChange={(e) => setBF('planned_hire_date', e.target.value)} />
              </Field>
            </div>
          </div>
        )}

        {batchStep === 3 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="note-box indigo">
              将为 <b>{batchSel.length}</b> 位候选人生成 Offer：职位「{batchPreview.jobTitle || '（按招聘需求）'}」，月薪 ¥{Number(batchPreview.monthly || 0).toLocaleString('zh-CN')}，预计年薪 {fmtMoney(batchPreview.annual)}。{batchSend ? '创建后将立即发出（状态：已发出），并记录一条邮件投递日志。' : '创建后为草稿状态，可逐条走审批流程。'}
            </div>
            <div className="table-wrap" style={{ maxHeight: 260, overflowY: 'auto' }}>
              <table className="table table-compact">
                <thead><tr><th>候选人</th><th>当前职位</th><th>生成职位</th><th>月薪</th><th>预计年薪</th><th>初始状态</th></tr></thead>
                <tbody>
                  {batchApps.filter((a: any) => batchSel.includes(a.candidate_id)).map((a: any) => (
                    <tr key={a.id}>
                      <td><div className="cell-main">{a.candidate_name}</div><div className="cell-sub">{a.current_company || '—'}</div></td>
                      <td>{a.current_title || '—'}</td>
                      <td>{batchPreview.jobTitle || '—'}</td>
                      <td>¥{Number(batchPreview.monthly || 0).toLocaleString('zh-CN')}</td>
                      <td className="strong">{fmtMoney(batchPreview.annual)}</td>
                      <td><Badge tone={batchSend ? 'indigo' : 'gray'}>{batchSend ? '将直接发出' : '将保存为草稿'}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <label className="row gap-4 text-sm" style={{ cursor: 'pointer' }}>
              <input type="checkbox" checked={batchSend} onChange={(e) => setBatchSend(e.target.checked)} />
              创建后立即发放（跳过审批流程，直接发送给候选人并记录投递日志）
            </label>
          </div>
        )}

        {batchStep === 4 && batchResult && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className={`note-box ${(batchResult.failed || []).length ? 'amber' : 'green'}`}>
              批量发放完成：成功 <b>{(batchResult.created || []).length}</b> 条，失败 <b>{(batchResult.failed || []).length}</b> 条，共处理 {batchResult.total} 位候选人。
            </div>
            {(batchResult.created || []).length > 0 && (
              <div className="table-wrap" style={{ maxHeight: 220, overflowY: 'auto' }}>
                <table className="table table-compact">
                  <thead><tr><th>Offer 编号</th><th>候选人</th><th>职位</th><th>年薪</th><th>状态</th></tr></thead>
                  <tbody>
                    {batchResult.created.map((o: any) => (
                      <tr key={o.id} className="clickable" onClick={() => { setBatchOpen(false); openDetail(o.id); }}>
                        <td className="mono">{o.offer_no}</td>
                        <td>{o.candidate_name || '—'}</td>
                        <td>{o.job_title}</td>
                        <td>{fmtMoney(o.annual_salary)}</td>
                        <td><Badge tone={(OFFER_STATUS[o.status] || {}).tone || 'gray'} dot>{(OFFER_STATUS[o.status] || {}).label || o.status}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {(batchResult.failed || []).length > 0 && (
              <div>
                <div className="panel-title">失败明细</div>
                <div className="table-wrap">
                  <table className="table table-compact">
                    <thead><tr><th>候选人</th><th style={{ width: '55%' }}>失败原因</th></tr></thead>
                    <tbody>
                      {batchResult.failed.map((f: any) => (
                        <tr key={f.candidate_id}><td>{f.name}</td><td className="text-red">{f.message}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* 创建 / 编辑 Offer */}
      <Modal open={formOpen} onClose={() => !saving && setFormOpen(false)} title={editing ? '编辑 Offer' : '创建 Offer'} subtitle={editing ? `${editing.offer_no} · ${editing.candidate_name}` : '仅处于「面试中 / Offer 中」且应聘进行中的候选人可创建 Offer'} width={820}
        footer={<><Button onClick={() => setFormOpen(false)} disabled={saving}>取消</Button><Button variant="primary" loading={saving} onClick={save}>{editing ? '保存修改' : '保存草稿'}</Button></>}>
        <div className="form-grid">
          <Field label="应聘申请" required className="col-span-2" hint={editing ? 'Offer 创建后不可更换应聘申请' : '仅列出可创建 Offer 的在招候选人'}>
            <Select value={form.application_id} onChange={(e) => pickApplication(e.target.value)} disabled={!!editing}>
              <option value="">请选择候选人 / 应聘申请</option>
              {!editing && apps.map((a) => <option key={a.id} value={a.id}>{a.candidate_name} · {a.requisition_title}（{a.org_name}）</option>)}
              {editing && <option value={editing.application_id}>{editing.candidate_name} · {editing.requisition_title || editing.job_title}</option>}
            </Select>
          </Field>
          <Field label="Offer 职位名称" required><Input value={form.job_title} onChange={(e) => setF('job_title', e.target.value)} /></Field>
          <Field label="职级"><Input value={form.grade} onChange={(e) => setF('grade', e.target.value)} placeholder="如：P6" /></Field>
          <Field label="月薪（元）" required hint="税前月基本工资"><Input type="number" min={1000} step={500} value={form.salary_monthly} onChange={(e) => setF('salary_monthly', e.target.value)} /></Field>
          <Field label="发薪月数" required><Select value={form.salary_months} onChange={(e) => setF('salary_months', e.target.value)}>{[12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24].map((n) => <option key={n} value={n}>{n} 个月</option>)}</Select></Field>
          <Field label="目标奖金（元）" hint="年度目标奖金，计入年薪总额"><Input type="number" min={0} step={1000} value={form.bonus_target} onChange={(e) => setF('bonus_target', e.target.value)} placeholder="如：100000" /></Field>
          <Field label="用工类型"><Select value={form.employment_type} onChange={(e) => setF('employment_type', e.target.value)}>{Object.entries(EMPLOYMENT_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          <Field label="试用期（月）"><Select value={form.probation_months} onChange={(e) => setF('probation_months', e.target.value)}>{[0, 1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n === 0 ? '无试用期' : `${n} 个月`}</option>)}</Select></Field>
          <Field label="预计入职日期" required><Input type="date" value={form.planned_hire_date} onChange={(e) => setF('planned_hire_date', e.target.value)} /></Field>
          <Field label="工作地点"><Input value={form.location} onChange={(e) => setF('location', e.target.value)} /></Field>
          <Field label="Offer 有效期至" hint="留空则审批通过后发出时默认 7 天有效"><Input type="date" value={form.expires_at} onChange={(e) => setF('expires_at', e.target.value)} /></Field>
          <div className="col-span-2">
            <div className="note-box blue row-between wrap gap-4">
              <span><Banknote size={15} style={{ verticalAlign: -2 }} /> 预计年薪总额 <b style={{ fontSize: 18, marginLeft: 4 }}>{fmtMoney(annualPreview)}</b></span>
              <span className="text-xs muted">月薪 ¥{Number(form.salary_monthly || 0).toLocaleString('zh-CN')} × {form.salary_months || 12} 个月{Number(form.bonus_target) ? ` + 目标奖金 ${fmtMoney(Number(form.bonus_target))}` : ''}（最终以系统核算为准）</span>
            </div>
          </div>
          <Field label="Offer 信件正文" className="col-span-2" hint="可填写给候选人的录用说明、报到指引等，将展示在 Offer 详情与候选人确认页。">
            <Textarea rows={6} value={form.offer_letter} onChange={(e) => setF('offer_letter', e.target.value)} placeholder="亲爱的候选人：&#10;恭喜您通过我司面试，我们诚挚邀请您加入北辰科技……" />
          </Field>
        </div>
      </Modal>

      {/* 详情抽屉 */}
      <Drawer open={!!detailId} onClose={closeDetail} width={820}
        title={o ? <span className="row gap-4 wrap">{o.candidate_name}<Badge tone={(OFFER_STATUS[o.status] || {}).tone || 'gray'} dot>{(OFFER_STATUS[o.status] || {}).label || o.status}</Badge></span> : 'Offer 详情'}
        subtitle={o ? <span><span className="mono">{o.offer_no}</span> · {o.job_title} · {o.org_name}</span> : undefined}
        footer={o && writable ? (
          <div className="row-between wrap gap-4" style={{ width: '100%' }}>
            <div className="row gap-4">
              {o.status === 'draft' && <Button variant="danger" icon={<Trash2 size={15} />} onClick={() => setConfirm({ title: '删除 Offer 草稿', desc: '删除后不可恢复，确认删除？', danger: true, okText: '确认删除', onOk: () => removeOffer(o.id) })}>删除</Button>}
              {['pending_approval', 'approved', 'sent'].includes(o.status) && <Button variant="ghost" icon={<RotateCcw size={15} />} loading={acting === 'withdraw'} onClick={() => setConfirm({ title: '撤回 Offer', desc: o.status === 'sent' ? 'Offer 已发出，撤回后候选人将无法确认。确认撤回？' : '撤回后 Offer 回到草稿状态，可修改后重新提交审批。', danger: true, okText: '确认撤回', onOk: async () => { const r = await action(o.id, 'withdraw', 'Offer 已撤回'); } })}>撤回 Offer</Button>}
            </div>
            <div className="row gap-4 wrap">
              {['draft', 'rejected'].includes(o.status) && <Button icon={<Pencil size={15} />} onClick={() => openEdit(o)}>编辑</Button>}
              {['draft', 'rejected'].includes(o.status) && <Button variant="primary" icon={<Send size={15} />} loading={acting === 'submit'} onClick={() => setConfirm({ title: '提交 Offer 审批', desc: '提交后将按「Offer 审批」流程流转：用人部门负责人 → 人力资源负责人；年薪 ≥ 60 万增加总经理审批。确认提交？', okText: '提交审批', onOk: async () => { await action(o.id, 'submit', '已提交 Offer 审批'); } })}>提交审批</Button>}
              {o.status === 'approved' && <Button variant="primary" icon={<Send size={15} />} loading={acting === 'send'} onClick={() => setConfirm({ title: '发出 Offer', desc: '发出后候选人将收到 Offer 并可在有效期内确认接受或拒绝。确认发出？', okText: '确认发出', onOk: async () => { await action(o.id, 'send', 'Offer 已发出，等待候选人确认'); } })}>发出 Offer</Button>}
              {o.status === 'sent' && <><Button variant="secondary" icon={<X size={15} />} onClick={() => { setRespondDecision('declined'); setRespondNote(''); setRespondOpen(true); }}>候选人拒绝</Button><Button variant="primary" icon={<CheckCircle2 size={15} />} onClick={() => { setRespondDecision('accepted'); setRespondNote(''); setRespondOpen(true); }}>候选人接受</Button></>}
              {o.status === 'accepted' && o.onboarding_case_id && <Button variant="primary" icon={<Rocket size={15} />} onClick={() => { closeDetail(); nav('/onboarding'); }}>查看入职流程</Button>}
            </div>
          </div>
        ) : undefined}>
        {detailLoading && !detail ? <Spinner label="加载 Offer 详情…" /> : !o ? <EmptyState title="未找到该 Offer" /> : (
          <>
            {/* 金额 hero */}
            <Card className="card-pad" style={{ background: 'linear-gradient(135deg, #0f172a, #1e1b4b)', color: '#fff', marginBottom: 14, border: 'none' }}>
              <div className="row-between wrap gap-4">
                <div>
                  <div className="text-xs" style={{ color: 'rgba(255,255,255,.6)' }}>预计年薪总额（含目标奖金）</div>
                  <div style={{ fontSize: 34, fontWeight: 750, letterSpacing: '-0.02em', marginTop: 4 }}>{fmtMoney(o.annual_salary)}</div>
                  <div className="text-sm" style={{ color: 'rgba(255,255,255,.72)', marginTop: 4 }}>月薪 ¥{Number(o.salary_monthly || 0).toLocaleString('zh-CN')} × {o.salary_months || 12} 个月{Number(o.bonus_target) ? ` · 目标奖金 ${fmtMoney(o.bonus_target)}` : ''}</div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <Avatar name={o.candidate_name} color={o.avatar_color} size={44} />
                  <div className="strong" style={{ marginTop: 6 }}>{o.candidate_name}</div>
                  <div className="text-xs" style={{ color: 'rgba(255,255,255,.65)' }}>{o.current_title || '—'}{o.current_company ? ` @ ${o.current_company}` : ''}</div>
                </div>
              </div>
              <div className="row gap-4 wrap" style={{ marginTop: 14 }}>
                <span className="tag" style={{ background: 'rgba(255,255,255,.12)', color: '#fff', border: 'none' }}><CalendarDays size={12} /> 预计入职 {fmtDate(o.planned_hire_date)}</span>
                <span className="tag" style={{ background: 'rgba(255,255,255,.12)', color: '#fff', border: 'none' }}>试用期 {o.probation_months ?? 0} 个月</span>
                {o.location && <span className="tag" style={{ background: 'rgba(255,255,255,.12)', color: '#fff', border: 'none' }}>{o.location}</span>}
                {o.expires_at && <span className="tag" style={{ background: 'rgba(255,255,255,.12)', color: '#fff', border: 'none' }}>有效期至 {fmtDate(o.expires_at)}</span>}
              </div>
            </Card>

            <Tabs value={drawerTab} onChange={setDrawerTab} tabs={[{ key: 'info', label: 'Offer 信息' }, { key: 'approval', label: '审批流程', count: wf?.tasks?.length }]} />

            {drawerTab === 'info' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {o.status === 'accepted' && <div className="note-box green"><CheckCircle2 size={15} style={{ verticalAlign: -2 }} /> 候选人已接受 Offer{detail.onboarding_case ? `，已自动创建入职流程 ${detail.onboarding_case.case_no || ''}（预计 ${fmtDate(o.planned_hire_date)} 入职）。` : '，入职流程已生成。'}</div>}
                {o.status === 'declined' && <div className="note-box red">候选人已拒绝该 Offer，流程结束。可考虑其他候选人，或在沟通后重新发起新的 Offer。</div>}
                {o.status === 'rejected' && <div className="note-box red">Offer 审批被驳回，请根据审批意见修改后重新提交。</div>}
                {o.status === 'pending_approval' && <div className="note-box amber">Offer 正在审批中，审批通过后需由招聘专员点击「发出 Offer」发送给候选人。</div>}
                {o.status === 'approved' && <div className="note-box blue">审批已通过，等待发出。点击底部「发出 Offer」后候选人可确认接受或拒绝。</div>}
                <Section title="职位信息">
                  <Card className="card-pad">
                    <Desc cols={2} items={[
                      { label: 'Offer 编号', value: <span className="mono">{o.offer_no}</span> },
                      { label: '职位名称', value: o.job_title },
                      { label: '用人部门', value: o.org_name || '—' },
                      { label: '职级', value: o.grade || '—' },
                      { label: '用工类型', value: EMPLOYMENT_TYPE[o.employment_type] || o.employment_type || '—' },
                      { label: '工作地点', value: o.location || '—' },
                      { label: '招聘需求', value: o.requisition_title ? `${o.requisition_title}${o.req_no ? `（${o.req_no}）` : ''}` : '—' },
                      { label: '创建人', value: o.created_by_name || '—' },
                      { label: '预计入职日期', value: fmtDate(o.planned_hire_date) },
                      { label: '创建时间', value: fmtDateTime(o.created_at) },
                      { label: '发出时间', value: o.sent_at ? fmtDateTime(o.sent_at) : '—' },
                      { label: '候选人确认时间', value: o.responded_at ? fmtDateTime(o.responded_at) : '—' },
                    ]} />
                  </Card>
                </Section>
                <Section title="候选人信息">
                  <Card className="card-pad">
                    <Desc cols={2} items={[
                      { label: '当前职位', value: o.current_title || '—' },
                      { label: '当前公司', value: o.current_company || '—' },
                      { label: '工作年限', value: o.years_experience != null ? `${o.years_experience} 年` : '—' },
                      { label: '期望月薪', value: o.expected_salary ? `¥${Number(o.expected_salary).toLocaleString('zh-CN')}` : '—' },
                      { label: '联系电话', value: o.candidate_phone || '—' },
                      { label: '邮箱', value: o.candidate_email || '—' },
                    ]} />
                  </Card>
                </Section>
                <Section title="Offer 信件">
                  <Card className="card-pad"><div className="pre" style={{ fontSize: 13, lineHeight: 1.8, whiteSpace: 'pre-wrap' }}>{o.offer_letter || <span className="muted">未填写 Offer 信件正文</span>}</div></Card>
                </Section>
              </div>
            )}
            {drawerTab === 'approval' && (wf ? <WorkflowView wf={wf} /> : <EmptyState title="尚未提交审批" desc="提交 Offer 后将按审批流配置逐级审批：用人部门负责人 → 人力资源负责人；年薪 ≥ 60 万需总经理审批。" action={writable && ['draft', 'rejected'].includes(o.status) ? <Button variant="primary" icon={<Send size={15} />} onClick={() => setConfirm({ title: '提交 Offer 审批', desc: '确认提交该 Offer 进入审批流程？', okText: '提交审批', onOk: async () => { await action(o.id, 'submit', '已提交 Offer 审批'); } })}>提交审批</Button> : undefined} />)}
          </>
        )}
      </Drawer>

      {/* 候选人确认 */}
      <Modal open={respondOpen} onClose={() => !responding && setRespondOpen(false)} title={respondDecision === 'accepted' ? '记录候选人接受 Offer' : '记录候选人拒绝 Offer'} width={500}
        footer={<><Button onClick={() => setRespondOpen(false)} disabled={responding}>取消</Button><Button variant={respondDecision === 'accepted' ? 'primary' : 'danger'} loading={responding} onClick={submitRespond}>{respondDecision === 'accepted' ? '确认接受' : '确认拒绝'}</Button></>}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {respondDecision === 'accepted'
            ? <div className="note-box green">确认接受后，系统将自动创建入职流程并生成默认入职任务清单（材料收集、设备与账号准备、入职培训等），同时通知 HR 与用人经理。</div>
            : <div className="note-box amber">确认拒绝后，该 Offer 标记为「已拒绝」，应聘流程结束。候选人档案仍保留在候选人库。</div>}
          <Field label="候选人反馈 / 备注" hint="选填，将记录在 Offer 与流转记录中"><Textarea rows={3} value={respondNote} onChange={(e) => setRespondNote(e.target.value)} placeholder={respondDecision === 'accepted' ? '如：候选人已邮件确认接受，期望按时入职' : '如：已接受其他公司 Offer / 薪资未达预期'} /></Field>
        </div>
      </Modal>

      <Modal open={!!confirm} onClose={() => setConfirm(null)} title={confirm?.title} width={460}
        footer={<><Button onClick={() => setConfirm(null)}>取消</Button><Button variant={confirm?.danger ? 'danger' : 'primary'} onClick={async () => { const c = confirm; if (!c) return; setConfirm(null); await c.onOk(); }}>{confirm?.okText || '确认'}</Button></>}>
        <p style={{ margin: 0, lineHeight: 1.7, color: 'var(--ink-2)' }}>{confirm?.desc}</p>
      </Modal>
    </div>
  );
}
