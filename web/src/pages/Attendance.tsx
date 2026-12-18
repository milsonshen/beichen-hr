import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CalendarDays, CalendarCheck, Clock, LogIn, LogOut, Plus, Check, X, ChevronLeft, ChevronRight,
  Users, ListChecks, TrendingUp, CalendarPlus, Coffee, ShieldCheck,
} from 'lucide-react';
import { api, fmtDate, fmtDateTime, cn } from '../api';
import { useAuth } from '../auth';
import {
  PageHeader, Button, Card, Badge, Tabs, Modal, Field, Input, Select, Textarea, Spinner, ErrorState,
  EmptyState, Progress, useToast, Desc, Section, Avatar, type Tone,
} from '../ui';

const STATUS_TONE: Record<string, Tone> = {
  normal: 'green', late: 'amber', early_leave: 'amber', absent: 'red',
  leave: 'blue', rest: 'gray', overtime: 'purple', remote: 'teal',
};
const STATUS_LABEL: Record<string, string> = {
  normal: '正常', late: '迟到', early_leave: '早退', absent: '缺勤',
  leave: '休假', rest: '休息', overtime: '加班', remote: '远程',
};
const LEAVE_TYPE_LABEL: Record<string, string> = {
  annual: '年假', sick: '病假', personal: '事假', marriage: '婚假',
  maternity: '产假 / 陪产假', compensatory: '调休', other: '其他',
};
const LEAVE_STATUS_TONE: Record<string, Tone> = { pending: 'amber', approved: 'green', rejected: 'red', cancelled: 'gray' };
const LEAVE_STATUS_LABEL: Record<string, string> = { pending: '待审批', approved: '已通过', rejected: '已驳回', cancelled: '已撤回' };
const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function weekdayOf(d?: string | null): string {
  if (!d) return '';
  const dt = new Date(`${String(d).slice(0, 10)}T00:00:00`);
  return isNaN(dt.getTime()) ? '' : WEEK[dt.getDay()];
}
function workHours(rec: any): number | null {
  if (!rec?.clock_in || !rec?.clock_out) return null;
  const a = new Date(rec.clock_in).getTime();
  const b = new Date(rec.clock_out).getTime();
  if (isNaN(a) || isNaN(b) || b <= a) return null;
  return Math.round(((b - a) / 3_600_000) * 10) / 10;
}
function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function thisMonth(): string {
  return todayStr().slice(0, 7);
}
function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function rangeDates(start: string, end: string): string[] {
  const out: string[] = [];
  let cur = start;
  for (let i = 0; i < 60; i++) {
    out.push(cur);
    if (cur >= end) break;
    cur = addDays(cur, 1);
  }
  return out;
}

