import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Plus, Search, Sparkles, CalendarPlus, XCircle, ChevronRight, Star, RotateCcw, FileSignature, MessageSquareText, UserPlus, Clock, MapPin, Video, Phone, CheckCircle2, Pencil,
} from 'lucide-react';
import { api, ApiError, fmtDate, fmtDateTime, fmtSalaryRange, toDateTimeLocal } from '../api';
import { useAuth } from '../auth';
import {
  PageHeader, Button, Card, Badge, Drawer, Modal, Field, Input, Select, Textarea, Spinner, ErrorState, EmptyState, useToast, Avatar, Tabs, Section, Progress,
} from '../ui';
import { STAGES, STAGE_MAP, PRIORITY, SOURCE, INTERVIEW_MODE, INTERVIEW_STATUS, RECOMMENDATION, EMPLOYMENT_TYPE } from '../constants';
import { WorkflowView, eventLabel } from './Requisitions';

const COLUMNS = STAGES;
const NEXT_LABEL: Record<string, string> = { applied: '开始筛选', screening: '推进到面试', interview: '推进到 Offer', offer: '标记录用' };

export default function Pipeline() {
  const toast = useToast();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const { can, user, isAdmin } = useAuth();
  const writable = can('recruiting:write');
  const canOffer = can('offer:write') || isAdmin;
  const canAi = can('ai:use');

  const [apps, setApps] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [reqId, setReqId] = useState(sp.get('requisition') || '');
  const [reqs, setReqs] = useState<any[]>([]);
  const [showClosed, setShowClosed] = useState(false);

  const [detailId, setDetailId] = useState<string | null>(sp.get('application'));
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [drawerTab, setDrawerTab] = useState('overview');
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);

  // 录入应聘者
  const [addOpen, setAddOpen] = useState(false);
  const [addReqId, setAddReqId] = useState('');
  const [addMode, setAddMode] = useState<'new' | 'existing'>('new');
  const [candQ, setCandQ] = useState('');
  const [candList, setCandList] = useState<any[]>([]);
  const [pickedCand, setPickedCand] = useState<any>(null);
  const [candForm, setCandForm] = useState<any>({ name: '', phone: '', email: '', current_title: '', current_company: '', years_experience: '', education: '本科', school: '', skillsText: '', source: 'official', expected_salary: '', resume_summary: '' });
  const [adding, setAdding] = useState(false);

  // 面试
  const [ivOpen, setIvOpen] = useState(false);
  const [ivEditing, setIvEditing] = useState<any>(null);
  const [ivForm, setIvForm] = useState<any>({ round: 1, title: '一面 · 专业面', mode: 'video', scheduled_at: '', duration_min: 60, location: '', interviewer_ids: [] as string[], notes: '' });
  const [users, setUsers] = useState<any[]>([]);
  const [savingIv, setSavingIv] = useState(false);

  // 评估
  const [evalIv, setEvalIv] = useState<any>(null);
  const [evalForm, setEvalForm] = useState<any>({ overall_score: 4, recommendation: 'yes', strengths: '', concerns: '', notes: '' });
  const [savingEval, setSavingEval] = useState(false);

  // AI
  const [aiLoading, setAiLoading] = useState(false);
  const [aiScreen, setAiScreen] = useState<any>(null);
  const [aiQuestions, setAiQuestions] = useState<any[] | null>(null);

  const [confirm, setConfirm] = useState<{ title: string; desc: string; danger?: boolean; okText?: string; onOk: () => Promise<void> } | null>(null);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [acting, setActing] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const r = await api('/api/applications', { query: { requisitionId: reqId || undefined, q: q || undefined, pageSize: 500 } });
      setApps(r.items || []);
    } catch (e: any) { setError(e?.message || '加载失败'); } finally { setLoading(false); }
  }, [reqId, q]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    api('/api/requisitions', { query: { pageSize: 100 } }).then((r) => setReqs(r.items || [])).catch(() => {});
    if (can('user:read')) api('/api/users', { query: { pageSize: 200, status: 'active' } }).then((r) => setUsers(r.items || [])).catch(() => {});
  }, [can]);

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    try { setDetail(await api(`/api/applications/${id}`)); }
    catch (e: any) { toast.error(e?.message || '加载申请详情失败'); }
    finally { setDetailLoading(false); }
  }, [toast]);

  const openDetail = useCallback((id: string) => {
    setDetailId(id); setDetail(null); setDrawerTab('overview'); setAiScreen(null); setAiQuestions(null);
    loadDetail(id);
  }, [loadDetail]);

  useEffect(() => {
    const aid = sp.get('application');
    if (aid && aid !== detailId) openDetail(aid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sp]);

  function closeDetail() {
    setDetailId(null);
    if (sp.get('application')) { sp.delete('application'); setSp(sp, { replace: true }); }
  }

  async function refreshAll(id?: string | null) {
    await load();
    const target = id ?? detailId;
    if (target) await loadDetail(target);
  }

  const grouped = useMemo(() => {
    const g: Record<string, any[]> = {};
    for (const c of COLUMNS) g[c.key] = [];
    for (const a of apps) {
      if (a.status === 'rejected' || a.status === 'withdrawn') { if (showClosed) (g[a.stage] ||= []).push(a); }
      else if (g[a.stage]) g[a.stage].push(a);
    }
    return g;
  }, [apps, showClosed]);

  const activeCount = apps.filter((a) => a.status === 'active').length;
  const canAdd = writable && reqs.some((r) => r.status === 'open');

  /* ---------- 录入应聘者 ---------- */
  function openAdd(stageHint?: string, req?: string) {
    setAddReqId(req || reqId || reqs.find((r) => r.status === 'open')?.id || '');
    setAddMode('new'); setPickedCand(null); setCandQ(''); setCandList([]);
    setCandForm({ name: '', phone: '', email: '', current_title: '', current_company: '', years_experience: '', education: '本科', school: '', skillsText: '', source: 'official', expected_salary: '', resume_summary: '' });
    setAddOpen(true);
  }
  useEffect(() => {
    if (!addOpen || addMode !== 'existing') return;
    const t = setTimeout(() => {
      api('/api/candidates', { query: { q: candQ, pageSize: 20 } }).then((r) => setCandList(r.items || [])).catch(() => {});
    }, 250);
    return () => clearTimeout(t);
  }, [addOpen, addMode, candQ]);

  async function submitAdd() {
    if (!addReqId) { toast.error('请选择招聘需求'); return; }
    setAdding(true);
    try {
      if (addMode === 'existing') {
        if (!pickedCand) { toast.error('请选择一位已有候选人'); setAdding(false); return; }
        const r = await api('/api/applications', { method: 'POST', body: { candidate_id: pickedCand.id, requisition_id: addReqId, source: pickedCand.source || 'other' } });
        toast.success(`已将 ${pickedCand.name} 加入该需求`);
        setAddOpen(false);
        await refreshAll(r.id || r.application?.id);
      } else {
        if (!candForm.name.trim()) { toast.error('请填写候选人姓名'); setAdding(false); return; }
        const skills = String(candForm.skillsText || '').split(/[、,，;；\s]+/).map((s: string) => s.trim()).filter(Boolean);
        const body: any = {
          name: candForm.name.trim(), phone: candForm.phone || null, email: candForm.email || null, current_title: candForm.current_title || null,
          current_company: candForm.current_company || null, years_experience: candForm.years_experience === '' ? null : Number(candForm.years_experience),
          education: candForm.education || null, school: candForm.school || null, skills, source: candForm.source,
          expected_salary: candForm.expected_salary === '' ? null : Number(candForm.expected_salary), resume_summary: candForm.resume_summary || null,
        };
        const r = await api(`/api/requisitions/${addReqId}/applicants`, { method: 'POST', body });
        toast.success(`已录入 ${body.name} 并创建应聘申请`);
        setAddOpen(false);
        await refreshAll(r.application?.id);
      }
    } catch (e: any) { toast.error(e?.message || '添加失败'); } finally { setAdding(false); }
  }

  /* ---------- 阶段推进 ---------- */
  function requestAdvance(a: any, target: string) {
    if (!writable) { toast.info('当前账号没有操作招聘流程的权限'); return; }
    if (target === 'rejected') { openReject(a); return; }
    if (target === 'withdrawn') {
      setConfirm({ title: '放弃应聘', desc: `确认候选人「${a.candidate_name}」已放弃本次应聘？`, danger: true, okText: '确认放弃', onOk: () => changeStage(a.id, 'withdrawn', {}) });
      return;
    }
    if (target === 'hired') { toast.info('候选人在入职管理中完成入职任务后，将自动转为「已录用」并生成员工档案'); return; }
    const order = ['applied', 'screening', 'interview', 'offer', 'hired'];
    if (order.indexOf(target) <= order.indexOf(a.stage)) return;
    if (target === 'offer') {
      setConfirm({ title: '推进到 Offer 阶段', desc: `将「${a.candidate_name}」推进到 Offer 阶段后，可在「Offer 管理」中为其创建并审批 Offer。`, okText: '推进', onOk: () => changeStage(a.id, 'offer', {}) });
      return;
    }
    if (target === 'interview') {
      setConfirm({ title: '推进到面试阶段', desc: `将「${a.candidate_name}」推进到面试阶段？推进后请安排面试时间与面试官。`, okText: '推进并安排面试', onOk: async () => { await changeStage(a.id, 'interview', {}); const fresh = await api(`/api/applications/${a.id}`).catch(() => null); if (fresh) { setDetail(fresh); openInterview(null); } } });
      return;
    }
    changeStage(a.id, target, {});
  }

  async function changeStage(id: string, stage: string, extra: any) {
    setActing(stage);
    try {
      await api(`/api/applications/${id}/stage`, { method: 'PATCH', body: { stage, ...extra } });
      toast.success(stage === 'screening' ? '已进入筛选阶段' : stage === 'interview' ? '已进入面试阶段' : stage === 'offer' ? '已进入 Offer 阶段' : stage === 'rejected' ? '已标记为淘汰' : stage === 'withdrawn' ? '已标记为放弃' : '阶段已更新');
      await refreshAll(id);
    } catch (e: any) { toast.error(e?.message || '阶段更新失败'); } finally { setActing(''); }
  }

  function openReject(a: any) { setRejectReason(''); setRejectOpen(true); setDetailId(a.id); }
  async function submitReject() {
    if (!rejectReason.trim()) { toast.error('请填写淘汰原因'); return; }
    await changeStage(detailId!, 'rejected', { rejection_reason: rejectReason.trim() });
    setRejectOpen(false);
  }

  /* ---------- 面试 ---------- */
  function openInterview(iv: any | null) {
    const nextRound = iv?.round || Math.max(0, ...((detail?.interviews || []).map((x: any) => x.round || 0))) + 1;
    setIvEditing(iv);
    setIvForm(iv ? {
      round: iv.round || 1, title: iv.title || '', mode: iv.mode || 'video', scheduled_at: toDateTimeLocal(iv.scheduled_at), duration_min: iv.duration_min || 60,
      location: iv.location || '', interviewer_ids: iv.interviewer_ids || [], notes: iv.notes || '',
    } : { round: nextRound, title: nextRound === 1 ? '一面 · 专业面' : nextRound === 2 ? '二面 · 综合面' : `第 ${nextRound} 轮面试`, mode: 'video', scheduled_at: '', duration_min: 60, location: '', interviewer_ids: [], notes: '' });
    setIvOpen(true);
  }
  async function saveInterview() {
    if (!ivForm.title.trim()) { toast.error('请填写面试标题'); return; }
    if (!ivForm.scheduled_at) { toast.error('请选择面试时间'); return; }
    if (!ivForm.interviewer_ids.length) { toast.error('请至少选择一位面试官'); return; }
    const body = { ...ivForm, scheduled_at: new Date(ivForm.scheduled_at).toISOString(), duration_min: Number(ivForm.duration_min) || 60, round: Number(ivForm.round) || 1 };
    setSavingIv(true);
    try {
      if (ivEditing) { await api(`/api/interviews/${ivEditing.id}`, { method: 'PATCH', body }); toast.success('面试安排已更新'); }
      else { await api(`/api/applications/${detailId}/interviews`, { method: 'POST', body }); toast.success('面试已安排，已通知面试官'); }
      setIvOpen(false);
      await refreshAll(detailId);
    } catch (e: any) { toast.error(e?.message || '保存失败'); } finally { setSavingIv(false); }
  }
  async function setIvStatus(iv: any, status: string) {
    try { await api(`/api/interviews/${iv.id}`, { method: 'PATCH', body: { status } }); toast.success(status === 'cancelled' ? '面试已取消' : '面试状态已更新'); await refreshAll(detailId); }
    catch (e: any) { toast.error(e?.message || '操作失败'); }
  }

  function openEval(iv: any) {
    setEvalIv(iv);
    setEvalForm({ overall_score: 4, recommendation: 'yes', strengths: '', concerns: '', notes: '' });
  }
  async function saveEval() {
    if (!evalForm.strengths.trim() && !evalForm.concerns.trim() && !evalForm.notes.trim()) { toast.error('请至少填写一项评价内容'); return; }
    setSavingEval(true);
    try {
      await api(`/api/interviews/${evalIv.id}/evaluations`, { method: 'POST', body: { ...evalForm, overall_score: Number(evalForm.overall_score) } });
      toast.success('面试评估已提交');
      setEvalIv(null);
      await refreshAll(detailId);
    } catch (e: any) { toast.error(e?.message || '提交失败'); } finally { setSavingEval(false); }
  }

  /* ---------- AI ---------- */
  async function runScreen() {
    if (!detailId) return;
    setAiLoading(true);
    try { setAiScreen(await api('/api/ai/resume-screen', { method: 'POST', body: { application_id: detailId } })); setDrawerTab('ai'); }
    catch (e: any) { toast.error(e?.message || 'AI 分析失败'); } finally { setAiLoading(false); }
  }
  async function runQuestions() {
    if (!detailId) return;
    setAiLoading(true);
    try { const r = await api('/api/ai/interview-questions', { method: 'POST', body: { application_id: detailId } }); setAiQuestions(r.questions || []); setDrawerTab('ai'); }
    catch (e: any) { toast.error(e?.message || '生成面试题失败'); } finally { setAiLoading(false); }
  }

  const a: any = detail?.application;
  const cand: any = detail?.candidate;
  const stageIdx = a ? STAGES.findIndex((s) => s.key === a.stage) : -1;
  const terminal = a && ['hired', 'rejected', 'withdrawn'].includes(a.stage);
  const hasOffer = (detail?.offers || []).length > 0;
  const nextStage = a && !terminal ? COLUMNS[stageIdx + 1]?.key : null;
  const canEvalAny = (iv: any) => isAdmin || (user?.roles || []).some((r) => r.code === 'hr_admin') || (iv.interviewer_ids || []).includes(user?.id);

  return (
    <div className="page">
      <PageHeader eyebrow="RECRUITMENT PIPELINE" title="招聘看板" desc="按阶段查看所有在招候选人的进展；点击卡片查看详情，推进阶段或安排面试。"
        actions={<>
          {writable && <Button variant="secondary" icon={<Plus size={15} />} onClick={() => openAdd()} disabled={!canAdd} title={!canAdd ? '暂无招聘中的需求' : undefined}>录入应聘者</Button>}
        </>} />

      <div className="filters">
        <div className="search-box"><Search size={15} /><Input placeholder="搜索候选人、职位、需求…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Select value={reqId} onChange={(e) => setReqId(e.target.value)} style={{ width: 280 }}>
          <option value="">全部招聘需求</option>
          {reqs.map((r) => <option key={r.id} value={r.id}>{r.title} · {r.org_name}{r.status !== 'open' ? `（${r.status === 'closed' ? '已完成' : r.status === 'paused' ? '已暂停' : r.status === 'pending_approval' ? '审批中' : r.status === 'draft' ? '草稿' : r.status === 'rejected' ? '已驳回' : r.status}）` : ''}</option>)}
        </Select>
        <label className="row gap-4 text-sm muted" style={{ cursor: 'pointer', userSelect: 'none' }}><input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> 显示已淘汰 / 已放弃</label>
        <div className="grow" />
        <span className="text-sm muted" style={{ alignSelf: 'center' }}>在招流程中 <b style={{ color: 'var(--ink)' }}>{activeCount}</b> 人</span>
      </div>

      {loading ? <Card><Spinner label="正在加载招聘看板…" /></Card> : error ? <Card><ErrorState message={error} onRetry={load} /></Card> : (
        <div className="kanban">
          {COLUMNS.map((col) => {
            const items = grouped[col.key] || [];
            const droppable = writable && dragId && dragId !== col.key;
            return (
              <div key={col.key} className="kb-col" style={dragOver === col.key ? { outline: '2px dashed var(--brand)', outlineOffset: 2, borderRadius: 12 } : undefined}
                onDragOver={(e) => { if (dragId) { e.preventDefault(); setDragOver(col.key); } }}
                onDragLeave={() => setDragOver((v) => (v === col.key ? null : v))}
                onDrop={(e) => { e.preventDefault(); const src = apps.find((x) => x.id === dragId); setDragOver(null); setDragId(null); if (src && src.stage !== col.key) requestAdvance(src, col.key); }}>
                <div className="kb-head">
                  <span className="kb-dot" style={{ background: col.color }} />
                  <span>{col.label}</span>
                  <span className="kb-count">{items.length}</span>
                  {writable && col.key === 'applied' && <button className="kb-add" title="录入应聘者" onClick={() => openAdd()} disabled={!canAdd}><Plus size={15} /></button>}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                  {items.map((it) => {
                    const closed = it.status !== 'active';
                    return (
                      <div key={it.id} className="kb-card" draggable={writable && !closed} onDragStart={(e) => { setDragId(it.id); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', it.id); } catch {} }}
                        onDragEnd={() => { setDragId(null); setDragOver(null); }} onClick={() => openDetail(it.id)} style={{ opacity: closed ? 0.65 : 1 }}>
                        <div className="row-between gap-4">
                          <div className="row gap-4" style={{ minWidth: 0 }}>
                            <Avatar name={it.candidate_name} color={it.avatar_color} size={30} />
                            <div style={{ minWidth: 0 }}>
                              <div className="kb-card-name">{it.candidate_name}</div>
                              <div className="kb-card-role">{it.current_title || '—'}{it.current_company ? ` · ${it.current_company}` : ''}</div>
                            </div>
                          </div>
                          {it.priority === 'urgent' || it.priority === 'high' ? <Badge tone={PRIORITY[it.priority]?.tone || 'gray'}>{PRIORITY[it.priority]?.label}</Badge> : null}
                        </div>
                        <div className="kb-card-req">{it.requisition_title || '—'}</div>
                        <div className="kb-card-foot">
                          <span className="kb-salary">{it.expected_salary ? `期望 ¥${Math.round(it.expected_salary / 1000)}K` : '期望面议'}</span>
                          <span className="row gap-4">
                            {it.interview_count > 0 && <span className="text-xs muted">面 {it.interview_count}</span>}
                            {it.latest_offer_status && <Badge tone={it.latest_offer_status === 'accepted' ? 'green' : it.latest_offer_status === 'declined' || it.latest_offer_status === 'rejected' ? 'red' : 'amber'}>Offer</Badge>}
                            {closed && <Badge tone="gray">{STAGE_MAP[it.stage]?.label || it.stage}</Badge>}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                  {items.length === 0 && <div className="kb-empty">{col.key === 'applied' ? '暂无新投递' : '暂无候选人'}</div>}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {!loading && !error && apps.length === 0 && (
        <Card style={{ marginTop: 14 }}><EmptyState title="暂无应聘申请" desc={canAdd ? '选择一个招聘中的需求，录入第一位候选人；或在候选人库中添加候选人后再加入需求。' : '当前没有可查看的应聘流程'} action={canAdd ? <Button variant="primary" icon={<UserPlus size={15} />} onClick={() => openAdd()}>录入应聘者</Button> : undefined} /></Card>
      )}
      {!loading && !error && apps.length > 0 && writable && (
        <div className="text-xs faint" style={{ marginTop: 10 }}>提示：可以拖动卡片到后续阶段推进流程；淘汰、放弃、录用等操作请在卡片详情中完成。</div>
      )}

      {/* ---------- 详情抽屉 ---------- */}
      <Drawer open={!!detailId} onClose={closeDetail} width={860}
        title={a ? <span className="row gap-4 wrap">{cand?.name || a.candidate_name}<Badge tone={(STAGE_MAP[a.stage] || {}).tone || 'gray'} dot>{(STAGE_MAP[a.stage] || {}).label || a.stage}</Badge>{a.status === 'active' && <Badge tone="green">应聘进行中</Badge>}</span> : '应聘详情'}
        subtitle={a ? <span>{a.requisition_title} · <span className="mono">{a.req_no}</span> · 投递于 {fmtDate(a.applied_at)}</span> : undefined}
        footer={a && writable && a.status === 'active' ? (
          <div className="row-between wrap gap-4" style={{ width: '100%' }}>
            <div className="row gap-4 wrap">
              <Button variant="ghost" size="sm" onClick={() => requestAdvance(a, 'withdrawn')}>候选人放弃</Button>
              <Button variant="ghost" size="sm" style={{ color: 'var(--red)' }} icon={<XCircle size={14} />} onClick={() => requestAdvance(a, 'rejected')}>淘汰</Button>
            </div>
            <div className="row gap-4 wrap">
              {a.stage === 'applied' && <Button icon={<ChevronRight size={15} />} loading={acting === 'screening'} onClick={() => requestAdvance(a, 'screening')}>开始筛选</Button>}
              {a.stage === 'screening' && <><Button icon={<CalendarPlus size={15} />} onClick={() => openInterview(null)}>安排面试</Button><Button variant="primary" icon={<ChevronRight size={15} />} loading={acting === 'interview'} onClick={() => requestAdvance(a, 'interview')}>进入面试阶段</Button></>}
              {a.stage === 'interview' && <><Button icon={<CalendarPlus size={15} />} onClick={() => openInterview(null)}>安排下一轮面试</Button>{!hasOffer && <Button variant="primary" icon={<ChevronRight size={15} />} loading={acting === 'offer'} onClick={() => requestAdvance(a, 'offer')}>进入 Offer 阶段</Button>}</>}
              {a.stage === 'offer' && (canOffer
                ? <Button variant="primary" icon={<FileSignature size={15} />} onClick={() => { closeDetail(); nav(`/recruiting/offers?create=${a.id}`); }}>{hasOffer ? '查看 / 新建 Offer' : '创建 Offer'}</Button>
                : <span className="text-sm muted">等待招聘专员处理 Offer</span>)}
            </div>
          </div>
        ) : a && a.status !== 'active' ? <div className="text-sm muted">{a.status === 'hired' ? '该候选人已完成入职，档案已转入员工花名册。' : a.status === 'rejected' ? `该候选人已淘汰${a.rejection_reason ? `：${a.rejection_reason}` : ''}` : '该候选人已放弃本次应聘。'}</div> : undefined}>
        {detailLoading && !detail ? <Spinner label="加载应聘详情…" /> : !a || !cand ? <EmptyState title="未找到该应聘申请" /> : (
          <>
            {/* 阶段进度 */}
            <Card className="card-pad" style={{ marginBottom: 14 }}>
              <div className="stage-steps">
                {STAGES.map((s, i) => {
                  const done = stageIdx > i || a.stage === 'hired';
                  const current = a.stage === s.key;
                  const rejected = (a.stage === 'rejected') && stageIdx === i;
                  return (
                    <div key={s.key} className="row gap-4" style={{ flex: 1, minWidth: 0 }}>
                      <div className={`stage-step${done ? ' done' : ''}${current ? ' current' : ''}`}>
                        <span className="num" style={current ? { background: s.color, borderColor: s.color, color: '#fff' } : undefined}>{done ? '✓' : i + 1}</span>
                        <span className="text-sm" style={{ fontWeight: current ? 700 : 500, color: current ? 'var(--ink)' : done ? 'var(--ink-2)' : 'var(--muted)' }}>{s.label}</span>
                      </div>
                      {i < STAGES.length - 1 && <div className={`stage-line${done ? ' done' : ''}`} />}
                    </div>
                  );
                })}
              </div>
              {a.stage === 'rejected' && a.rejection_reason && <div className="note-box red" style={{ marginTop: 10 }}>淘汰原因：{a.rejection_reason}</div>}
            </Card>

            <Tabs value={drawerTab} onChange={setDrawerTab} tabs={[
              { key: 'overview', label: '候选人概览' },
              { key: 'interviews', label: '面试与评估', count: (detail.interviews || []).length },
              { key: 'timeline', label: '流转记录', count: (detail.events || []).length },
              ...(canAi ? [{ key: 'ai', label: 'AI 助手' }] : []),
            ]} />

            {drawerTab === 'overview' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <Card className="card-pad">
                  <div className="row gap-4" style={{ alignItems: 'flex-start' }}>
                    <Avatar name={cand.name} color={cand.avatar_color} size={52} />
                    <div className="grow">
                      <div className="row gap-4 wrap">
                        <span className="strong" style={{ fontSize: 17 }}>{cand.name}</span>
                        {cand.current_title && <span className="text-sm muted">{cand.current_title}{cand.current_company ? ` @ ${cand.current_company}` : ''}</span>}
                      </div>
                      <div className="row gap-4 wrap text-sm muted" style={{ marginTop: 6 }}>
                        {cand.years_experience !== null && cand.years_experience !== undefined && <span>{cand.years_experience} 年经验</span>}
                        {cand.education && <span>{cand.education}{cand.school ? ` · ${cand.school}` : ''}{cand.major ? ` · ${cand.major}` : ''}</span>}
                        {cand.location && <span>{cand.location}</span>}
                        {cand.phone && <span>{cand.phone}</span>}
                        {cand.email && <span>{cand.email}</span>}
                      </div>
                      {(cand.skills || []).length > 0 && <div className="chips" style={{ marginTop: 10 }}>{cand.skills.map((s: string) => <span key={s} className="tag tag-skill">{s}</span>)}</div>}
                    </div>
                    <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div className="text-xs muted">期望月薪</div>
                      <div className="strong">{cand.expected_salary ? `¥${Math.round(cand.expected_salary / 1000)}K` : '面议'}</div>
                      <div className="text-xs faint">来源 {SOURCE[a.source] || a.source || '—'}</div>
                    </div>
                  </div>
                </Card>

                {canAi && (
                  <Card className="card-pad" style={{ background: 'linear-gradient(135deg, #f5f3ff, #eef2ff)', borderColor: '#ddd6fe' }}>
                    <div className="row-between wrap gap-4">
                      <div className="row gap-4">
                        <div className="stat-icon" style={{ background: '#ede9fe', color: '#6d28d9' }}><Sparkles size={18} /></div>
                        <div>
                          <div className="strong">AI 招聘助手</div>
                          <div className="text-xs muted">本地规则引擎 · 简历与岗位匹配初筛、结构化面试题生成，结果仅供参考</div>
                        </div>
                      </div>
                      <div className="row gap-4">
                        <Button size="sm" loading={aiLoading} icon={<Sparkles size={14} />} onClick={runScreen}>简历初筛</Button>
                        <Button size="sm" loading={aiLoading} icon={<MessageSquareText size={14} />} onClick={runQuestions}>生成面试题</Button>
                      </div>
                    </div>
                  </Card>
                )}

                <Section title="简历摘要">
                  <Card className="card-pad"><div className="pre" style={{ fontSize: 13, lineHeight: 1.8 }}>{cand.resume_summary || <span className="muted">候选人暂未填写简历摘要</span>}</div></Card>
                </Section>

                <Section title="应聘岗位">
                  <Card className="card-pad">
                    <div className="row-between wrap gap-4">
                      <div>
                        <div className="strong" style={{ fontSize: 15 }}>{a.requisition_title}</div>
                        <div className="text-xs muted" style={{ marginTop: 4 }}><span className="mono">{a.req_no}</span> · {a.org_name} · {a.req_employment_type ? EMPLOYMENT_TYPE[a.req_employment_type] || a.req_employment_type : ''}{a.req_location ? ` · ${a.req_location}` : ''}</div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div className="strong">{fmtSalaryRange(a.salary_min, a.salary_max)}</div>
                        <div className="text-xs muted">需求进度 {a.filled_count || 0}/{a.headcount} · 负责人 {a.req_owner_name || a.owner_name || '—'}</div>
                      </div>
                    </div>
                    {a.job_description && <div className="pre mt-4" style={{ marginTop: 12, fontSize: 12.5, lineHeight: 1.75, color: 'var(--ink-2)', maxHeight: 180, overflow: 'auto' }}>{a.job_description}</div>}
                  </Card>
                </Section>

                {(detail.offers || []).length > 0 && (
                  <Section title="Offer 记录">
                    <Card className="card-pad">
                      {detail.offers.map((o: any) => (
                        <div key={o.id} className="row-between" style={{ padding: '6px 0' }}>
                          <div><span className="mono text-sm">{o.offer_no}</span><span className="text-xs muted" style={{ marginLeft: 8 }}>年薪 ¥{Number(o.annual_salary || 0).toLocaleString('zh-CN')} · 预计 {fmtDate(o.planned_hire_date)} 入职</span></div>
                          <Button size="sm" variant="ghost" icon={<ChevronRight size={14} />} onClick={() => { closeDetail(); nav('/recruiting/offers'); }}>查看 Offer</Button>
                        </div>
                      ))}
                    </Card>
                  </Section>
                )}
              </div>
            )}

            {drawerTab === 'interviews' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {writable && a.status === 'active' && <div><Button icon={<CalendarPlus size={15} />} onClick={() => openInterview(null)}>安排面试</Button></div>}
                {(detail.interviews || []).length === 0 ? <EmptyState title="还没有面试安排" desc="安排面试后，系统会通知面试官，并在其「审批中心」生成待办。" icon={<CalendarPlus size={26} />} /> : detail.interviews.map((iv: any) => {
                  const st = INTERVIEW_STATUS[iv.status] || { label: iv.status, tone: 'gray' as const };
                  const evals = (detail.evaluations || []).filter((e: any) => e.interview_id === iv.id);
                  return (
                    <div key={iv.id} className={`iv-card ${iv.status === 'scheduled' ? 'pending' : iv.status === 'completed' ? 'done' : ''}`}>
                      <div className="row-between wrap gap-4">
                        <div>
                          <div className="iv-title">{iv.title}<Badge tone={st.tone} className="ml-4">{st.label}</Badge></div>
                          <div className="iv-meta">
                            <span><Clock size={13} /> {fmtDateTime(iv.scheduled_at)} · {iv.duration_min} 分钟</span>
                            <span>{iv.mode === 'video' ? <Video size={13} /> : iv.mode === 'phone' ? <Phone size={13} /> : <MapPin size={13} />} {INTERVIEW_MODE[iv.mode] || iv.mode}{iv.location ? ` · ${iv.location}` : ''}</span>
                          </div>
                          <div className="text-xs muted" style={{ marginTop: 6 }}>面试官：{(iv.interviewers || []).map((u: any) => `${u.name}${u.title ? `（${u.title}）` : ''}`).join('、') || '—'}</div>
                          {iv.notes && <div className="text-xs muted" style={{ marginTop: 4 }}>备注：{iv.notes}</div>}
                        </div>
                        {writable && a.status === 'active' && (
                          <div className="row gap-4 wrap">
                            {iv.status === 'scheduled' && <Button size="sm" variant="ghost" icon={<Pencil size={13} />} onClick={() => openInterview(iv)}>改期 / 编辑</Button>}
                            {iv.status === 'scheduled' && <Button size="sm" variant="ghost" onClick={() => setIvStatus(iv, 'cancelled')}>取消面试</Button>}
                            {iv.status === 'cancelled' && <Button size="sm" variant="ghost" icon={<RotateCcw size={13} />} onClick={() => setIvStatus(iv, 'scheduled')}>恢复安排</Button>}
                          </div>
                        )}
                      </div>
                      {iv.status !== 'cancelled' && a.status === 'active' && (
                        <div className="row gap-4 wrap" style={{ marginTop: 10 }}>
                          {(iv.status === 'scheduled' || iv.status === 'completed') && canEvalAny(iv) && <Button size="sm" variant={evals.length ? 'secondary' : 'primary'} icon={<Star size={13} />} onClick={() => openEval(iv)}>{evals.length ? '补充 / 更新评估' : '填写面试评估'}</Button>}
                          {iv.status === 'scheduled' && writable && <Button size="sm" variant="ghost" onClick={() => setConfirm({ title: '标记未到场', desc: '确认候选人未按约定参加本次面试？', danger: true, okText: '标记未到场', onOk: async () => { await api(`/api/interviews/${iv.id}`, { method: 'PATCH', body: { status: 'no_show' } }); toast.success('已标记为未到场'); await refreshAll(detailId); } })}>候选人未到场</Button>}
                        </div>
                      )}
                      {evals.length > 0 && (
                        <div style={{ marginTop: 10 }}>
                          {evals.map((ev: any) => (
                            <div key={ev.id} className="eval-box">
                              <div className="row-between wrap gap-4">
                                <div className="row gap-4"><Avatar name={ev.interviewer_name} size={24} /><span className="text-sm strong">{ev.interviewer_name}</span><span className="text-xs muted">{ev.interviewer_title || ''} · {fmtDateTime(ev.submitted_at)}</span></div>
                                <div className="row gap-4"><span className="stars">{Array.from({ length: 5 }).map((_, i) => <Star key={i} size={13} fill={i < ev.overall_score ? '#f59e0b' : 'none'} color={i < ev.overall_score ? '#f59e0b' : '#cbd5e1'} />)}</span><Badge tone={(RECOMMENDATION[ev.recommendation] || {}).tone || 'gray'}>{(RECOMMENDATION[ev.recommendation] || {}).label || ev.recommendation}</Badge></div>
                              </div>
                              {ev.strengths && <div className="text-sm" style={{ marginTop: 6 }}><span className="muted">优势：</span>{ev.strengths}</div>}
                              {ev.concerns && <div className="text-sm" style={{ marginTop: 4 }}><span className="muted">顾虑：</span>{ev.concerns}</div>}
                              {ev.notes && <div className="text-sm" style={{ marginTop: 4 }}><span className="muted">补充：</span>{ev.notes}</div>}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {drawerTab === 'timeline' && (
              <Card className="card-pad">
                {(detail.events || []).length === 0 ? <EmptyState title="暂无流转记录" /> : (
                  <div className="timeline">
                    {[...detail.events].reverse().map((ev: any) => (
                      <div className="tl-item" key={ev.id}>
                        <div className="tl-title">{ev.actor_name || '系统'} <span className="muted" style={{ fontWeight: 400 }}>{eventLabel(ev.type || ev.action)}</span>
                          {ev.from_stage && ev.to_stage && ev.from_stage !== ev.to_stage && <span className="muted" style={{ fontWeight: 400 }}> · {STAGE_MAP[ev.from_stage]?.label || ev.from_stage} → {STAGE_MAP[ev.to_stage]?.label || ev.to_stage}</span>}
                        </div>
                        <div className="tl-meta">{fmtDateTime(ev.created_at)}</div>
                        {ev.note && <div className="tl-body">{ev.note}</div>}
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            )}

            {drawerTab === 'ai' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div className="row gap-4 wrap">
                  <Button icon={<Sparkles size={15} />} loading={aiLoading} onClick={runScreen}>简历初筛</Button>
                  <Button icon={<MessageSquareText size={15} />} loading={aiLoading} onClick={runQuestions}>生成面试题</Button>
                </div>
                {aiScreen && (
                  <Card className="card-pad">
                    <div className="row gap-4" style={{ alignItems: 'center', marginBottom: 12 }}>
                      <div className={`score-ring ${aiScreen.score >= 80 ? 'score-good' : aiScreen.score >= 65 ? 'score-mid' : 'score-bad'}`}>{aiScreen.score}<small>/100</small></div>
                      <div>
                        <div className="strong" style={{ fontSize: 16 }}>{aiScreen.recommendation_label}<span className="muted text-xs" style={{ fontWeight: 400, marginLeft: 8 }}>匹配度评分</span></div>
                        <div className="text-sm" style={{ marginTop: 6, lineHeight: 1.7, color: 'var(--ink-2)' }}>{aiScreen.summary}</div>
                      </div>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 10 }}>
                      <div className="note-box green"><b>已命中技能（{aiScreen.matched.length}）</b><div className="chips" style={{ marginTop: 6 }}>{aiScreen.matched.length ? aiScreen.matched.map((s: string) => <span key={s} className="tag tag-skill">{s}</span>) : <span className="muted text-sm">未提取到明确匹配项</span>}</div></div>
                      <div className="note-box amber"><b>未体现要求（{aiScreen.gaps.length}）</b><div className="chips" style={{ marginTop: 6 }}>{aiScreen.gaps.length ? aiScreen.gaps.map((s: string) => <span key={s} className="tag">{s}</span>) : <span className="muted text-sm">无明显缺口</span>}</div></div>
                      {aiScreen.extra?.length > 0 && <div className="note-box blue"><b>额外亮点</b><div className="chips" style={{ marginTop: 6 }}>{aiScreen.extra.map((s: string) => <span key={s} className="tag tag-skill">{s}</span>)}</div></div>}
                    </div>
                    <div className="text-xs faint" style={{ marginTop: 10 }}>{aiScreen.note}（引擎：{aiScreen.engine}）</div>
                  </Card>
                )}
                {aiQuestions && (
                  <Card className="card-pad">
                    <div className="row-between" style={{ marginBottom: 10 }}><div className="strong">结构化面试题（{aiQuestions.length} 题）</div><Button size="sm" variant="ghost" onClick={() => setAiQuestions(null)}>收起</Button></div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {aiQuestions.map((x: any, i: number) => (
                        <div key={i} className="note-box purple">
                          <div className="row gap-4 wrap" style={{ marginBottom: 4 }}><span className="strong text-sm">{i + 1}. {x.question}</span></div>
                          <div className="row gap-4 wrap"><Badge tone="purple">{x.category}</Badge><span className="text-xs muted">考察意图：{x.intent}</span></div>
                        </div>
                      ))}
                    </div>
                    <div className="text-xs faint" style={{ marginTop: 10 }}>由本地规则引擎结合岗位要求与候选人技能生成，可按需删改。</div>
                  </Card>
                )}
                {!aiScreen && !aiQuestions && <EmptyState title="AI 招聘助手" desc="点击上方按钮，为当前候选人做简历初筛或生成结构化面试题。" icon={<Sparkles size={26} />} />}
              </div>
            )}
          </>
        )}
      </Drawer>

      {/* ---------- 录入应聘者 ---------- */}
      <Modal open={addOpen} onClose={() => !adding && setAddOpen(false)} title="录入应聘者" subtitle="选择招聘需求，新建候选人档案或从候选人库添加" width={760}
        footer={<><Button onClick={() => setAddOpen(false)} disabled={adding}>取消</Button><Button variant="primary" loading={adding} onClick={submitAdd}>{addMode === 'existing' ? '加入该需求' : '保存并创建应聘申请'}</Button></>}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Field label="应聘的招聘需求" required hint={!canAdd ? '当前没有「招聘中」的需求，请先发布需求' : undefined}>
            <Select value={addReqId} onChange={(e) => setAddReqId(e.target.value)}>
              <option value="">请选择招聘中的需求</option>
              {reqs.filter((r) => r.status === 'open').map((r) => <option key={r.id} value={r.id}>{r.title} · {r.org_name}（{r.filled_count || 0}/{r.headcount}）</option>)}
            </Select>
          </Field>
          <div className="segmented">
            <button className={addMode === 'new' ? 'active' : ''} onClick={() => setAddMode('new')}>新建候选人</button>
            <button className={addMode === 'existing' ? 'active' : ''} onClick={() => setAddMode('existing')}>从候选人库选择</button>
          </div>
          {addMode === 'existing' ? (
            <>
              <div className="search-box"><Search size={15} /><Input placeholder="搜索候选人姓名、技能、公司…" value={candQ} onChange={(e) => setCandQ(e.target.value)} /></div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 320, overflow: 'auto' }}>
                {candList.length === 0 ? <div className="text-sm muted" style={{ padding: 16, textAlign: 'center' }}>未找到候选人，试试其他关键词或新建候选人</div> : candList.map((c) => (
                  <Card key={c.id} className="card-pad" onClick={() => setPickedCand(c)} style={{ cursor: 'pointer', borderColor: pickedCand?.id === c.id ? 'var(--brand)' : undefined, background: pickedCand?.id === c.id ? 'var(--brand-50)' : undefined }}>
                    <div className="row-between">
                      <div className="row gap-4">
                        <Avatar name={c.name} color={c.avatar_color} size={32} />
                        <div><div className="strong text-sm">{c.name}</div><div className="text-xs muted">{c.current_title || '—'}{c.current_company ? ` · ${c.current_company}` : ''} · {c.years_experience ?? '—'} 年经验</div></div>
                      </div>
                      <div className="row gap-4">{pickedCand?.id === c.id && <CheckCircle2 size={18} color="var(--brand)" />}</div>
                    </div>
                  </Card>
                ))}
              </div>
            </>
          ) : (
            <div className="form-grid">
              <Field label="姓名" required><Input value={candForm.name} onChange={(e) => setCandForm((p: any) => ({ ...p, name: e.target.value }))} /></Field>
              <Field label="手机号"><Input value={candForm.phone} onChange={(e) => setCandForm((p: any) => ({ ...p, phone: e.target.value }))} /></Field>
              <Field label="邮箱"><Input value={candForm.email} onChange={(e) => setCandForm((p: any) => ({ ...p, email: e.target.value }))} /></Field>
              <Field label="来源渠道"><Select value={candForm.source} onChange={(e) => setCandForm((p: any) => ({ ...p, source: e.target.value }))}>{Object.entries(SOURCE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
              <Field label="当前职位"><Input value={candForm.current_title} onChange={(e) => setCandForm((p: any) => ({ ...p, current_title: e.target.value }))} /></Field>
              <Field label="当前公司"><Input value={candForm.current_company} onChange={(e) => setCandForm((p: any) => ({ ...p, current_company: e.target.value }))} /></Field>
              <Field label="工作年限"><Input type="number" min={0} step={0.5} value={candForm.years_experience} onChange={(e) => setCandForm((p: any) => ({ ...p, years_experience: e.target.value }))} /></Field>
              <Field label="学历"><Select value={candForm.education} onChange={(e) => setCandForm((p: any) => ({ ...p, education: e.target.value }))}>{['大专', '本科', '硕士', '博士', '其他'].map((x) => <option key={x} value={x}>{x}</option>)}</Select></Field>
              <Field label="毕业院校"><Input value={candForm.school} onChange={(e) => setCandForm((p: any) => ({ ...p, school: e.target.value }))} /></Field>
              <Field label="期望月薪（元）"><Input type="number" min={0} step={1000} value={candForm.expected_salary} onChange={(e) => setCandForm((p: any) => ({ ...p, expected_salary: e.target.value }))} /></Field>
              <Field label="技能标签" className="col-span-2"><Input value={candForm.skillsText} onChange={(e) => setCandForm((p: any) => ({ ...p, skillsText: e.target.value }))} placeholder="如：Java、PostgreSQL、微服务（顿号或逗号分隔）" /></Field>
              <Field label="简历摘要" className="col-span-2"><Textarea rows={4} value={candForm.resume_summary} onChange={(e) => setCandForm((p: any) => ({ ...p, resume_summary: e.target.value }))} placeholder="概述核心经历与项目成果；AI 简历初筛会读取该摘要" /></Field>
            </div>
          )}
        </div>
      </Modal>

      {/* ---------- 面试安排 ---------- */}
      <Modal open={ivOpen} onClose={() => !savingIv && setIvOpen(false)} title={ivEditing ? '编辑面试安排' : '安排面试'} subtitle={a ? `${cand?.name || ''} · ${a.requisition_title || ''}` : undefined} width={640}
        footer={<><Button onClick={() => setIvOpen(false)} disabled={savingIv}>取消</Button><Button variant="primary" loading={savingIv} onClick={saveInterview}>{ivEditing ? '保存修改' : '确认安排'}</Button></>}>
        <div className="form-grid">
          <Field label="面试轮次"><Input type="number" min={1} max={10} value={ivForm.round} onChange={(e) => setIvForm((p: any) => ({ ...p, round: e.target.value }))} /></Field>
          <Field label="面试形式"><Select value={ivForm.mode} onChange={(e) => setIvForm((p: any) => ({ ...p, mode: e.target.value }))}>{Object.entries(INTERVIEW_MODE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          <Field label="面试标题" required className="col-span-2"><Input value={ivForm.title} onChange={(e) => setIvForm((p: any) => ({ ...p, title: e.target.value }))} placeholder="如：一面 · 技术专业面" /></Field>
          <Field label="面试时间" required><Input type="datetime-local" value={ivForm.scheduled_at} onChange={(e) => setIvForm((p: any) => ({ ...p, scheduled_at: e.target.value }))} /></Field>
          <Field label="时长（分钟）"><Input type="number" min={15} max={480} step={15} value={ivForm.duration_min} onChange={(e) => setIvForm((p: any) => ({ ...p, duration_min: e.target.value }))} /></Field>
          <Field label="地点 / 会议链接" className="col-span-2"><Input value={ivForm.location} onChange={(e) => setIvForm((p: any) => ({ ...p, location: e.target.value }))} placeholder={ivForm.mode === 'video' ? '视频会议链接或会议室' : '面试地点'} /></Field>
          <div className="col-span-2">
            <div className="field-label" style={{ marginBottom: 6 }}>面试官 <em>*</em> <span className="muted" style={{ fontWeight: 400 }}>（可多选，面试官将收到待办与通知）</span></div>
            {users.length === 0 ? <div className="text-sm muted">暂无可选用户（需要 user:read 权限，管理员 / HR 可用）</div> : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(180px,1fr))', gap: 6, maxHeight: 190, overflow: 'auto', border: '1px solid var(--line)', borderRadius: 10, padding: 10 }}>
                {users.map((u) => {
                  const on = ivForm.interviewer_ids.includes(u.id);
                  return (
                    <label key={u.id} className="row gap-4" style={{ cursor: 'pointer', padding: '4px 6px', borderRadius: 8, background: on ? 'var(--brand-50)' : undefined }}>
                      <input type="checkbox" checked={on} onChange={(e) => setIvForm((p: any) => ({ ...p, interviewer_ids: e.target.checked ? [...p.interviewer_ids, u.id] : p.interviewer_ids.filter((x: string) => x !== u.id) }))} />
                      <span className="text-sm">{u.name}<span className="text-xs muted"> · {u.title || u.role_names || '—'}</span></span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
          <Field label="备注" className="col-span-2"><Textarea rows={3} value={ivForm.notes} onChange={(e) => setIvForm((p: any) => ({ ...p, notes: e.target.value }))} placeholder="面试重点、需提前准备的材料等" /></Field>
        </div>
      </Modal>

      {/* ---------- 面试评估 ---------- */}
      <Modal open={!!evalIv} onClose={() => !savingEval && setEvalIv(null)} title="填写面试评估" subtitle={evalIv ? `${evalIv.title} · ${fmtDateTime(evalIv.scheduled_at)}` : undefined} width={600}
        footer={<><Button onClick={() => setEvalIv(null)} disabled={savingEval}>取消</Button><Button variant="primary" loading={savingEval} onClick={saveEval}>提交评估</Button></>}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Field label="综合评分" required>
            <div className="row gap-4" style={{ paddingTop: 4 }}>
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" onClick={() => setEvalForm((p: any) => ({ ...p, overall_score: n }))} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 2 }} title={`${n} 分`}>
                  <Star size={26} fill={n <= evalForm.overall_score ? '#f59e0b' : 'none'} color={n <= evalForm.overall_score ? '#f59e0b' : '#cbd5e1'} />
                </button>
              ))}
              <span className="text-sm muted" style={{ alignSelf: 'center' }}>{['', '很不满意', '不太满意', '一般', '满意', '非常满意'][evalForm.overall_score]}（{evalForm.overall_score}/5）</span>
            </div>
          </Field>
          <Field label="录用建议" required>
            <Select value={evalForm.recommendation} onChange={(e) => setEvalForm((p: any) => ({ ...p, recommendation: e.target.value }))}>{Object.entries(RECOMMENDATION).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select>
          </Field>
          <Field label="优势与亮点"><Textarea rows={3} value={evalForm.strengths} onChange={(e) => setEvalForm((p: any) => ({ ...p, strengths: e.target.value }))} placeholder="候选人表现突出的方面、可验证的项目经验…" /></Field>
          <Field label="顾虑与风险"><Textarea rows={3} value={evalForm.concerns} onChange={(e) => setEvalForm((p: any) => ({ ...p, concerns: e.target.value }))} placeholder="能力短板、稳定性、文化匹配等风险点…" /></Field>
          <Field label="补充说明"><Textarea rows={2} value={evalForm.notes} onChange={(e) => setEvalForm((p: any) => ({ ...p, notes: e.target.value }))} /></Field>
          <div className="text-xs muted">提交后本场面试将自动标记为「已完成」；同一面试官可再次提交以更新自己的评估。</div>
        </div>
      </Modal>

      {/* ---------- 淘汰 ---------- */}
      <Modal open={rejectOpen} onClose={() => setRejectOpen(false)} title="淘汰候选人" subtitle={a ? `${cand?.name || ''} · ${a.requisition_title || ''}` : undefined} width={480}
        footer={<><Button onClick={() => setRejectOpen(false)}>取消</Button><Button variant="danger" loading={acting === 'rejected'} onClick={submitReject}>确认淘汰</Button></>}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="note-box amber">淘汰后该应聘申请将结束流程，无法恢复；候选人档案仍保留在候选人库中。</div>
          <Field label="淘汰原因" required><Textarea rows={4} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="如：技能与岗位要求匹配度不足 / 薪资预期差距较大 / 面试未通过…" /></Field>
        </div>
      </Modal>

      <Modal open={!!confirm} onClose={() => setConfirm(null)} title={confirm?.title} width={460}
        footer={<><Button onClick={() => setConfirm(null)}>取消</Button><Button variant={confirm?.danger ? 'danger' : 'primary'} onClick={async () => { const c = confirm; if (!c) return; setConfirm(null); await c.onOk(); }}>{confirm?.okText || '确认'}</Button></>}>
        <p style={{ margin: 0, lineHeight: 1.7, color: 'var(--ink-2)' }}>{confirm?.desc}</p>
      </Modal>
    </div>
  );
}
