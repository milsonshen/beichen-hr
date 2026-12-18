import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Target, Flag, TrendingUp, Plus, Pencil, Trash2, ChevronRight, Search, CalendarDays,
  Gauge, Layers, ListChecks, ArrowUpRight, CheckCircle2,
} from 'lucide-react';
import { api, fmtDate, fmtDateTime } from '../api';
import { useAuth } from '../auth';
import {
  Avatar, Badge, Button, Card, Desc, Drawer, EmptyState, ErrorState, Field, IconButton, Input,
  Modal, PageHeader, Progress, Section, Segmented, Select, Spinner, Textarea, useToast, type Tone,
} from '../ui';
/* ==================== 常量与工具 ==================== */

const CATEGORY: Record<string, { label: string; tone: Tone }> = {
  growth: { label: '成长', tone: 'indigo' }, customer: { label: '客户', tone: 'teal' },
  efficiency: { label: '效率', tone: 'blue' }, innovation: { label: '创新', tone: 'purple' },
  team: { label: '团队', tone: 'amber' },
};
const PERIOD_TYPE: Record<string, string> = { quarter: '季度', half: '半年度', year: '年度' };
const CYCLE_STATUS: Record<string, { label: string; tone: Tone }> = {
  draft: { label: '草稿', tone: 'gray' }, active: { label: '进行中', tone: 'green' },
  closed: { label: '已关闭', tone: 'blue' },
};
const OBJ_STATUS: Record<string, { label: string; tone: Tone }> = {
  active: { label: '进行中', tone: 'green' }, completed: { label: '已完成', tone: 'blue' },
  archived: { label: '已归档', tone: 'gray' },
};
const CONFIDENCE: Record<string, { label: string; tone: Tone }> = {
  on_track: { label: '进展正常', tone: 'green' }, at_risk: { label: '存在风险', tone: 'amber' },
  off_track: { label: '已经偏离', tone: 'red' },
};

function progressTone(v: number): 'indigo' | 'green' | 'amber' | 'red' {
  if (v >= 70) return 'green';
  if (v >= 40) return 'indigo';
  return 'amber';
}
function num(v: any, d = 0): number {
  const n = Number(v); return isNaN(n) ? d : n;
}
function krValue(v: number, unit?: string | null): string {
  return `${num(v)}${unit || ''}`;
}
/* ==================== 主页面 ==================== */