export default function Attendance() {
  const toast = useToast();
  const { can } = useAuth();
  const [sp, setSp] = useSearchParams();
  const canManage = can('attendance:manage');
  const canApprove = can('attendance:approve');
  const canTeam = canManage || canApprove;

  const [tab, setTab] = useState<string>(sp.get('tab') || 'mine');
  useEffect(() => {
    const t = sp.get('tab');
    if (t) setTab(t);
  }, [sp]);
  function switchTab(k: string) {
    setTab(k);
    if (sp.get('tab')) { sp.delete('tab'); setSp(sp, { replace: true }); }
  }

  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leaveForm, setLeaveForm] = useState({ leave_type: 'annual', start_date: '', end_date: '', reason: '' });
  const [leaveSaving, setLeaveSaving] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  async function submitLeave() {
    if (!leaveForm.start_date || !leaveForm.end_date) { toast.error('请选择开始与结束日期'); return; }
    if (leaveForm.reason.trim().length < 3) { toast.error('请填写至少 3 个字的请假事由'); return; }
    setLeaveSaving(true);
    try {
      const r = await api('/api/attendance/leaves', { method: 'POST', body: { ...leaveForm, reason: leaveForm.reason.trim() } });
      toast.success(`休假申请已提交（${r.request_no || ''}），等待审批`);
      setLeaveOpen(false);
      setLeaveForm({ leave_type: 'annual', start_date: '', end_date: '', reason: '' });
      setRefreshKey((k) => k + 1);
    } catch (e: any) { toast.error(e?.message || '提交失败'); } finally { setLeaveSaving(false); }
  }

  const tabs = useMemo(() => {
    const list: Array<{ key: string; label: string; icon: any }> = [
      { key: 'mine', label: '我的考勤', icon: <Clock size={15} /> },
      { key: 'schedule', label: '排班日历', icon: <CalendarDays size={15} /> },
      { key: 'leaves', label: '请假与审批', icon: <ListChecks size={15} /> },
    ];
    if (canTeam) list.splice(1, 0, { key: 'team', label: '团队考勤', icon: <Users size={15} /> });
    return list;
  }, [canTeam]);

  return (
    <div className="page">
      <PageHeader
        title="考勤中心"
        desc="打卡、排班与休假审批一站掌握，把每天的出勤与工时记录清楚。"
        actions={
          <Button variant="primary" icon={<Plus size={15} />} onClick={() => setLeaveOpen(true)}>申请请假</Button>
        }
      />

      <Tabs tabs={tabs} value={tab} onChange={switchTab} className="mb-4" />

      {tab === 'mine' && <MyAttendancePanel refreshKey={refreshKey} />}
      {tab === 'team' && canTeam && <TeamAttendancePanel />}
      {tab === 'schedule' && <SchedulePanel canManage={canManage} />}
      {tab === 'leaves' && <LeavesPanel canTeam={canTeam} refreshKey={refreshKey} onChanged={() => setRefreshKey((k) => k + 1)} />}

      <Modal
        open={leaveOpen}
        onClose={() => setLeaveOpen(false)}
        title="申请休假"
        subtitle="提交后将同步通知直属负责人与人力资源审批人"
        width={480}
        footer={<><Button onClick={() => setLeaveOpen(false)}>取消</Button><Button variant="primary" loading={leaveSaving} onClick={submitLeave}>提交申请</Button></>}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
          <Field label="休假类型" required>
            <Select value={leaveForm.leave_type} onChange={(e) => setLeaveForm({ ...leaveForm, leave_type: e.target.value })}>
              {Object.entries(LEAVE_TYPE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select>
          </Field>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <Field label="开始日期" required><Input type="date" value={leaveForm.start_date} onChange={(e) => setLeaveForm({ ...leaveForm, start_date: e.target.value })} /></Field>
            <Field label="结束日期" required><Input type="date" value={leaveForm.end_date} min={leaveForm.start_date} onChange={(e) => setLeaveForm({ ...leaveForm, end_date: e.target.value })} /></Field>
          </div>
          <Field label="请假事由" required hint="至少 3 个字，说明清楚便于审批">
            <Textarea rows={3} value={leaveForm.reason} onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })} placeholder="例如：家中有事需处理一天" />
          </Field>
        </div>
      </Modal>
    </div>
  );
}

