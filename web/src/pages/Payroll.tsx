import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Wallet, Banknote, Receipt, CalendarDays, CheckCircle2, ChevronRight, RefreshCw, Users,
  TrendingUp, ShieldCheck, Coins, Lock, FileText,
} from 'lucide-react';
import { api, fmtDate, fmtDateTime, fmtMoney } from '../api';
import { useAuth } from '../auth';
import {
  PageHeader, Button, Card, Badge, Tabs, Modal, Drawer, Field, Input, Textarea, Spinner,
  ErrorState, EmptyState, Desc, IconButton, useToast, type Tone,
} from '../ui';

/* ---------------- 状态映射 ---------------- */
const RUN_STATUS: Record<string, { label: string; tone: Tone }> = {
  draft: { label: '草稿', tone: 'gray' },
  calculated: { label: '已核算', tone: 'amber' },
  confirmed: { label: '已确认', tone: 'blue' },
  paid: { label: '已发放', tone: 'green' },
};

function statusOf(status?: string | null): { label: string; tone: Tone } {
  return RUN_STATUS[status || ''] || { label: status || '—', tone: 'gray' };
}

const PERIOD_RE = /^\d{4}-\d{2}$/;

function currentPeriod(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/* ---------------- 局部组件 ---------------- */
function MoneyStat({ label, value, hint, accent }: { label: string; value: string; hint?: string; accent?: boolean }) {
  return (
    <div>
      <div className="text-xs muted">{label}</div>
      <div style={{ fontSize: 20, fontWeight: 700, lineHeight: 1.3, marginTop: 4, color: accent ? '#047857' : undefined }}>{value}</div>
      {hint && <div className="text-xs faint" style={{ marginTop: 2 }}>{hint}</div>}
    </div>
  );
}

function RunDetailDrawer({
  open, onClose, detail, loading, canManage, acting, onTransition,
}: {
  open: boolean;
  onClose: () => void;
  detail: any;
  loading: boolean;
  canManage: boolean;
  acting: string;
  onTransition: (run: any, action: 'confirm' | 'pay') => void;
}) {
  const run = detail?.run;
  const slips: any[] = detail?.payslips || [];
  const totals = useMemo(
    () => slips.reduce(
      (acc, p) => ({
        gross: acc.gross + Number(p.gross_total || 0),
        deduction: acc.deduction + Number(p.total_deduction || 0),
        net: acc.net + Number(p.net_pay || 0),
        cost: acc.cost + Number(p.company_cost || 0),
      }),
      { gross: 0, deduction: 0, net: 0, cost: 0 },
    ),
    [slips],
  );
  const st = statusOf(run?.status);

  return (
    <Drawer
      open={open}
      onClose={onClose}
      width={1180}
      title={run ? run.name : '批次详情'}
      subtitle={run ? `${run.period} · ${st.label} · ${run.employee_count ?? 0} 人` : '正在加载…'}
      footer={
        run && canManage && (run.status === 'draft' || run.status === 'calculated' || run.status === 'confirmed') ? (
          <>
            {run.status !== 'confirmed' && (
              <Button variant="primary" icon={<CheckCircle2 size={15} />} loading={acting === run.id} onClick={() => onTransition(run, 'confirm')}>
                确认批次
              </Button>
            )}
            {run.status === 'confirmed' && (
              <Button variant="success" icon={<Banknote size={15} />} loading={acting === run.id} onClick={() => onTransition(run, 'pay')}>
                标记发放
              </Button>
            )}
          </>
        ) : undefined
      }
    >
      {loading ? <Spinner label="正在加载批次详情…" /> : !run ? (
        <EmptyState title="批次详情不可用" desc="该批次可能已被删除，请返回列表刷新后重试。" />
      ) : (
        <>
          <Desc
            cols={3}
            items={[
              { label: '核算期间', value: run.period },
              { label: '批次名称', value: run.name },
              { label: '批次状态', value: <Badge tone={st.tone} dot>{st.label}</Badge> },
              { label: '发放人数', value: `${run.employee_count ?? 0} 人` },
              { label: '应发合计', value: fmtMoney(run.gross_total) },
              { label: '扣款合计', value: fmtMoney(run.deduction_total) },
              { label: '实发合计', value: fmtMoney(run.net_total) },
              { label: '企业成本', value: fmtMoney(run.company_cost) },
              { label: '个税合计', value: fmtMoney(run.tax_total) },
              { label: '创建人', value: run.created_by_name || '—' },
              { label: '核算日期', value: fmtDate(run.calculated_at) },
              { label: '确认时间', value: fmtDateTime(run.confirmed_at) },
              { label: '发放时间', value: fmtDateTime(run.paid_at) },
              { label: '备注', value: run.note || '—', full: true },
            ]}
          />

          <div className="section" style={{ marginTop: 18 }}>
            <div className="section-head">
              <h3>工资单（{slips.length} 人）</h3>
              <span className="text-xs muted">点击表头可横向查看全部金额项</span>
            </div>
            <div className="table-wrap">
              <table className="table table-compact" style={{ minWidth: 980, whiteSpace: 'nowrap' }}>
                <thead>
                  <tr>
                    <th>员工</th>
                    <th>部门</th>
                    <th>职位</th>
                    <th className="th-right">基本工资</th>
                    <th className="th-right">岗位津贴</th>
                    <th className="th-right">绩效奖金</th>
                    <th className="th-right">应发</th>
                    <th className="th-right">社保</th>
                    <th className="th-right">公积金</th>
                    <th className="th-right">个税</th>
                    <th className="th-right">考勤扣款</th>
                    <th className="th-right">实发</th>
                    <th className="th-right">企业成本</th>
                  </tr>
                </thead>
                <tbody>
                  {slips.length === 0 ? (
                    <tr><td colSpan={13} className="muted" style={{ textAlign: 'center', padding: 22 }}>该批次暂无工资单</td></tr>
                  ) : slips.map((p) => (
                    <tr key={p.id}>
                      <td><div className="cell-main">{p.employee_name}</div><div className="cell-sub mono">{p.employee_no}</div></td>
                      <td>{p.org_name || '—'}</td>
                      <td>{p.position_title || '—'}</td>
                      <td className="td-right">{fmtMoney(p.base_salary)}</td>
                      <td className="td-right">{fmtMoney(p.post_allowance)}</td>
                      <td className="td-right">{fmtMoney(p.performance_bonus)}</td>
                      <td className="td-right">{fmtMoney(p.gross_total)}</td>
                      <td className="td-right">{fmtMoney(p.social_insurance)}</td>
                      <td className="td-right">{fmtMoney(p.housing_fund)}</td>
                      <td className="td-right">{fmtMoney(p.personal_tax)}</td>
                      <td className="td-right">{fmtMoney(p.attendance_deduction)}</td>
                      <td className="td-right strong">{fmtMoney(p.net_pay)}</td>
                      <td className="td-right">{fmtMoney(p.company_cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="note-box mt-4 row wrap gap-8">
              <span className="text-xs muted">合计</span>
              <span className="text-xs">应发 <b>{fmtMoney(totals.gross)}</b></span>
              <span className="text-xs">扣款 <b>{fmtMoney(totals.deduction)}</b></span>
              <span className="text-xs">实发 <b>{fmtMoney(totals.net)}</b></span>
              <span className="text-xs">企业成本 <b>{fmtMoney(totals.cost)}</b></span>
              <span className="grow" />
              <span className="text-xs faint">共 {slips.length} 人</span>
            </div>
          </div>
        </>
      )}
    </Drawer>
  );
}

function PayslipDrawer({ slip, onClose }: { slip: any; onClose: () => void }) {
  if (!slip) return null;
  const st = statusOf(slip.run_status);
  const employerPart = Number(slip.employer_social || 0) + Number(slip.employer_housing || 0);
  return (
    <Drawer open={!!slip} onClose={onClose} width={680} title="工资条明细" subtitle={`${slip.period || ''} · ${slip.run_name || ''}`}>
      <Desc
        cols={2}
        items={[
          { label: '员工', value: `${slip.employee_name || '—'}（${slip.employee_no || '—'}）` },
          { label: '部门 / 职位', value: `${slip.org_name || '—'} / ${slip.position_title || '—'}` },
          { label: '核算期间', value: slip.period || '—' },
          { label: '批次状态', value: <Badge tone={st.tone} dot>{st.label}</Badge> },
          { label: '基本工资', value: fmtMoney(slip.base_salary) },
          { label: '岗位津贴', value: fmtMoney(slip.post_allowance) },
          { label: '绩效奖金', value: fmtMoney(slip.performance_bonus) },
          { label: '加班费', value: fmtMoney(slip.overtime_pay) },
          { label: '其他奖金', value: fmtMoney(slip.bonus) },
          { label: '应发合计', value: fmtMoney(slip.gross_total) },
          { label: '社保（个人）', value: fmtMoney(slip.social_insurance) },
          { label: '公积金（个人）', value: fmtMoney(slip.housing_fund) },
          { label: '个人所得税', value: fmtMoney(slip.personal_tax) },
          { label: '考勤扣款', value: fmtMoney(slip.attendance_deduction) },
          { label: '其他扣款', value: fmtMoney(slip.other_deduction) },
          { label: '扣款合计', value: fmtMoney(slip.total_deduction) },
          { label: '实发工资', value: fmtMoney(slip.net_pay) },
          { label: '企业承担部分', value: fmtMoney(employerPart) },
          { label: '企业人力成本', value: fmtMoney(slip.company_cost) },
          { label: '发放银行卡', value: `${slip.bank_name || '—'}（尾号 ${slip.bank_last4 || '—'}）` },
          { label: '发放时间', value: fmtDateTime(slip.paid_at) },
        ]}
      />
    </Drawer>
  );
}

/* ---------------- 页面 ---------------- */
export default function Payroll() {
  const { can } = useAuth();
  const toast = useToast();
  const [sp, setSp] = useSearchParams();

  const canView = can('payroll:view');
  const canManage = can('payroll:manage');

  const [runs, setRuns] = useState<any>(null);
  const [runsLoading, setRunsLoading] = useState(true);
  const [runsError, setRunsError] = useState('');

  const [mine, setMine] = useState<any>(null);
  const [mineLoading, setMineLoading] = useState(true);
  const [mineError, setMineError] = useState('');

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [slip, setSlip] = useState<any>(null);

  const [calcOpen, setCalcOpen] = useState(false);
  const [calcForm, setCalcForm] = useState({ period: currentPeriod(), note: '' });
  const [saving, setSaving] = useState(false);
  const [actingId, setActingId] = useState('');

  const tabParam = sp.get('tab');
  const activeTab = canManage ? (tabParam === 'mine' ? 'mine' : 'runs') : 'mine';

  const tabs = useMemo(() => {
    const list: Array<{ key: string; label: string; icon: any }> = [];
    if (canManage) list.push({ key: 'runs', label: '薪资批次', icon: <Banknote size={15} /> });
    list.push({ key: 'mine', label: '我的工资条', icon: <Wallet size={15} /> });
    return list;
  }, [canManage]);

  function switchTab(key: string) {
    const next = new URLSearchParams(sp);
    next.set('tab', key);
    setSp(next, { replace: true });
  }

  const loadRuns = useCallback(async () => {
    if (!canManage) return;
    setRunsLoading(true);
    setRunsError('');
    try {
      setRuns(await api('/api/payroll/runs'));
    } catch (e: any) {
      setRunsError(e?.message || '加载失败');
    } finally {
      setRunsLoading(false);
    }
  }, [canManage]);

  const loadMine = useCallback(async () => {
    if (!canView) return;
    setMineLoading(true);
    setMineError('');
    try {
      setMine(await api('/api/payroll/me'));
    } catch (e: any) {
      setMineError(e?.message || '加载失败');
    } finally {
      setMineLoading(false);
    }
  }, [canView]);

  useEffect(() => { loadRuns(); }, [loadRuns]);
  useEffect(() => { loadMine(); }, [loadMine]);

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    try {
      setDetail(await api(`/api/payroll/runs/${id}`));
    } catch (e: any) {
      setDetail(null);
      toast.error(e?.message || '加载批次详情失败');
    } finally {
      setDetailLoading(false);
    }
  }, [toast]);

  function openRun(id: string) {
    setDetailId(id);
    setDetail(null);
    loadDetail(id);
  }

  function openCalc() {
    setCalcForm({ period: runs?.current_period || currentPeriod(), note: '' });
    setCalcOpen(true);
  }

  async function submitCalc() {
    const period = calcForm.period.trim();
    if (!PERIOD_RE.test(period)) {
      toast.error('薪资期间格式应为 YYYY-MM，例如 2026-12');
      return;
    }
    setSaving(true);
    try {
      await api('/api/payroll/runs', { method: 'POST', body: { period, note: calcForm.note.trim() || undefined } });
      toast.success('薪资核算完成，已生成工资单');
      setCalcOpen(false);
      await loadRuns();
    } catch (e: any) {
      toast.error(e?.message || '核算失败');
    } finally {
      setSaving(false);
    }
  }

  async function transition(run: any, action: 'confirm' | 'pay') {
    setActingId(run.id);
    try {
      await api(`/api/payroll/runs/${run.id}/${action}`, { method: 'POST' });
      toast.success(action === 'confirm' ? '批次已确认，薪资单已发布给员工' : '已标记发放完成');
      await loadRuns();
      if (detailId === run.id) await loadDetail(run.id);
    } catch (e: any) {
      toast.error(e?.message || '操作失败');
    } finally {
      setActingId('');
    }
  }

  const runItems: any[] = runs?.items || [];
  const myItems: any[] = mine?.items || [];
  const latest = mine?.latest || null;
  const totalNet = useMemo(
    () => (runs?.items || []).reduce((sum: number, r: any) => sum + Number(r.net_total || 0), 0),
    [runs],
  );

  if (!canView) {
    return (
      <div className="page">
        <PageHeader title="薪酬管理" desc="按月核算应发实发，追踪企业人力成本与发放进度。" />
        <Card className="card-pad">
          <EmptyState
            icon={<Lock size={26} />}
            title="当前账号没有薪酬查看权限"
            desc="工资条与薪资批次仅对拥有薪酬权限的账号开放，如有需要请联系管理员开通。"
          />
        </Card>
      </div>
    );
  }

  const statCards = [
    {
      label: '当前核算期间',
      value: runs?.current_period || '—',
      unit: '',
      icon: <CalendarDays size={16} />,
      bg: '#eef2ff', color: '#4f46e5',
      sub: runs?.has_current_run ? '本期已完成核算' : '本期尚未核算',
    },
    {
      label: '可核算人数',
      value: runs?.eligible_count ?? 0,
      unit: '人',
      icon: <Users size={16} />,
      bg: '#ecfdf5', color: '#059669',
      sub: '在职且已维护薪资档案',
    },
    {
      label: '本期核算状态',
      value: runs?.has_current_run ? '已核算' : '未核算',
      unit: '',
      icon: <ShieldCheck size={16} />,
      bg: runs?.has_current_run ? '#f0fdf4' : '#fff7ed',
      color: runs?.has_current_run ? '#059669' : '#ea580c',
      sub: runs?.has_current_run ? '可进入确认与发放环节' : '建议尽快完成本期核算',
    },
    {
      label: '历史累计实发',
      value: fmtMoney(totalNet),
      unit: '',
      icon: <TrendingUp size={16} />,
      bg: '#eef2ff', color: '#4338ca',
      sub: `共 ${runItems.length} 个薪资批次`,
    },
  ];

  return (
    <div className="page">
      <PageHeader
        title="薪酬管理"
        desc="按月核算应发实发，追踪企业人力成本与发放进度。"
        actions={
          <>
            <Button icon={<RefreshCw size={15} />} onClick={() => { loadRuns(); loadMine(); }}>刷新</Button>
            {canManage && <Button variant="primary" icon={<Coins size={16} />} onClick={openCalc}>核算本月薪资</Button>}
          </>
        }
      />

      <Tabs tabs={tabs} value={activeTab} onChange={switchTab} />

      {activeTab === 'runs' && canManage && (
        <>
          <div className="stat-grid">
            {statCards.map((c) => (
              <div className="stat-card" key={c.label}>
                <div className="stat-top">
                  <span className="stat-label">{c.label}</span>
                  <span className="stat-icon" style={{ background: c.bg, color: c.color }}>{c.icon}</span>
                </div>
                <div className="stat-value">{c.value}{c.unit && <small>{c.unit}</small>}</div>
                <div className="stat-sub">{c.sub}</div>
              </div>
            ))}
          </div>

          <Card className="list-card">
            {runsLoading ? <Spinner label="正在加载薪资批次…" /> : runsError ? (
              <ErrorState message={runsError} onRetry={loadRuns} />
            ) : runItems.length === 0 ? (
              <EmptyState
                icon={<Banknote size={26} />}
                title="暂无薪资批次"
                desc="点击右上角「核算本月薪资」，按当期薪资档案与考勤记录生成工资单。"
                action={<Button variant="primary" icon={<Coins size={15} />} onClick={openCalc}>核算本月薪资</Button>}
              />
            ) : (
              <div className="table-wrap">
                <table className="table table-compact" style={{ whiteSpace: 'nowrap' }}>
                  <thead>
                    <tr>
                      <th>核算期间</th>
                      <th>批次名称</th>
                      <th>状态</th>
                      <th className="th-right">发放人数</th>
                      <th className="th-right">应发合计</th>
                      <th className="th-right">实发合计</th>
                      <th className="th-right">企业成本</th>
                      <th>创建人</th>
                      <th>核算日期</th>
                      <th>确认时间</th>
                      <th>发放时间</th>
                      <th className="th-right" style={{ position: 'sticky', right: 0, background: '#fafbfc', zIndex: 1 }}>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runItems.map((r) => {
                      const st = statusOf(r.status);
                      return (
                        <tr key={r.id} className="clickable" onClick={() => openRun(r.id)}>
                          <td className="mono">{r.period}</td>
                          <td title={r.note || undefined}>
                            <div className="cell-main" style={{ maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.name}</div>
                          </td>
                          <td><Badge tone={st.tone} dot>{st.label}</Badge></td>
                          <td className="td-right">{r.employee_count ?? 0} 人</td>
                          <td className="td-right">{fmtMoney(r.gross_total)}</td>
                          <td className="td-right strong">{fmtMoney(r.net_total)}</td>
                          <td className="td-right">{fmtMoney(r.company_cost)}</td>
                          <td>{r.created_by_name || '—'}</td>
                          <td className="text-xs muted">{fmtDate(r.calculated_at)}</td>
                          <td className="text-xs muted">
                            <div>{fmtDate(r.confirmed_at)}</div>
                            <div className="cell-sub">{r.confirmed_at ? fmtDateTime(r.confirmed_at).slice(11) : '—'}</div>
                          </td>
                          <td className="text-xs muted">
                            <div>{fmtDate(r.paid_at)}</div>
                            <div className="cell-sub">{r.paid_at ? fmtDateTime(r.paid_at).slice(11) : '—'}</div>
                          </td>
                          <td className="td-right" onClick={(e) => e.stopPropagation()} style={{ position: 'sticky', right: 0, background: '#fff', zIndex: 1 }}>
                            <div className="row gap-4" style={{ justifyContent: 'flex-end' }}>
                              {canManage && (r.status === 'draft' || r.status === 'calculated') && (
                                <Button size="sm" variant="primary" loading={actingId === r.id} onClick={() => transition(r, 'confirm')}>确认</Button>
                              )}
                              {canManage && r.status === 'confirmed' && (
                                <Button size="sm" variant="success" loading={actingId === r.id} onClick={() => transition(r, 'pay')}>发放</Button>
                              )}
                              {r.status === 'paid' && <Badge tone="green" dot>已发放</Badge>}
                              <IconButton title="查看批次详情" onClick={() => openRun(r.id)}><ChevronRight size={16} /></IconButton>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}

      {activeTab === 'mine' && (
        <>
          {mineLoading ? (
            <Card className="card-pad"><Spinner label="正在加载我的工资条…" /></Card>
          ) : mineError ? (
            <Card className="card-pad"><ErrorState message={mineError} onRetry={loadMine} /></Card>
          ) : (
            <>
              {latest ? (
                <Card className="card-pad" style={{ marginBottom: 16 }}>
                  <div className="row-between">
                    <div>
                      <div className="panel-title" style={{ marginBottom: 4 }}>
                        <Receipt size={15} color="#6366f1" /> 最新一期工资条
                      </div>
                      <div className="row gap-8 wrap">
                        <span style={{ fontSize: 20, fontWeight: 700 }}>{latest.period}</span>
                        <Badge tone={statusOf(latest.run_status).tone} dot>{statusOf(latest.run_status).label}</Badge>
                        <span className="text-xs muted">{latest.run_name || '—'}</span>
                      </div>
                    </div>
                    <div className="text-xs muted">发放时间 {fmtDateTime(latest.paid_at)}</div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 14, marginTop: 16 }}>
                    <MoneyStat label="应发合计" value={fmtMoney(latest.gross_total)} />
                    <MoneyStat label="实发工资" value={fmtMoney(latest.net_pay)} accent />
                    <MoneyStat label="个人所得税" value={fmtMoney(latest.personal_tax)} />
                    <MoneyStat label="社保（个人）" value={fmtMoney(latest.social_insurance)} />
                    <MoneyStat label="公积金（个人）" value={fmtMoney(latest.housing_fund)} />
                  </div>
                </Card>
              ) : (
                <Card className="card-pad" style={{ marginBottom: 16 }}>
                  <EmptyState
                    icon={<FileText size={26} />}
                    title="暂无工资条"
                    desc="当前账号没有可查看的工资条，可能是尚未关联员工档案，或本期薪酬批次尚未确认发放。"
                  />
                </Card>
              )}

              <Card className="list-card">
                {myItems.length === 0 ? (
                  <EmptyState icon={<Wallet size={26} />} title="暂无历史工资条" desc="薪酬批次确认并发放后，你的工资条会出现在这里。" />
                ) : (
                  <div className="table-wrap">
                    <table className="table" style={{ minWidth: 780, whiteSpace: 'nowrap' }}>
                      <thead>
                        <tr>
                          <th>核算期间</th>
                          <th>批次</th>
                          <th className="th-right">应发合计</th>
                          <th className="th-right">扣款合计</th>
                          <th className="th-right">实发工资</th>
                          <th>状态</th>
                          <th>发放时间</th>
                          <th className="th-right">操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {myItems.map((p) => (
                          <tr key={p.id} className="clickable" onClick={() => setSlip(p)}>
                            <td className="mono">{p.period}</td>
                            <td>{p.run_name || '—'}</td>
                            <td className="td-right">{fmtMoney(p.gross_total)}</td>
                            <td className="td-right">{fmtMoney(p.total_deduction)}</td>
                            <td className="td-right strong">{fmtMoney(p.net_pay)}</td>
                            <td><Badge tone={statusOf(p.run_status).tone} dot>{statusOf(p.run_status).label}</Badge></td>
                            <td className="text-xs muted">{fmtDateTime(p.paid_at)}</td>
                            <td className="td-right">
                              <IconButton title="查看工资条明细" onClick={(e) => { e.stopPropagation(); setSlip(p); }}>
                                <ChevronRight size={16} />
                              </IconButton>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </>
          )}
        </>
      )}

      {/* 核算薪资 */}
      <Modal
        open={calcOpen}
        onClose={() => setCalcOpen(false)}
        title="核算本月薪资"
        subtitle="按当期薪资档案与考勤记录生成工资单，同一期间不可重复生成。"
        width={520}
        footer={
          <>
            <Button onClick={() => setCalcOpen(false)}>取消</Button>
            <Button variant="primary" loading={saving} onClick={submitCalc}>开始核算</Button>
          </>
        }
      >
        <Field label="核算期间" required hint="格式 YYYY-MM，例如 2026-12">
          <Input
            value={calcForm.period}
            onChange={(e) => setCalcForm((f) => ({ ...f, period: e.target.value }))}
            placeholder="2026-12"
          />
        </Field>
        <div className="mt-12">
          <Field label="核算备注" hint="选填，将记录在该薪资批次上">
            <Textarea
              rows={3}
              value={calcForm.note}
              onChange={(e) => setCalcForm((f) => ({ ...f, note: e.target.value }))}
              placeholder="例如：12 月薪资核算，含年度奖金调整"
            />
          </Field>
        </div>
        <div className="note-box mt-12">
          核算后批次状态为「已核算」，需先确认再发放；发放后员工即可在「我的工资条」中查看明细。
        </div>
      </Modal>

      {/* 批次详情 */}
      <RunDetailDrawer
        open={!!detailId}
        onClose={() => { setDetailId(null); setDetail(null); }}
        detail={detail}
        loading={detailLoading}
        canManage={canManage}
        acting={actingId}
        onTransition={transition}
      />

      {/* 工资条明细 */}
      <PayslipDrawer slip={slip} onClose={() => setSlip(null)} />
    </div>
  );
}