export default function Performance() {
  const { can } = useAuth();
  const toast = useToast();
  const canManage = can('performance:manage');
  const canApprove = can('performance:approve');

  const [cycles, setCycles] = useState<any[]>([]);
  const [cycleId, setCycleId] = useState('');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [scopeOverride, setScopeOverride] = useState<string | null>(null);

  const [detailId, setDetailId] = useState<string | null>(null);
  const [cycleOpen, setCycleOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [progressTarget, setProgressTarget] = useState<any>(null);
  const [krTarget, setKrTarget] = useState<any>(null);
  const [editTarget, setEditTarget] = useState<any>(null);
  const [confirm, setConfirm] = useState<any>(null);

  /* scope 由权限推导：管理员看全部，经理看团队，普通员工只看自己 */
  const defaultScope = canManage ? 'all' : canApprove ? 'team' : 'mine';
  const scope = scopeOverride || defaultScope;
  const scopeOptions = useMemo(() => {
    const opts: Array<{ value: string; label: string }> = [];
    if (canManage) { opts.push({ value: 'all', label: '全部' }); opts.push({ value: 'team', label: '团队' }); }
    else if (canApprove) opts.push({ value: 'team', label: '团队' });
    opts.push({ value: 'mine', label: '我的' });
    return opts;
  }, [canManage, canApprove]);

  const loadCycles = useCallback(async () => {
    try {
      const r = await api('/api/performance/cycles');
      const list: any[] = r.items || [];
      setCycles(list);
      setCycleId((cur) => (cur && list.some((c) => c.id === cur) ? cur : r.active_cycle?.id || list[0]?.id || ''));
    } catch (e: any) { setError(e?.message || '加载绩效周期失败'); }
  }, []);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const r = await api('/api/performance/objectives', { query: { cycle_id: cycleId, scope, status: statusFilter, category: categoryFilter, q } });
      setData(r);
    } catch (e: any) { setData(null); setError(e?.message || '加载目标失败'); }
    finally { setLoading(false); }
  }, [cycleId, scope, statusFilter, categoryFilter, q]);

  useEffect(() => { loadCycles(); }, [loadCycles]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);

  const items: any[] = data?.items || [];
  const summary = data?.summary || { total: 0, avg_progress: 0, on_track: 0, at_risk: 0, completed: 0 };
  const activeCycle = cycles.find((c) => c.id === cycleId);
  const filtersActive = !!(q || statusFilter || categoryFilter);

  function resetFilters() { setQ(''); setStatusFilter(''); setCategoryFilter(''); }

  const scopeHint = scope === 'all' ? '当前展示全公司目标' : scope === 'team' ? '当前展示你所在团队的目标' : '当前仅展示与你相关的目标';

  return (
    <div className="page">
      <PageHeader
        title="绩效管理"
        desc="用 OKR 对齐组织与个人目标，进度可衡量、可复盘。"
        actions={
          <>
            {canManage && <Button icon={<CalendarDays size={15} />} onClick={() => setCycleOpen(true)}>新建周期</Button>}{canManage && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setCreateOpen(true)}>新建目标</Button>}
          </>
        }
      />

      {/* ---------- 周期区 ---------- */}
      <Section title="绩效周期" extra={<span className="text-xs muted">{cycles.length} 个周期</span>}>
        {cycles.length === 0 ? (
          <Card><EmptyState title="还没有绩效周期" desc={canManage ? '点击右上角「新建周期」创建第一个考核周期。' : '等待绩效管理员创建周期。'} icon={<CalendarDays size={26} />} /></Card>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 12 }}>
            {cycles.map((c) => (
              <button key={c.id} className="card" style={{ padding: '14px 16px', textAlign: 'left', cursor: 'pointer', borderColor: c.id === cycleId ? '#818cf8' : undefined, boxShadow: c.id === cycleId ? '0 0 0 3px rgba(99,102,241,.12)' : undefined }} onClick={() => setCycleId(c.id)}>
                <div className="row-between"><span className="strong">{c.name}</span>
                  <Badge tone={(CYCLE_STATUS[c.status] || { tone: 'gray' }).tone} dot>{(CYCLE_STATUS[c.status] || { label: c.status }).label}</Badge></div>
                <div className="text-xs muted mt-4 row gap-8 wrap"><span className="tag">{PERIOD_TYPE[c.period_type] || c.period_type}</span>
                  <span className="mono">{fmtDate(c.start_date)} ~ {fmtDate(c.end_date)}</span></div>
                <div className="text-xs muted mt-8">{c.objective_count ?? 0} 个目标</div>
              </button>
            ))}
          </div>
        )}
      </Section>

      {/* ---------- 汇总条 ---------- */}
      <div className="stat-grid emp-stat-grid">
        {[
          { label: '目标总数', icon: <Target size={17} />, color: '#4f46e5', bg: '#eef2ff', value: summary.total, unit: '个', sub: activeCycle ? activeCycle.name : '全部周期' },
          { label: '平均进度', icon: <Gauge size={17} />, color: '#059669', bg: '#ecfdf5', value: Math.round(num(summary.avg_progress)), unit: '%', bar: num(summary.avg_progress) },
          { label: '进展正常', icon: <TrendingUp size={17} />, color: '#16a34a', bg: '#f0fdf4', value: summary.on_track, unit: '个', sub: '进度不低于 70%' },
          { label: '存在风险', icon: <Flag size={17} />, color: '#d97706', bg: '#fffbeb', value: summary.at_risk, unit: '个', sub: '进度低于 40%' },
          { label: '已完成', icon: <CheckCircle2 size={17} />, color: '#2563eb', bg: '#eff6ff', value: summary.completed, unit: '个', sub: '目标已标记完成' },
        ].map((s) => (
          <div key={s.label} className="stat-card" style={{ padding: '13px 16px' }}>
            <div className="stat-top"><span className="stat-label">{s.label}</span><span className="stat-icon" style={{ background: s.bg, color: s.color }}>{s.icon}</span></div>
            <div className="stat-value">{s.value}<small>{s.unit}</small></div>
            {s.bar !== undefined ? <div style={{ marginTop: 10 }}><Progress value={s.bar} tone={progressTone(s.bar)} /></div> : <div className="stat-sub">{s.sub}</div>}
          </div>
        ))}
      </div>

      {/* ---------- 筛选 ---------- */}
      <div className="filters">
        <div className="search-box"><Search size={15} /><input className="input" placeholder="搜索目标标题或负责人…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">全部（不含归档）</option>
          <option value="active">进行中</option>
          <option value="completed">已完成</option>
          <option value="archived">已归档</option>
        </Select>
        <Select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
          <option value="">全部分类</option>
          {Object.entries(CATEGORY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </Select>
        {scopeOptions.length > 1 && <Segmented options={scopeOptions} value={scope} onChange={(v) => setScopeOverride(v)} />}
        {filtersActive && <Button variant="ghost" size="sm" icon={<ListChecks size={14} />} onClick={resetFilters}>清除筛选</Button>}
        <span className="grow" />
        <span className="text-xs muted">共 {items.length} 个目标 · {scopeHint}</span>
      </div>

      {/* ---------- 目标列表 ---------- */}
      {loading ? (
        <Card><Spinner label="正在加载目标…" /></Card>
      ) : error ? (
        <Card><ErrorState message={error} onRetry={load} /></Card>
      ) : items.length === 0 ? (
        <Card>
          <EmptyState title="暂无目标" icon={<Target size={26} />}
            desc={filtersActive ? '试试调整搜索关键词或筛选条件。' : (scope === 'mine' ? '当前账号没有可展示的目标，如未绑定员工档案请联系 HR。' : '点击右上角「新建目标」把团队目标落到纸面。')}
            action={filtersActive ? <Button onClick={resetFilters}>清除筛选</Button> : undefined} />
        </Card>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))', gap: 14 }}>
          {items.map((o) => (
            <ObjectiveCard
              key={o.id}
              obj={o}
              onOpen={() => setDetailId(o.id)}
              onProgress={(kr: any) => setProgressTarget({ objective: o, kr })}
              onAddKr={(objective: any) => setKrTarget(objective)}
              onEdit={(objective: any) => setEditTarget(objective)}
              onDelete={(objective: any) => setConfirm({
                title: '删除目标',
                desc: `确定删除「${objective.title}」吗？该目标下的关键结果与进展记录会一并移除，且不可恢复。`,
                okText: '确认删除',
                danger: true,
                onOk: async () => {
                  await api(`/api/performance/objectives/${objective.id}`, { method: 'DELETE' });
                  toast.success('目标已删除');
                  load();
                },
              })}
              onDeleteKr={(objective: any, kr: any) => setConfirm({
                title: '删除关键结果',
                desc: `确定删除关键结果「${kr.title}」吗？目标进度会按剩余关键结果重新计算。`,
                okText: '确认删除',
                danger: true,
                onOk: async () => {
                  await api(`/api/performance/key-results/${kr.id}`, { method: 'DELETE' });
                  toast.success('关键结果已删除');
                  load();
                },
              })}
            />
          ))}
        </div>
      )}

      {/* ---------- 弹窗与抽屉 ---------- */}
      {detailId && <ObjectiveDrawer id={detailId} onClose={() => setDetailId(null)} />}
      {cycleOpen && <CycleModal onClose={() => setCycleOpen(false)} onSaved={(id: any) => { setCycleOpen(false); loadCycles(); load(); toast.success('绩效周期已创建'); if (id) setCycleId(id); }} />}
      {createOpen && (
        <ObjectiveModal
          cycles={cycles}
          defaultCycleId={cycleId}
          parentObjectives={items}
          onClose={() => setCreateOpen(false)}
          onSaved={() => { setCreateOpen(false); load(); toast.success('目标已创建'); }}
        />
      )}
      {progressTarget && (
        <ProgressModal objective={progressTarget.objective} kr={progressTarget.kr} onClose={() => setProgressTarget(null)}
          onSaved={() => { setProgressTarget(null); load(); toast.success('进度已更新'); }} />
      )}
      {krTarget && (
        <KrModal objective={krTarget} onClose={() => setKrTarget(null)}
          onSaved={() => { setKrTarget(null); load(); toast.success('关键结果已添加'); }} />
      )}
      {editTarget && (
        <EditObjectiveModal objective={editTarget} onClose={() => setEditTarget(null)}
          onSaved={() => { setEditTarget(null); load(); toast.success('目标已更新'); }} />
      )}
      {confirm && <ConfirmModal {...confirm} onClose={() => setConfirm(null)} />}
    </div>
  );
}
/* ==================== 目标卡片 ==================== */
function ObjectiveCard({ obj, onOpen, onProgress, onAddKr, onEdit, onDelete, onDeleteKr }: any) {
  const canEdit = !!obj.can_edit;
  const krs: any[] = obj.key_results || [];
  return (
    <Card className="card" style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
      <div className="card-body" style={{ paddingBottom: 0 }}>
        <div className="row-between" style={{ alignItems: 'flex-start' }}>
          <div className="user-cell">
            <Avatar name={obj.owner_name} color={obj.avatar_color} size={36} />
            <div style={{ minWidth: 0 }}><div className="cell-main">{obj.owner_name}</div><div className="cell-sub mono">{obj.employee_no}</div></div>
          </div>
          <div className="row gap-4 wrap" style={{ justifyContent: 'flex-end' }}>
            <Badge tone={(CATEGORY[obj.category] || { tone: 'gray' }).tone}>{(CATEGORY[obj.category] || { label: obj.category }).label}</Badge>
            <Badge tone={(OBJ_STATUS[obj.status] || { tone: 'gray' }).tone} dot>{(OBJ_STATUS[obj.status] || { label: obj.status }).label}</Badge>
          </div>
        </div>
        <div className="text-xs muted mt-8">{[obj.org_name, obj.position_title].filter(Boolean).join(' · ') || '—'} · {obj.cycle_name}</div>
        <div className="strong mt-8" style={{ fontSize: 15.5 }}>{obj.title}</div>
        {obj.description && <div className="clamp-2 text-sm muted mt-4">{obj.description}</div>}
        <div className="row gap-8 mt-12" style={{ alignItems: 'center' }}>
          <Progress value={num(obj.progress)} tone={progressTone(num(obj.progress))} height={8} />
          <span className="mono strong" style={{ fontSize: 13 }}>{Math.round(num(obj.progress))}%</span>
        </div>
      </div>

      <div className="card-body" style={{ paddingTop: 14 }}>
        <div className="panel-title"><ListChecks size={14} />关键结果（{krs.length}）</div>
        {krs.length === 0 ? (
          <div className="text-xs muted">尚未设置关键结果</div>
        ) : (
          <div style={{ display: 'grid', gap: 8 }}>
            {krs.map((kr) => (
              <div key={kr.id} className="card-panel" style={{ padding: '11px 13px' }}>
                <div className="row-between">
                  <span className="text-sm semibold grow">{kr.title}</span>
                  <span className="text-xs muted">权重 {num(kr.weight)}</span>
                </div>
                <div className="row gap-8 mt-4" style={{ alignItems: 'baseline' }}>
                  <span className="mono strong">{krValue(kr.current_value, kr.unit)}</span>
                  <span className="text-xs muted">/ 目标 {krValue(kr.metric_target, kr.unit)}</span>
                  <span className="grow" />
                  <span className="text-xs muted">达成 {Math.round(num(kr.attainment))}%</span>
                </div>
                <div className="mt-4"><Progress value={num(kr.attainment)} tone={progressTone(num(kr.attainment))} height={5} /></div>
                {canEdit && <div className="row gap-4 mt-8">
                  <Button size="sm" variant="ghost" icon={<TrendingUp size={13} />} onClick={() => onProgress(kr)}>更新进度</Button>
                  <Button size="sm" variant="ghost" icon={<Trash2 size={13} />} onClick={() => onDeleteKr(obj, kr)}>删除</Button>
                </div>}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card-body" style={{ paddingTop: 0 }}>
        <div className="divider" />
        <div className="row gap-4 wrap">
          <Button size="sm" variant="secondary" icon={<ChevronRight size={14} />} onClick={onOpen}>详情</Button>
          {canEdit && <><Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => onAddKr(obj)}>新增 KR</Button>
            <Button size="sm" variant="ghost" icon={<Pencil size={14} />} onClick={() => onEdit(obj)}>编辑目标</Button>
            <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => onDelete(obj)}>删除目标</Button></>}
        </div>
      </div>
    </Card>
  );
}
/* ==================== 目标详情抽屉 ==================== */
function ObjectiveDrawer({ id, onClose }: any) {
  const toast = useToast();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState<any>(null);

  const load = useCallback(() => {
    setLoading(true);
    api(`/api/performance/objectives/${id}`).then(setData).catch((e) => toast.error(e?.message || '加载目标详情失败')).finally(() => setLoading(false));
  }, [id, toast]);
  useEffect(() => { load(); }, [load]);

  const o = data;
  const krs: any[] = o?.key_results || [];
  const checkins: any[] = o?.checkins || [];

  return (
    <Drawer
      open
      onClose={onClose}
      width={720}
      title={loading && !o ? '加载中…' : o ? o.title : '目标详情'}
      subtitle={o ? <span className="row gap-8 wrap"><span className="mono">{o.employee_no}</span><span>·</span><span>{o.owner_name}</span><span>·</span><span>{o.org_name || '—'}</span><Badge tone={(OBJ_STATUS[o.status] || { tone: 'gray' }).tone} dot>{(OBJ_STATUS[o.status] || { label: o.status }).label}</Badge></span> : undefined}
      headerExtra={o && o.can_edit ? <Button size="sm" icon={<TrendingUp size={14} />} onClick={() => krs[0] && setProgress({ objective: o, kr: krs[0] })}>更新进度</Button> : undefined}
      footer={<Button onClick={onClose}>关闭</Button>}
    >
      {loading && !o ? <Spinner label="正在加载目标详情…" /> : !o ? <ErrorState message="未找到目标" onRetry={load} /> : (
        <>
          <Card className="card card-pad" style={{ marginBottom: 14 }}>
            <Desc cols={2} items={[
              { label: '绩效周期', value: `${o.cycle_name || '—'}（${fmtDate(o.cycle_start)} ~ ${fmtDate(o.cycle_end)}）` }, { label: '目标分类', value: (CATEGORY[o.category] || { label: o.category }).label },
              { label: '目标状态', value: (OBJ_STATUS[o.status] || { label: o.status }).label }, { label: '整体进度', value: `${Math.round(num(o.progress))}%` },
              { label: '对齐上级目标', value: o.aligned_to_objective ? `${o.aligned_to_objective.title}（${o.aligned_to_objective.owner_name || '—'}）` : '未对齐' },
              { label: '负责人', value: `${o.owner_name} · ${o.position_title || '—'}` },
            ]} />
            {o.description && <div className="note-box mt-12">{o.description}</div>}
          </Card>

          <Section title={`关键结果（${krs.length}）`}>
            {krs.length === 0 ? <Card><EmptyState title="尚未设置关键结果" /></Card> : (
              <div style={{ display: 'grid', gap: 10 }}>
                {krs.map((kr) => (
                  <Card key={kr.id} className="card card-pad">
                    <div className="row-between">
                      <span className="strong">{kr.title}</span>
                      <span className="text-xs muted">权重 {num(kr.weight)}</span>
                    </div>
                    <div className="row gap-8 mt-8" style={{ alignItems: 'baseline' }}>
                      <span className="mono strong" style={{ fontSize: 15 }}>{krValue(kr.current_value, kr.unit)}</span>
                      <span className="text-xs muted">起点 {krValue(kr.metric_start, kr.unit)} · 目标 {krValue(kr.metric_target, kr.unit)}</span>
                      <span className="grow" />
                      <span className="text-xs muted">达成 {Math.round(num(kr.attainment))}%</span>
                    </div>
                    <div className="mt-8"><Progress value={num(kr.attainment)} tone={progressTone(num(kr.attainment))} /></div>
                    {o.can_edit && <div className="row gap-4 mt-8">
                      <Button size="sm" variant="ghost" icon={<TrendingUp size={13} />} onClick={() => setProgress({ objective: o, kr })}>更新进度</Button>
                    </div>}
                  </Card>
                ))}
              </div>
            )}
          </Section>

          <Section title={`进展记录（${checkins.length}）`} extra={<span className="text-xs muted">最近 30 条 check-in</span>}>
            <Card className="card card-pad">
              {checkins.length === 0 ? <EmptyState title="暂无进展记录" desc="更新关键结果进度后会在这里留下轨迹。" /> : (
                <div className="timeline">
                  {checkins.map((c) => (
                    <div key={c.id} className="tl-item">
                      <div className="row gap-8 wrap">
                        <span className="tl-title">{c.key_result_title || '关键结果'}</span>
                        <Badge tone={(CONFIDENCE[c.confidence] || { tone: 'gray' }).tone}>{(CONFIDENCE[c.confidence] || { label: c.confidence }).label}</Badge>
                      </div>
                      <div className="tl-meta">{fmtDateTime(c.created_at)} · {c.author_name || '系统'} · {num(c.previous_value)} → {num(c.new_value)}</div>
                      {c.note && <div className="tl-body">{c.note}</div>}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </Section>
        </>
      )}
      {progress && <ProgressModal objective={progress.objective} kr={progress.kr} onClose={() => setProgress(null)}
        onSaved={() => { setProgress(null); load(); toast.success('进度已更新'); }} />}
    </Drawer>
  );
}
/* ==================== 新建周期 ==================== */

function CycleModal({ onClose, onSaved }: any) {
  const toast = useToast();
  const today = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState<any>({ name: '', period_type: 'quarter', start_date: today, end_date: today, description: '' });
  const [saving, setSaving] = useState(false);
  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));

  async function save() {
    if (!form.name.trim()) { toast.error('请填写周期名称'); return; }
    if (!form.start_date || !form.end_date) { toast.error('请选择周期起止日期'); return; }
    if (form.start_date > form.end_date) { toast.error('结束日期不能早于开始日期'); return; }
    setSaving(true);
    try {
      const body: any = { name: form.name.trim(), period_type: form.period_type, start_date: form.start_date, end_date: form.end_date };
      if (form.description.trim()) body.description = form.description.trim();
      const r = await api('/api/performance/cycles', { method: 'POST', body });
      toast.success('绩效周期已创建');
      onSaved(r?.id);
    } catch (e: any) { toast.error(e?.message || '创建失败'); } finally { setSaving(false); }
  }

  return (
    <Modal open onClose={onClose} title="新建绩效周期" subtitle="周期决定目标的考核区间，新建后自动生效" width={560}
      footer={<><Button onClick={onClose}>取消</Button><Button variant="primary" loading={saving} onClick={save}>创建周期</Button></>}>
      <div className="form-grid">
        <Field label="周期名称" required><Input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="如：2027 年 Q1 · 北极星 OKR" /></Field>
        <Field label="周期类型" required>
          <Select value={form.period_type} onChange={(e) => set('period_type', e.target.value)}>
            <option value="quarter">季度</option><option value="half">半年度</option><option value="year">年度</option>
          </Select>
        </Field>
        <Field label="开始日期" required><Input type="date" value={form.start_date} onChange={(e) => set('start_date', e.target.value)} /></Field>
        <Field label="结束日期" required><Input type="date" value={form.end_date} onChange={(e) => set('end_date', e.target.value)} /></Field>
        <div style={{ gridColumn: '1 / -1' }}>
          <Field label="周期说明" hint="写清本周期聚焦的重点，最多 300 字"><Textarea value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="如：聚焦客户价值与产品体验，让每一个目标都可衡量、可追踪。" style={{ minHeight: 72 }} /></Field>
        </div>
      </div>
    </Modal>
  );
}
/* ==================== 新建目标 ==================== */

function ObjectiveModal({ cycles, defaultCycleId, parentObjectives, onClose, onSaved }: any) {
  const toast = useToast();
  const [people, setPeople] = useState<any[]>([]);
  const [form, setForm] = useState<any>({
    cycle_id: defaultCycleId || cycles[0]?.id || '', employee_id: '', title: '', description: '',
    category: 'growth', aligned_to: '', krs: [emptyKr()],
  });
  const [saving, setSaving] = useState(false);
  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));

  useEffect(() => {
    api('/api/employees', { query: { pageSize: 200 } }).then((r) => setPeople(r.items || [])).catch(() => {});
  }, []);

  function setKr(i: number, k: string, v: any) {
    setForm((f: any) => ({ ...f, krs: f.krs.map((kr: any, idx: number) => (idx === i ? { ...kr, [k]: v } : kr)) }));
  }
  function addKr() {
    if (form.krs.length >= 8) { toast.error('最多添加 8 个关键结果'); return; }
    setForm((f: any) => ({ ...f, krs: [...f.krs, emptyKr()] }));
  }
  function removeKr(i: number) {
    setForm((f: any) => ({ ...f, krs: f.krs.length > 1 ? f.krs.filter((_: any, idx: number) => idx !== i) : f.krs }));
  }

  async function save() {
    if (!form.cycle_id) { toast.error('请选择绩效周期'); return; }
    if (!form.title.trim()) { toast.error('请填写目标标题'); return; }
    if (!form.employee_id) { toast.error('请选择目标负责人'); return; }
    for (let i = 0; i < form.krs.length; i++) {
      if (!form.krs[i].title.trim()) { toast.error(`请填写关键结果 ${i + 1} 的标题`); return; }
      if (form.krs[i].metric_target === '' || isNaN(Number(form.krs[i].metric_target))) { toast.error(`请填写关键结果 ${i + 1} 的目标值`); return; }
    }
    setSaving(true);
    try {
      const body: any = {
        cycle_id: form.cycle_id,
        employee_id: form.employee_id,
        title: form.title.trim(),
        category: form.category,
        key_results: form.krs.map((kr: any) => ({
          title: kr.title.trim(), metric_start: Number(kr.metric_start || 0), metric_target: Number(kr.metric_target),
          current_value: Number(kr.current_value || 0), unit: (kr.unit || '%').trim(), weight: Number(kr.weight || 1),
        })),
      };
      if (form.description.trim()) body.description = form.description.trim();
      if (form.aligned_to) body.aligned_to = form.aligned_to;
      await api('/api/performance/objectives', { method: 'POST', body });
      onSaved();
    } catch (e: any) { toast.error(e?.message || '创建失败'); } finally { setSaving(false); }
  }

  return (
    <Modal open onClose={onClose} title="新建目标" subtitle="目标由 1~8 个关键结果支撑，创建后进度会按权重自动回算" width={760}
      footer={<><Button onClick={onClose}>取消</Button><Button variant="primary" loading={saving} onClick={save}>创建目标</Button></>}>
      <div className="form-grid">
        <Field label="绩效周期" required>
          <Select value={form.cycle_id} onChange={(e) => set('cycle_id', e.target.value)}>
            {cycles.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="目标负责人" required hint="选择目标的第一责任人">
          <Select value={form.employee_id} onChange={(e) => set('employee_id', e.target.value)}>
            <option value="">请选择负责人</option>{people.map((p: any) => <option key={p.id} value={p.id}>{p.name} · {p.employee_no}</option>)}
          </Select>
        </Field>
        <Field label="目标标题" required><Input value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="如：提升企业客户续约率" /></Field>
        <Field label="目标分类" required>
          <Select value={form.category} onChange={(e) => set('category', e.target.value)}>
            {Object.entries(CATEGORY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </Select>
        </Field>
        <Field label="对齐上级目标" hint="可选，选择本周期内可以对齐的目标">
          <Select value={form.aligned_to} onChange={(e) => set('aligned_to', e.target.value)}>
            <option value="">不对齐</option>{(parentObjectives || []).map((o: any) => <option key={o.id} value={o.id}>{o.title}（{o.owner_name}）</option>)}
          </Select>
        </Field>
        <div style={{ gridColumn: '1 / -1' }}>
          <Field label="目标描述" hint="写清衡量口径与验收标准，最多 500 字"><Textarea value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="如：把续约率从 78% 提升到 88%，并沉淀一套标准化续约方案。" style={{ minHeight: 68 }} /></Field>
        </div>
      </div>

      <div className="divider" />
      <div className="row-between mb-8">
        <span className="panel-title" style={{ marginBottom: 0 }}><Layers size={14} />关键结果（{form.krs.length}）</span>
        <Button size="sm" icon={<Plus size={14} />} onClick={addKr}>添加关键结果</Button>
      </div>
      {form.krs.map((kr: any, i: number) => (
        <div key={i} className="card-panel" style={{ marginBottom: 10 }}>
          <div className="row-between mb-8"><span className="text-sm semibold">关键结果 {i + 1}</span>
            {form.krs.length > 1 && <IconButton title="删除该关键结果" onClick={() => removeKr(i)}><Trash2 size={15} /></IconButton>}</div>
          <Field label="关键结果标题" required><Input value={kr.title} onChange={(e) => setKr(i, 'title', e.target.value)} placeholder="如：续约率提升至 88%" /></Field>
          <div className="form-grid-3" style={{ marginTop: 12 }}>
            <Field label="起始值"><Input type="number" value={kr.metric_start} onChange={(e) => setKr(i, 'metric_start', e.target.value)} /></Field>
            <Field label="目标值" required><Input type="number" value={kr.metric_target} onChange={(e) => setKr(i, 'metric_target', e.target.value)} /></Field>
            <Field label="当前值"><Input type="number" value={kr.current_value} onChange={(e) => setKr(i, 'current_value', e.target.value)} /></Field>
            <Field label="单位"><Input value={kr.unit} onChange={(e) => setKr(i, 'unit', e.target.value)} placeholder="%" /></Field>
            <Field label="权重"><Input type="number" step="0.1" value={kr.weight} onChange={(e) => setKr(i, 'weight', e.target.value)} /></Field>
          </div>
        </div>
      ))}
    </Modal>
  );
}

function emptyKr() {
  return { title: '', metric_start: '0', metric_target: '', current_value: '0', unit: '%', weight: '1' };
}
/* ==================== 更新 KR 进度 ==================== */

function ProgressModal({ objective, kr, onClose, onSaved }: any) {
  const toast = useToast();
  const [form, setForm] = useState<any>({ new_value: String(num(kr.current_value)), confidence: 'on_track', note: '' });
  const [saving, setSaving] = useState(false);
  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));

  async function save() {
    if (form.new_value === '' || isNaN(Number(form.new_value))) { toast.error('请输入有效的新数值'); return; }
    setSaving(true);
    try {
      const body: any = { new_value: Number(form.new_value), confidence: form.confidence };
      if (form.note.trim()) body.note = form.note.trim();
      await api(`/api/performance/key-results/${kr.id}/progress`, { method: 'POST', body });
      onSaved();
    } catch (e: any) { toast.error(e?.message || '更新失败'); } finally { setSaving(false); }
  }

  return (
    <Modal open onClose={onClose} title="更新进度" subtitle={kr ? `${kr.title}（${objective?.title || ''}）` : ''} width={520}
      footer={<><Button onClick={onClose}>取消</Button><Button variant="primary" loading={saving} onClick={save}>保存进度</Button></>}>
      <div className="note-box mb-12">
        当前值 <span className="mono strong">{krValue(kr.current_value, kr.unit)}</span> · 目标值 <span className="mono strong">{krValue(kr.metric_target, kr.unit)}</span>
      </div>
      <div className="form-grid">
        <Field label="新数值" required hint={`单位：${kr.unit || '%'}`}><Input type="number" value={form.new_value} onChange={(e) => set('new_value', e.target.value)} autoFocus /></Field>
        <Field label="进展状态" required>
          <Select value={form.confidence} onChange={(e) => set('confidence', e.target.value)}>
            {Object.entries(CONFIDENCE).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </Select>
        </Field>
        <div style={{ gridColumn: '1 / -1' }}>
          <Field label="进展说明" hint="可选，会写入进展记录时间线"><Textarea value={form.note} onChange={(e) => set('note', e.target.value)} placeholder="如：本月完成两轮客户回访，续约意向明显提升。" style={{ minHeight: 72 }} /></Field>
        </div>
      </div>
    </Modal>
  );
}
/* ==================== 新增关键结果 ==================== */

function KrModal({ objective, onClose, onSaved }: any) {
  const toast = useToast();
  const [form, setForm] = useState<any>({ title: '', metric_start: '0', metric_target: '', current_value: '0', unit: '%', weight: '1' });
  const [saving, setSaving] = useState(false);
  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));

  async function save() {
    if (!form.title.trim()) { toast.error('请填写关键结果标题'); return; }
    if (form.metric_target === '' || isNaN(Number(form.metric_target))) { toast.error('请填写目标值'); return; }
    setSaving(true);
    try {
      await api(`/api/performance/objectives/${objective.id}/key-results`, {
        method: 'POST',
        body: {
          title: form.title.trim(), metric_start: Number(form.metric_start || 0), metric_target: Number(form.metric_target),
          current_value: Number(form.current_value || 0), unit: (form.unit || '%').trim(), weight: Number(form.weight || 1),
        },
      });
      onSaved();
    } catch (e: any) { toast.error(e?.message || '添加失败'); } finally { setSaving(false); }
  }

  return (
    <Modal open onClose={onClose} title="新增关键结果" subtitle={objective?.title} width={600}
      footer={<><Button onClick={onClose}>取消</Button><Button variant="primary" loading={saving} onClick={save}>添加</Button></>}>
      <div className="form-grid">
        <Field label="关键结果标题" required><Input value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="如：客户满意度调研得分达到 90 分" /></Field>
        <Field label="单位"><Input value={form.unit} onChange={(e) => set('unit', e.target.value)} placeholder="%" /></Field>
        <Field label="起始值"><Input type="number" value={form.metric_start} onChange={(e) => set('metric_start', e.target.value)} /></Field>
        <Field label="目标值" required><Input type="number" value={form.metric_target} onChange={(e) => set('metric_target', e.target.value)} /></Field>
        <Field label="当前值"><Input type="number" value={form.current_value} onChange={(e) => set('current_value', e.target.value)} /></Field>
        <Field label="权重" hint="权重决定该 KR 对目标进度的贡献"><Input type="number" step="0.1" value={form.weight} onChange={(e) => set('weight', e.target.value)} /></Field>
      </div>
    </Modal>
  );
}
/* ==================== 编辑目标 ==================== */

function EditObjectiveModal({ objective, onClose, onSaved }: any) {
  const toast = useToast();
  const [form, setForm] = useState<any>({
    title: objective.title || '', description: objective.description || '', category: objective.category || 'growth', status: objective.status || 'active',
  });
  const [saving, setSaving] = useState(false);
  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));

  async function save() {
    if (!form.title.trim()) { toast.error('请填写目标标题'); return; }
    setSaving(true);
    try {
      await api(`/api/performance/objectives/${objective.id}`, {
        method: 'PATCH',
        body: { title: form.title.trim(), description: form.description.trim(), category: form.category, status: form.status },
      });
      onSaved();
    } catch (e: any) { toast.error(e?.message || '保存失败'); } finally { setSaving(false); }
  }

  return (
    <Modal open onClose={onClose} title="编辑目标" subtitle={objective?.title} width={580}
      footer={<><Button onClick={onClose}>取消</Button><Button variant="primary" loading={saving} onClick={save}>保存修改</Button></>}>
      <div className="form-grid">
        <Field label="目标标题" required><Input value={form.title} onChange={(e) => set('title', e.target.value)} /></Field>
        <Field label="目标分类" required>
          <Select value={form.category} onChange={(e) => set('category', e.target.value)}>
            {Object.entries(CATEGORY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </Select>
        </Field>
        <Field label="目标状态" required hint="标记完成后进度记为 100%">
          <Select value={form.status} onChange={(e) => set('status', e.target.value)}>
            <option value="active">进行中</option><option value="completed">已完成</option><option value="archived">已归档</option>
          </Select>
        </Field>
        <div style={{ gridColumn: '1 / -1' }}>
          <Field label="目标描述" hint="留空则清空原描述"><Textarea value={form.description} onChange={(e) => set('description', e.target.value)} style={{ minHeight: 68 }} /></Field>
        </div>
      </div>
    </Modal>
  );
}
/* ==================== 确认弹窗 ==================== */

function ConfirmModal({ title, desc, okText, danger, onOk, onClose }: any) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal open onClose={onClose} title={title} width={460}
      footer={<><Button onClick={onClose}>取消</Button><Button variant={danger ? 'danger' : 'primary'} loading={busy} onClick={async () => { setBusy(true); try { await onOk(); } catch (e: any) { setBusy(false); } }}>{okText || '确认'}</Button></>}>
      <div className="row gap-8" style={{ alignItems: 'flex-start' }}>
        <span className="stat-icon" style={{ background: danger ? '#fef2f2' : '#eef2ff', color: danger ? '#b91c1c' : '#4f46e5' }}><ArrowUpRight size={17} /></span>
        <div className="text-sm" style={{ lineHeight: 1.7 }}>{desc}</div></div>
    </Modal>
  );
}