/* ---------------- 我的考勤 ---------------- */
function MyAttendancePanel({ refreshKey }: { refreshKey: number }) {
  const toast = useToast();
  const [month, setMonth] = useState(thisMonth());
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [unlinked, setUnlinked] = useState(false);
  const [clocking, setClocking] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setData(await api('/api/attendance/me', { query: { month } })); }
    catch (e: any) {
      if (e?.code === 'NO_EMPLOYEE_LINK') { setUnlinked(true); setData(null); }
      else setError(e?.message || '加载失败');
    } finally { setLoading(false); }
  }, [month]);
  useEffect(() => { load(); }, [load, refreshKey]);

  async function clock(action: 'in' | 'out') {
    setClocking(action);
    try {
      const r = await api('/api/attendance/clock', { method: 'POST', body: { action } });
      toast.success(r?.message || '打卡成功');
      await load();
    } catch (e: any) { toast.error(e?.message || '打卡失败'); } finally { setClocking(''); }
  }

  if (loading && !data) return <Spinner label="正在加载考勤记录…" />;
  if (unlinked) return <EmptyState icon={<ShieldCheck size={26} />} title="当前账号未绑定员工档案" desc="请联系人力资源管理员将账号与员工档案关联后再使用考勤功能。" />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!data) return null;

  const today = data.today || todayStr();
  const todayRec = (data.records || []).find((r: any) => r.work_date === today);
  const stats = data.stats || {};
  const balances = data.balances || [];

  return (
    <>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.35fr) minmax(0, 1fr)', gap: 16, marginBottom: 16 }}>
        <Card className="card-pad">
          <div className="row-between" style={{ marginBottom: 12 }}>
            <div>
              <div className="panel-title">今日打卡</div>
              <div className="text-xs muted">{today} {weekdayOf(today)}</div>
            </div>
            {todayRec ? <Badge tone={STATUS_TONE[todayRec.status] || 'gray'} dot>{STATUS_LABEL[todayRec.status] || todayRec.status}</Badge> : <Badge tone="gray">未打卡</Badge>}
          </div>
          <div className="row gap-8 wrap" style={{ marginBottom: 14 }}>
            <span className="tag">{data.today_shift ? `${data.today_shift.name} ${data.today_shift.start_time?.slice(0, 5)} - ${data.today_shift.end_time?.slice(0, 5)}` : '今日无排班'}</span>
            {data.today_explicit && <span className="tag tag-skill">显式排班</span>}
            {data.today_shift?.is_rest && <span className="tag">休息日</span>}
          </div>
          <Desc
            cols={3}
            items={[
              { label: '上班打卡', value: todayRec?.clock_in ? fmtDateTime(todayRec.clock_in) : '—' },
              { label: '下班打卡', value: todayRec?.clock_out ? fmtDateTime(todayRec.clock_out) : '—' },
              { label: '在岗时长', value: workHours(todayRec) !== null ? `${workHours(todayRec)} 小时` : '—' },
            ]}
          />
          <div className="row gap-8 mt-4" style={{ marginTop: 14 }}>
            <Button
              variant={todayRec?.clock_in ? 'secondary' : 'primary'}
              icon={<LogIn size={15} />}
              loading={clocking === 'in'}
              disabled={!!todayRec?.clock_in}
              onClick={() => clock('in')}
            >
              上班打卡
            </Button>
            <Button
              variant={todayRec?.clock_out ? 'secondary' : 'primary'}
              icon={<LogOut size={15} />}
              loading={clocking === 'out'}
              disabled={!todayRec?.clock_in || !!todayRec?.clock_out}
              onClick={() => clock('out')}
            >
              下班打卡
            </Button>
          </div>
        </Card>

        <Card className="card-pad">
          <div className="panel-title" style={{ marginBottom: 12 }}>休假余额</div>
          {balances.length === 0 ? <div className="text-sm muted">暂无余额数据</div> : balances.map((b: any) => {
            const pct = b.total ? Math.round((b.remaining / b.total) * 100) : 0;
            return (
              <div key={b.type} style={{ marginBottom: 12 }}>
                <div className="row-between" style={{ marginBottom: 5 }}>
                  <span className="text-sm semibold">{b.label}</span>
                  <span className="text-xs muted">剩余 {b.remaining} 天 / 共 {b.total} 天</span>
                </div>
                <Progress value={pct} tone={pct > 40 ? 'green' : pct > 15 ? 'amber' : 'red'} />
                <div className="text-xs faint" style={{ marginTop: 4 }}>已用 {b.used} 天{b.pending ? ` · 待审批占用 ${b.pending} 天` : ''}</div>
              </div>
            );
          })}
        </Card>
      </div>

      <Section
        title="本月考勤明细"
        extra={<Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} style={{ width: 170 }} />}
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 14, marginBottom: 18 }}>
          <StatCard label="出勤天数" value={stats.attendance_days ?? 0} unit="天" />
          <StatCard label="正常出勤" value={stats.normal_days ?? 0} unit="天" tone="green" />
          <StatCard label="迟到 / 早退" value={`${stats.late_count ?? 0} / ${stats.early_leave_count ?? 0}`} unit="次" tone="amber" />
          <StatCard label="缺勤" value={stats.absent_count ?? 0} unit="天" tone="red" />
          <StatCard label="加班" value={stats.overtime_days ?? 0} unit="天" tone="purple" />
          <StatCard label="休假" value={stats.leave_days ?? 0} unit="天" tone="blue" />
        </div>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>日期</th><th>星期</th><th>状态</th><th>上班打卡</th><th>下班打卡</th><th className="th-right">在岗时长</th><th>备注</th>
              </tr>
            </thead>
            <tbody>
              {(data.records || []).length === 0 ? (
                <tr><td colSpan={7}><div className="empty"><p>本月还没有考勤记录</p></div></td></tr>
              ) : (data.records || []).map((r: any) => (
                <tr key={r.id}>
                  <td className="mono">{r.work_date}</td>
                  <td className="muted">{weekdayOf(r.work_date)}</td>
                  <td><Badge tone={STATUS_TONE[r.status] || 'gray'} dot>{STATUS_LABEL[r.status] || r.status}</Badge></td>
                  <td className="mono">{r.clock_in ? fmtDateTime(r.clock_in) : '—'}</td>
                  <td className="mono">{r.clock_out ? fmtDateTime(r.clock_out) : '—'}</td>
                  <td className="th-right mono">{workHours(r) !== null ? `${workHours(r)}h` : '—'}</td>
                  <td className="muted text-sm">{r.note || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {(data.leaves || []).length > 0 && (
          <div style={{ marginTop: 18 }}>
            <div className="panel-title" style={{ marginBottom: 8 }}>本月休假记录</div>
            <div className="table-wrap">
              <table className="table table-compact">
                <thead><tr><th>单号</th><th>类型</th><th>起止</th><th className="th-right">天数</th><th>状态</th><th>审批人</th></tr></thead>
                <tbody>
                  {data.leaves.map((l: any) => (
                    <tr key={l.id}>
                      <td className="mono">{l.request_no}</td>
                      <td>{LEAVE_TYPE_LABEL[l.leave_type] || l.leave_type}</td>
                      <td className="mono">{l.start_date} ~ {l.end_date}</td>
                      <td className="th-right mono">{l.days}</td>
                      <td><Badge tone={LEAVE_STATUS_TONE[l.status] || 'gray'}>{LEAVE_STATUS_LABEL[l.status] || l.status}</Badge></td>
                      <td className="muted text-sm">{l.approver_name || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Section>
    </>
  );
}

/* ---------------- 团队考勤 ---------------- */
function TeamAttendancePanel() {
  const [date, setDate] = useState(todayStr());
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setData(await api('/api/attendance/overview', { query: { date } })); }
    catch (e: any) { setError(e?.message || '加载失败'); } finally { setLoading(false); }
  }, [date]);
  useEffect(() => { load(); }, [load]);

  if (loading && !data) return <Spinner label="正在加载团队考勤…" />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!data) return null;

  const s = data.summary || {};
  return (
    <>
      <Section
        title="团队出勤总览"
        extra={<Input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ width: 170 }} />}
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 14, marginBottom: 18 }}>
          <StatCard label="在册应到" value={s.total ?? 0} unit="人" />
          <StatCard label="实际出勤" value={s.present ?? 0} unit="人" tone="green" />
          <StatCard label="迟到 / 早退" value={`${s.late ?? 0} / ${s.early_leave ?? 0}`} unit="人" tone="amber" />
          <StatCard label="请假 / 缺勤" value={`${s.leave ?? 0} / ${s.absent ?? 0}`} unit="人" tone="red" />
          <StatCard label="未打下班卡" value={s.pending_clockout ?? 0} unit="人" tone="purple" />
          <StatCard label="出勤率" value={s.attendance_rate ?? 0} unit="%" tone="green" />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)', gap: 16 }}>
          <Card className="card-pad">
            <div className="panel-title" style={{ marginBottom: 10 }}>近 7 个工作日出勤趋势</div>
            {(data.trend || []).length === 0 ? <div className="text-sm muted">暂无趋势数据</div> : (
              <div className="bars">
                {data.trend.map((t: any) => (
                  <div className="bar-col" key={t.date}>
                    <div className="bar-val">{t.rate}%</div>
                    <div className="bar-fill" style={{ height: `${Math.max(4, t.rate)}%` }} />
                    <div className="bar-label">{t.label}</div>
                  </div>
                ))}
              </div>
            )}
          </Card>
          <Card className="card-pad">
            <div className="panel-title" style={{ marginBottom: 10 }}>部门分布</div>
            {(data.by_org || []).length === 0 ? <div className="text-sm muted">暂无部门数据</div> : (data.by_org || []).map((o: any) => (
              <div key={o.name} style={{ marginBottom: 10 }}>
                <div className="row-between text-sm" style={{ marginBottom: 4 }}>
                  <span className="semibold">{o.name}</span>
                  <span className="muted text-xs">出勤 {o.present}/{o.total} · 迟到 {o.late} · 请假 {o.leave} · 缺勤 {o.absent}</span>
                </div>
                <Progress value={o.total ? Math.round((o.present / o.total) * 100) : 0} tone="green" />
              </div>
            ))}
          </Card>
        </div>
      </Section>

      <Section title="当日考勤明细">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>员工</th><th>部门 / 职位</th><th>状态</th><th>班次</th><th>上班</th><th>下班</th><th>备注</th></tr>
            </thead>
            <tbody>
              {(data.items || []).length === 0 ? (
                <tr><td colSpan={7}><div className="empty"><p>当日没有可统计的员工</p></div></td></tr>
              ) : (data.items || []).map((it: any) => (
                <tr key={it.employee_id}>
                  <td>
                    <div className="user-cell">
                      <Avatar name={it.name} color={it.avatar_color} size={30} />
                      <div>
                        <div className="cell-main">{it.name}</div>
                        <div className="cell-sub mono">{it.employee_no}</div>
                      </div>
                    </div>
                  </td>
                  <td className="muted text-sm">{it.org_name || '—'} · {it.position_name || '—'}</td>
                  <td>
                    <Badge tone={STATUS_TONE[it.status] || 'gray'} dot>
                      {STATUS_LABEL[it.status] || it.status}{it.leave_label ? ` · ${it.leave_label}` : ''}
                    </Badge>
                  </td>
                  <td className="text-sm">{it.shift_name || '—'}</td>
                  <td className="mono">{it.clock_in ? fmtDateTime(it.clock_in) : '—'}</td>
                  <td className="mono">{it.clock_out ? fmtDateTime(it.clock_out) : '—'}</td>
                  <td className="muted text-sm">{it.note || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </>
  );
}

/* ---------------- 排班日历 ---------------- */
function SchedulePanel({ canManage }: { canManage: boolean }) {
  const toast = useToast();
  const [start, setStart] = useState(todayStr());
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [cell, setCell] = useState<any>(null);
  const [cellShift, setCellShift] = useState('');
  const [cellNote, setCellNote] = useState('');
  const [saving, setSaving] = useState(false);

  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulk, setBulk] = useState({ start: todayStr(), end: todayStr(), shift_id: '', scope: 'all', employee_ids: [] as string[] });
  const [bulkSaving, setBulkSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setData(await api('/api/attendance/schedule', { query: { start } })); }
    catch (e: any) { setError(e?.message || '加载失败'); } finally { setLoading(false); }
  }, [start]);
  useEffect(() => { load(); }, [load]);

  const assignMap = useMemo(() => {
    const m = new Map<string, any>();
    for (const a of data?.assignments || []) m.set(`${a.employee_id}|${a.work_date}`, a);
    return m;
  }, [data]);

  function openCell(employeeId: string, workDate: string) {
    const a = assignMap.get(`${employeeId}|${workDate}`);
    setCell({ employeeId, workDate, employeeName: (data?.employees || []).find((e: any) => e.id === employeeId)?.name });
    setCellShift(a?.shift_id || '');
    setCellNote(a?.note || '');
  }

  async function saveCell() {
    if (!cellShift) { toast.error('请选择班次'); return; }
    setSaving(true);
    try {
      await api('/api/attendance/schedule', {
        method: 'PUT',
        body: { employee_id: cell.employeeId, work_date: cell.workDate, shift_id: cellShift, note: cellNote || null },
      });
      toast.success('排班已更新');
      setCell(null);
      await load();
    } catch (e: any) { toast.error(e?.message || '保存失败'); } finally { setSaving(false); }
  }

  async function saveBulk() {
    if (!bulk.shift_id) { toast.error('请选择班次'); return; }
    const dates = rangeDates(bulk.start, bulk.end);
    if (dates.length > 14) { toast.error('一次最多排 14 天'); return; }
    if (bulk.scope !== 'all' && bulk.employee_ids.length === 0) { toast.error('请至少选择一位员工'); return; }
    setBulkSaving(true);
    try {
      const r = await api('/api/attendance/schedule/bulk', {
        method: 'POST',
        body: { employee_ids: bulk.scope === 'all' ? 'all' : bulk.employee_ids, dates, shift_id: bulk.shift_id },
      });
      toast.success(`批量排班完成，共写入 ${r.count} 条`);
      setBulkOpen(false);
      await load();
    } catch (e: any) { toast.error(e?.message || '批量排班失败'); } finally { setBulkSaving(false); }
  }

  if (loading && !data) return <Spinner label="正在加载排班…" />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!data) return null;

  const days = data.days || [];
  const employees = data.employees || [];
  const shifts = data.shifts || [];

  return (
    <>
      <Section
        title="排班日历"
        extra={
          <div className="row gap-8">
            <Button size="sm" icon={<ChevronLeft size={15} />} onClick={() => setStart(addDays(start, -7))}>上一周</Button>
            <span className="text-sm mono" style={{ minWidth: 190, textAlign: 'center' }}>{data.start} ~ {data.end}</span>
            <Button size="sm" icon={<ChevronRight size={15} />} onClick={() => setStart(addDays(start, 7))}>下一周</Button>
            {canManage && <Button size="sm" variant="primary" icon={<CalendarPlus size={15} />} onClick={() => { setBulk({ start: data.start, end: data.end, shift_id: shifts[0]?.id || '', scope: 'all', employee_ids: [] }); setBulkOpen(true); }}>批量排班</Button>}
          </div>
        }
      >
        <div className="table-wrap">
          <table className="table table-compact">
            <thead>
              <tr>
                <th style={{ minWidth: 150 }}>员工</th>
                {days.map((d: any) => (
                  <th key={d.date} className={d.is_today ? 'th-right' : ''}>
                    <div>{d.weekday}</div>
                    <div className="mono text-xs muted">{d.date.slice(5)}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {employees.length === 0 ? (
                <tr><td colSpan={days.length + 1}><div className="empty"><p>暂无可排班的员工</p></div></td></tr>
              ) : employees.map((e: any) => (
                <tr key={e.id}>
                  <td>
                    <div className="user-cell">
                      <Avatar name={e.name} color={e.avatar_color} size={26} />
                      <div>
                        <div className="cell-main">{e.name}</div>
                        <div className="cell-sub">{e.org_name || '—'}</div>
                      </div>
                    </div>
                  </td>
                  {days.map((d: any) => {
                    const a = assignMap.get(`${e.id}|${d.date}`);
                    const shift = shifts.find((s: any) => s.id === a?.shift_id);
                    return (
                      <td key={d.date} style={{ background: d.is_today ? 'rgba(99,102,241,.05)' : undefined }}>
                        <button
                          className="tag"
                          style={{ cursor: canManage ? 'pointer' : 'default', border: 'none', background: shift ? `${shift.color}18` : 'transparent', color: shift ? shift.color : undefined }}
                          onClick={() => canManage && openCell(e.id, d.date)}
                        >
                          {shift ? shift.code : '—'}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="row gap-8 wrap mt-4" style={{ marginTop: 12 }}>
          {shifts.map((s: any) => (
            <span key={s.id} className="tag" style={{ background: `${s.color}18`, color: s.color }}>
              {s.code} {s.name} {s.start_time?.slice(0, 5)}-{s.end_time?.slice(0, 5)}
            </span>
          ))}
        </div>
      </Section>

      <Modal
        open={!!cell}
        onClose={() => setCell(null)}
        title="调整排班"
        subtitle={cell ? `${cell.employeeName || ''} · ${cell.workDate} ${weekdayOf(cell.workDate)}` : ''}
        width={430}
        footer={<><Button onClick={() => setCell(null)}>取消</Button><Button variant="primary" loading={saving} onClick={saveCell}>保存排班</Button></>}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
          <Field label="班次" required>
            <Select value={cellShift} onChange={(e) => setCellShift(e.target.value)}>
              <option value="">请选择班次</option>
              {shifts.map((s: any) => <option key={s.id} value={s.id}>{s.code} {s.name}（{s.start_time?.slice(0, 5)} - {s.end_time?.slice(0, 5)}）</option>)}
            </Select>
          </Field>
          <Field label="备注" hint="可选，例如「客户现场支持」">
            <Input value={cellNote} onChange={(e) => setCellNote(e.target.value)} maxLength={120} />
          </Field>
        </div>
      </Modal>

      <Modal
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        title="批量排班"
        subtitle="为一段日期批量安排班次，最多 14 天"
        width={520}
        footer={<><Button onClick={() => setBulkOpen(false)}>取消</Button><Button variant="primary" loading={bulkSaving} onClick={saveBulk}>确认排班</Button></>}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <Field label="开始日期" required><Input type="date" value={bulk.start} onChange={(e) => setBulk({ ...bulk, start: e.target.value })} /></Field>
            <Field label="结束日期" required><Input type="date" value={bulk.end} min={bulk.start} onChange={(e) => setBulk({ ...bulk, end: e.target.value })} /></Field>
          </div>
          <Field label="班次" required>
            <Select value={bulk.shift_id} onChange={(e) => setBulk({ ...bulk, shift_id: e.target.value })}>
              <option value="">请选择班次</option>
              {shifts.map((s: any) => <option key={s.id} value={s.id}>{s.code} {s.name}</option>)}
            </Select>
          </Field>
          <Field label="适用人员" required>
            <Select value={bulk.scope} onChange={(e) => setBulk({ ...bulk, scope: e.target.value })}>
              <option value="all">全体在职员工</option>
              <option value="custom">指定员工</option>
            </Select>
          </Field>
          {bulk.scope === 'custom' && (
            <div style={{ maxHeight: 190, overflow: 'auto', border: '1px solid var(--line-2)', borderRadius: 10, padding: 10 }}>
              {employees.map((e: any) => (
                <label key={e.id} className="row gap-8 text-sm" style={{ padding: '5px 2px', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={bulk.employee_ids.includes(e.id)}
                    onChange={(ev) => setBulk({
                      ...bulk,
                      employee_ids: ev.target.checked ? [...bulk.employee_ids, e.id] : bulk.employee_ids.filter((x) => x !== e.id),
                    })}
                  />
                  <span>{e.name}</span>
                  <span className="muted text-xs">{e.employee_no} · {e.org_name || '—'}</span>
                </label>
              ))}
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}

/* ---------------- 请假与审批 ---------------- */
function LeavesPanel({ canTeam, refreshKey, onChanged }: { canTeam: boolean; refreshKey: number; onChanged: () => void }) {
  const toast = useToast();
  const [scope, setScope] = useState<'mine' | 'team'>(canTeam ? 'team' : 'mine');
  const [status, setStatus] = useState('all');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [decision, setDecision] = useState<{ leave: any; action: 'approved' | 'rejected' } | null>(null);
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setData(await api('/api/attendance/leaves', { query: { scope, status } })); }
    catch (e: any) { setError(e?.message || '加载失败'); } finally { setLoading(false); }
  }, [scope, status]);
  useEffect(() => { load(); }, [load, refreshKey]);

  async function decide() {
    if (!decision) return;
    setBusy(decision.leave.id);
    try {
      await api(`/api/attendance/leaves/${decision.leave.id}/decision`, { method: 'PATCH', body: { decision: decision.action, note: note || undefined } });
      toast.success(decision.action === 'approved' ? '已通过该休假申请' : '已驳回该休假申请');
      setDecision(null); setNote('');
      await load();
    } catch (e: any) { toast.error(e?.message || '审批失败'); } finally { setBusy(''); }
  }

  async function cancel(l: any) {
    setBusy(l.id);
    try {
      await api(`/api/attendance/leaves/${l.id}/cancel`, { method: 'PATCH' });
      toast.success('已撤回申请');
      await load(); onChanged();
    } catch (e: any) { toast.error(e?.message || '撤回失败'); } finally { setBusy(''); }
  }

  const tabs = [{ key: 'mine', label: '我的申请' }, ...(canTeam ? [{ key: 'team', label: '团队审批' }] : [])];

  return (
    <>
      <Section
        title="休假申请与审批"
        extra={
          <div className="row gap-8">
            {canTeam && (
              <div className="segmented">
                {tabs.map((t) => (
                  <button key={t.key} className={cn(scope === t.key && 'active')} onClick={() => setScope(t.key as any)}>{t.label}</button>
                ))}
              </div>
            )}
            <Select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 130 }}>
              <option value="all">全部状态</option>
              <option value="pending">待审批</option>
              <option value="approved">已通过</option>
              <option value="rejected">已驳回</option>
              <option value="cancelled">已撤回</option>
            </Select>
          </div>
        }
      >
        {loading && !data ? <Spinner label="正在加载休假申请…" /> : error ? <ErrorState message={error} onRetry={load} /> : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>单号</th><th>员工</th><th>类型</th><th>起止</th><th className="th-right">天数</th><th>状态</th><th>审批人</th><th>操作</th>
                </tr>
              </thead>
              <tbody>
                {(data?.items || []).length === 0 ? (
                  <tr><td colSpan={8}><div className="empty"><p>暂无休假申请</p></div></td></tr>
                ) : (data?.items || []).map((l: any) => (
                  <tr key={l.id}>
                    <td className="mono">{l.request_no}</td>
                    <td>
                      {scope === 'team' ? (
                        <div className="user-cell">
                          <Avatar name={l.employee_name} color={l.avatar_color} size={28} />
                          <div><div className="cell-main">{l.employee_name}</div><div className="cell-sub mono">{l.employee_no}</div></div>
                        </div>
                      ) : <span className="text-sm">我</span>}
                    </td>
                    <td>{LEAVE_TYPE_LABEL[l.leave_type] || l.leave_type}</td>
                    <td className="mono text-sm">{l.start_date} ~ {l.end_date}</td>
                    <td className="th-right mono">{l.days}</td>
                    <td><Badge tone={LEAVE_STATUS_TONE[l.status] || 'gray'}>{LEAVE_STATUS_LABEL[l.status] || l.status}</Badge></td>
                    <td className="muted text-sm">{l.approver_name || '—'}</td>
                    <td>
                      <div className="row gap-4">
                        {scope === 'team' && l.can_decide && (
                          <>
                            <Button size="sm" variant="success" icon={<Check size={13} />} onClick={() => { setDecision({ leave: l, action: 'approved' }); setNote(''); }}>通过</Button>
                            <Button size="sm" variant="danger" icon={<X size={13} />} onClick={() => { setDecision({ leave: l, action: 'rejected' }); setNote(''); }}>驳回</Button>
                          </>
                        )}
                        {scope === 'mine' && l.status === 'pending' && (
                          <Button size="sm" loading={busy === l.id} onClick={() => cancel(l)}>撤回</Button>
                        )}
                        {!l.can_decide && scope === 'mine' && l.status !== 'pending' && <span className="faint text-xs">—</span>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Modal
        open={!!decision}
        onClose={() => setDecision(null)}
        title={decision?.action === 'approved' ? '通过休假申请' : '驳回休假申请'}
        subtitle={decision ? `${decision.leave.employee_name || ''} · ${decision.leave.request_no} · ${decision.leave.start_date} ~ ${decision.leave.end_date}（${decision.leave.days} 天）` : ''}
        width={460}
        footer={<><Button onClick={() => setDecision(null)}>取消</Button><Button variant={decision?.action === 'approved' ? 'primary' : 'danger'} loading={!!busy} onClick={decide}>{decision?.action === 'approved' ? '确认通过' : '确认驳回'}</Button></>}
      >
        <Field label="审批说明" hint="可选，会通知申请人">
          <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="例如：同意，注意做好工作交接" />
        </Field>
      </Modal>
    </>
  );
}

/* ---------------- 小组件 ---------------- */
function StatCard({ label, value, unit, tone }: { label: string; value: any; unit?: string; tone?: 'green' | 'amber' | 'red' | 'purple' | 'blue' }) {
  const color: Record<string, string> = {
    green: 'var(--green)', amber: 'var(--amber)', red: 'var(--red)', purple: '#8b5cf6', blue: 'var(--blue)',
  };
  return (
    <div className="stat-card">
      <div className="stat-top"><span className="stat-label">{label}</span></div>
      <div className="stat-value" style={tone ? { color: color[tone] } : undefined}>{value}{unit && <small>{unit}</small>}</div>
    </div>
  );
}
