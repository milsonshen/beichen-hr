import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CalendarCheck, Clock, LogIn, LogOut, Target, GraduationCap, Wallet, CalendarDays, ArrowRight,
  ListChecks, Award, Sparkles, UserRound, Mail, Phone, Building2, Briefcase, Hash,
} from 'lucide-react';
import { api, fmtDate, fmtDateTime, timeAgo, fmtMoney } from '../api';
import {
  PageHeader, Button, Card, Badge, Spinner, ErrorState, EmptyState, Progress, useToast, Desc, Section, Avatar, type Tone,
} from '../ui';

type Shift = { id: string; name: string; code?: string; start_time: string; end_time: string; is_rest?: boolean } | null;
type AttRecord = {
  work_date: string; clock_in?: string | null; clock_out?: string | null; status?: string | null;
  minutes_worked?: number | null; late_minutes?: number | null; early_leave_minutes?: number | null; overtime_minutes?: number | null;
};
type Balance = { type: string; label: string; total: number; used: number; pending: number; remaining: number };
type Objective = { id: string; title: string; category?: string | null; progress: number; status: string; cycle_name?: string | null; kr_count: number };
type Learning = {
  enrollment_id: string; status: string; progress: number; course_id: string; title: string; cover?: string | null;
  duration_minutes?: number | null; is_required: boolean; category?: string | null; lesson_count: number; completed_lessons: number;
  session_title?: string | null; session_start_at?: string | null; session_location?: string | null; upcoming?: boolean;
};
type Payslip = {
  id: string; net_pay: number; gross_total: number; personal_tax: number; social_insurance: number;
  housing_fund: number; period: string; run_name?: string | null; run_status?: string | null; paid_at?: string | null; confirmed_at?: string | null;
};
type PendingLeave = { id: string; request_no: string; leave_type: string; start_date: string; end_date: string; days: number; status: string; created_at: string };
type Summary = {
  linked: boolean;
  employee: null | {
    id: string; employee_no: string; name: string; avatar_color?: string | null; email?: string | null; phone?: string | null;
    hire_date?: string | null; status?: string | null; org_name?: string | null; org_path?: string | null;
    position_title?: string | null; manager_name?: string | null;
  };
  today: string | null;
  attendance: null | { shift: Shift; record: AttRecord | null; on_leave: null | { request_no: string; status: string; leave_type: string } };
  balances: Balance[];
  objectives: Objective[];
  learning: Learning[];
  learning_pending_count?: number;
  payslip: Payslip | null;
  pending_leaves: PendingLeave[];
};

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
const CATEGORY_LABEL: Record<string, string> = {
  growth: '成长', customer: '客户', efficiency: '效率', innovation: '创新', team: '团队',
};
const LEARNING_STATUS_LABEL: Record<string, string> = { enrolled: '待开始', in_progress: '学习中', completed: '已完成' };

function todayLabel(d?: string | null): string {
  if (!d) return '';
  const dt = new Date(`${String(d).slice(0, 10)}T00:00:00`);
  if (isNaN(dt.getTime())) return '';
  const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return `${d.slice(0, 4)} 年 ${Number(d.slice(5, 7))} 月 ${Number(d.slice(8, 10))} 日 · ${week[dt.getDay()]}`;
}

function tenure(hire?: string | null): string {
  if (!hire) return '—';
  const start = new Date(`${String(hire).slice(0, 10)}T00:00:00`);
  if (isNaN(start.getTime())) return '—';
  const now = new Date();
  let months = (now.getFullYear() - start.getFullYear()) * 12 + (now.getMonth() - start.getMonth());
  if (now.getDate() < start.getDate()) months -= 1;
  months = Math.max(0, months);
  const years = Math.floor(months / 12);
  const rest = months % 12;
  if (!years) return `${rest} 个月`;
  return rest ? `${years} 年 ${rest} 个月` : `${years} 年`;
}

export default function MyWork() {
  const toast = useToast();
  const nav = useNavigate();
  const [data, setData] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [clocking, setClocking] = useState(false);

  const load = useCallback(async () => {
    try {
      setError('');
      const d = await api<Summary>('/api/self/summary');
      setData(d);
    } catch (e: any) {
      setError(e?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function clock(action: 'in' | 'out') {
    setClocking(true);
    try {
      const r = await api<{ message?: string }>('/api/attendance/clock', { method: 'POST', body: { action } });
      toast.success(r?.message || (action === 'in' ? '上班打卡成功' : '下班打卡成功'));
      await load();
    } catch (e: any) {
      toast.error(e?.message || '打卡失败');
    } finally {
      setClocking(false);
    }
  }

  if (loading) {
    return (
      <div className="page">
        <PageHeader title="我的工作台" desc="聚合你的考勤、目标、学习与薪酬信息" />
        <Card><div className="card-pad" style={{ display: 'grid', placeItems: 'center', padding: 60 }}><Spinner /></div></Card>
      </div>
    );
  }

  if (error) {
    return (
      <div className="page">
        <PageHeader title="我的工作台" />
        <Card><ErrorState message={error} onRetry={load} /></Card>
      </div>
    );
  }

  if (!data || !data.linked || !data.employee) {
    return (
      <div className="page">
        <PageHeader title="我的工作台" desc="聚合你的考勤、目标、学习与薪酬信息" />
        <Card>
          <div className="card-pad">
            <EmptyState
              icon={<UserRound size={26} />}
              title="当前账号未绑定员工档案"
              desc="请联系 HR 在「员工档案」中把该账号关联到员工主体后，即可查看个人考勤、目标与薪酬信息。"
              action={<Button variant="primary" onClick={() => nav('/employees')}>前往员工档案</Button>}
            />
          </div>
        </Card>
      </div>
    );
  }

  const emp = data.employee;
  const att = data.attendance;
  const rec = att?.record ?? null;
  const shift = att?.shift ?? null;
  const onLeave = att?.on_leave ?? null;
  const annual = data.balances.find((b) => b.type === 'annual');
  const todoCount = (data.learning_pending_count ?? 0) + data.objectives.filter((o) => o.status !== 'completed').length;
  const canClockIn = !onLeave && !rec?.clock_in;
  const canClockOut = !onLeave && !!rec?.clock_in && !rec?.clock_out;

  return (
    <div className="page">
      <PageHeader
        eyebrow="WORKSPACE"
        title="我的工作台"
        desc={todayLabel(data.today)}
        actions={<Button variant="primary" icon={<Sparkles size={15} />} onClick={() => nav('/attendance')}>去打卡</Button>}
      />

      <div className="stat-grid">
        <div className="stat-card">
          <div className="stat-top">
            <span className="stat-label">今日出勤</span>
            <span className="stat-icon" style={{ background: 'rgba(5,150,105,.1)', color: 'var(--green)' }}><CalendarCheck size={17} /></span>
          </div>
          <div className="stat-value">
            {onLeave ? '休假中' : rec?.clock_in ? (rec?.clock_out ? '已完成' : '在岗') : '未打卡'}
          </div>
          <div className="stat-sub">
            {onLeave
              ? `${LEAVE_TYPE_LABEL[onLeave.leave_type] || onLeave.leave_type} · ${onLeave.request_no}`
              : shift ? `${shift.name} ${String(shift.start_time).slice(0, 5)}–${String(shift.end_time).slice(0, 5)}` : '今日无排班'}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-top">
            <span className="stat-label">待办事项</span>
            <span className="stat-icon" style={{ background: 'rgba(99,102,241,.12)', color: 'var(--indigo-500)' }}><ListChecks size={17} /></span>
          </div>
          <div className="stat-value">{todoCount}</div>
          <div className="stat-sub">{data.objectives.filter((o) => o.status !== 'completed').length} 个目标 · {data.learning_pending_count ?? 0} 个学习任务</div>
        </div>
        <div className="stat-card">
          <div className="stat-top">
            <span className="stat-label">年假余额</span>
            <span className="stat-icon" style={{ background: 'rgba(37,99,235,.1)', color: 'var(--blue)' }}><CalendarDays size={17} /></span>
          </div>
          <div className="stat-value">{annual ? annual.remaining : 0}<span style={{ fontSize: 13, color: 'var(--muted)', marginLeft: 4 }}>天</span></div>
          <div className="stat-sub">{annual ? `共 ${annual.total} 天，已用 ${annual.used} 天` : '暂无额度'}</div>
        </div>
        <div className="stat-card">
          <div className="stat-top">
            <span className="stat-label">最新实发</span>
            <span className="stat-icon" style={{ background: 'rgba(124,58,237,.1)', color: 'var(--purple)' }}><Wallet size={17} /></span>
          </div>
          <div className="stat-value">{data.payslip ? fmtMoney(data.payslip.net_pay) : '—'}</div>
          <div className="stat-sub">{data.payslip ? `${data.payslip.period} · ${data.payslip.run_name ?? '薪资单'}` : '暂无已确认薪资单'}</div>
        </div>
      </div>

      <div className="dash-grid">
        <div>
          <Card className="card-panel">
            <div className="panel-title">我的档案</div>
            <div className="card-pad">
              <div className="row" style={{ gap: 14, marginBottom: 16 }}>
                <Avatar name={emp.name} color={emp.avatar_color} size={48} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 16, fontWeight: 700 }}>{emp.name}</div>
                  <div className="faint text-xs" style={{ marginTop: 3 }}>
                    {emp.position_title || '—'} · {emp.org_name || '—'}
                  </div>
                </div>
                <span style={{ marginLeft: 'auto' }}><Badge tone={emp.status === 'active' ? 'green' : 'gray'}>
                  {emp.status === 'active' ? '在职' : emp.status === 'probation' ? '试用期' : emp.status || '在职'}
                </Badge></span>
              </div>
              <Desc
                cols={2}
                items={[
                  { label: '工号', value: <span className="mono">{emp.employee_no}</span> },
                  { label: '入职日期', value: fmtDate(emp.hire_date) },
                  { label: '所属部门', value: emp.org_name || '—' },
                  { label: '汇报对象', value: emp.manager_name || '—' },
                  { label: '邮箱', value: emp.email || '—' },
                  { label: '手机', value: emp.phone || '—' },
                  { label: '司龄', value: tenure(emp.hire_date) },
                ]}
              />
            </div>
          </Card>

          <Card className="card-panel" style={{ marginTop: 16 }}>
            <div className="panel-title">今日考勤</div>
            <div className="card-pad">
              <div className="row-between" style={{ marginBottom: 12 }}>
                <div>
                  <div style={{ fontSize: 14, fontWeight: 600 }}>
                    {shift ? shift.name : '今日无排班'}
                    {shift && <span className="faint text-xs" style={{ marginLeft: 8 }}>{String(shift.start_time).slice(0, 5)} – {String(shift.end_time).slice(0, 5)}</span>}
                  </div>
                  <div className="faint text-xs" style={{ marginTop: 3 }}>
                    {rec
                      ? `上班 ${fmtDateTime(rec.clock_in)} · 下班 ${rec.clock_out ? fmtDateTime(rec.clock_out) : '未打卡'}`
                      : '今天还没有打卡记录'}
                  </div>
                </div>
                {rec?.status && <Badge tone={STATUS_TONE[rec.status] ?? 'gray'}>{STATUS_LABEL[rec.status] ?? rec.status}</Badge>}
              </div>

              {onLeave && (
                <div className="note-box" style={{ marginBottom: 12 }}>
                  今天处于{LEAVE_TYPE_LABEL[onLeave.leave_type] || onLeave.leave_type}状态（{onLeave.request_no}），无需打卡。
                </div>
              )}

              <div className="row" style={{ gap: 10 }}>
                <Button variant={canClockIn ? 'primary' : 'secondary'} icon={<LogIn size={15} />} disabled={!canClockIn || clocking} onClick={() => clock('in')}>
                  {rec?.clock_in ? '已完成上班打卡' : '上班打卡'}
                </Button>
                <Button variant={canClockOut ? 'primary' : 'secondary'} icon={<LogOut size={15} />} disabled={!canClockOut || clocking} onClick={() => clock('out')}>
                  {rec?.clock_out ? '已完成下班打卡' : '下班打卡'}
                </Button>
                <Button icon={<CalendarDays size={15} />} onClick={() => nav('/attendance')}>考勤详情</Button>
              </div>

              {rec && (rec.late_minutes || rec.early_leave_minutes || rec.overtime_minutes || rec.minutes_worked) ? (
                <div className="row" style={{ gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                  {rec.minutes_worked ? <Badge tone="gray">工作 {Math.round(Number(rec.minutes_worked) / 60)} 小时</Badge> : null}
                  {rec.late_minutes ? <Badge tone="amber">迟到 {Math.round(Number(rec.late_minutes))} 分钟</Badge> : null}
                  {rec.early_leave_minutes ? <Badge tone="amber">早退 {Math.round(Number(rec.early_leave_minutes))} 分钟</Badge> : null}
                  {rec.overtime_minutes ? <Badge tone="purple">加班 {Math.round(Number(rec.overtime_minutes))} 分钟</Badge> : null}
                </div>
              ) : null}
            </div>
          </Card>

          <Card className="card-panel" style={{ marginTop: 16 }}>
            <Section
              title="我的目标"
              extra={<Button size="sm" onClick={() => nav('/performance')}>查看全部<ArrowRight size={13} /></Button>}
            >
              {data.objectives.length === 0 ? (
                <EmptyState title="暂无目标" desc="当前周期还没有分配给你的目标，去绩效中心创建或对齐一个。" />
              ) : (
                <div>
                  {data.objectives.map((o) => (
                    <div className="todo-mini" key={o.id}>
                      <div className="todo-mini-icon" style={{ background: 'rgba(99,102,241,.1)', color: 'var(--indigo-500)' }}><Target size={15} /></div>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="todo-mini-title">
                          {o.title}
                          {o.status === 'completed' && <Badge tone="green">已完成</Badge>}
                        </div>
                        <div className="todo-mini-sub">
                          {o.cycle_name || '未关联周期'}
                          {o.category ? ` · ${CATEGORY_LABEL[o.category] ?? o.category}` : ''} · {o.kr_count} 个关键结果
                        </div>
                        <div style={{ marginTop: 7 }}><Progress value={Number(o.progress) || 0} /></div>
                      </div>
                      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink-2)', minWidth: 40, textAlign: 'right' }}>
                        {Math.round(Number(o.progress) || 0)}%
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Section>
          </Card>

          <Card className="card-panel" style={{ marginTop: 16 }}>
            <Section
              title="学习任务"
              extra={<Button size="sm" onClick={() => nav('/training')}>培训中心<ArrowRight size={13} /></Button>}
            >
              {data.learning.length === 0 ? (
                <EmptyState title="暂无学习任务" desc="培训中心暂无与你相关的课程。" />
              ) : (
                <div>
                  {data.learning.map((l) => (
                    <div className="todo-mini" key={l.enrollment_id}>
                      <div className="todo-mini-icon" style={{ background: 'rgba(13,148,136,.1)', color: 'var(--teal)' }}><GraduationCap size={15} /></div>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="todo-mini-title">
                          {l.title}
                          {l.is_required ? <Badge tone="red">必修</Badge> : null}
                        </div>
                        <div className="todo-mini-sub">
                          {LEARNING_STATUS_LABEL[l.status] ?? l.status} · {l.completed_lessons}/{l.lesson_count} 课时
                          {l.duration_minutes ? ` · ${l.duration_minutes} 分钟` : ''}
                          {l.session_start_at ? ` · ${fmtDateTime(l.session_start_at)}` : ''}
                        </div>
                        <div style={{ marginTop: 7 }}><Progress value={Number(l.progress) || 0} tone="green" /></div>
                      </div>
                      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink-2)', minWidth: 40, textAlign: 'right' }}>
                        {Math.round(Number(l.progress) || 0)}%
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Section>
          </Card>
        </div>

        <div>
          <Card className="card-panel">
            <div className="panel-title">休假余额</div>
            <div className="card-pad">
              {data.balances.map((b) => {
                const pct = b.total > 0 ? Math.min(100, Math.round((Number(b.remaining) / Number(b.total)) * 100)) : 0;
                return (
                  <div key={b.type} style={{ marginBottom: 14 }}>
                    <div className="row-between" style={{ marginBottom: 6 }}>
                      <span style={{ fontSize: 13, fontWeight: 600 }}>{b.label}</span>
                      <span className="text-sm muted">剩余 {b.remaining} / {b.total} 天</span>
                    </div>
                    <Progress value={pct} tone={pct < 20 ? 'amber' : 'green'} />
                    <div className="faint text-xs" style={{ marginTop: 5 }}>
                      已用 {b.used} 天{b.pending ? ` · 审批中 ${b.pending} 天` : ''}
                    </div>
                  </div>
                );
              })}
              <Button icon={<CalendarDays size={15} />} onClick={() => nav('/attendance')} style={{ width: '100%' }}>申请休假</Button>
            </div>
          </Card>

          <Card className="card-panel" style={{ marginTop: 16 }}>
            <div className="panel-title">待处理申请</div>
            <div className="card-pad">
              {data.pending_leaves.length === 0 ? (
                <div className="faint text-sm" style={{ padding: '10px 0' }}>暂无待处理的休假申请</div>
              ) : (
                <div className="timeline">
                  {data.pending_leaves.map((l) => (
                    <div className="tl-item" key={l.id}>
                      <div className="tl-title">
                        {LEAVE_TYPE_LABEL[l.leave_type] || l.leave_type} · {l.days} 天
                        <Badge tone="amber">审批中</Badge>
                      </div>
                      <div className="tl-meta">{fmtDate(l.start_date)} — {fmtDate(l.end_date)} · 提交于 {timeAgo(l.created_at)}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>

          <Card className="card-panel" style={{ marginTop: 16 }}>
            <div className="panel-title">最新工资单</div>
            <div className="card-pad">
              {!data.payslip ? (
                <div className="faint text-sm" style={{ padding: '10px 0' }}>暂无已确认的薪资单</div>
              ) : (
                <>
                  <div className="row-between" style={{ marginBottom: 10 }}>
                    <div>
                      <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--ink)' }}>{fmtMoney(data.payslip.net_pay)}</div>
                      <div className="faint text-xs" style={{ marginTop: 3 }}>{data.payslip.period} · {data.payslip.run_name ?? '薪资单'}</div>
                    </div>
                    <Badge tone={data.payslip.run_status === 'paid' ? 'green' : 'blue'}>
                      {data.payslip.run_status === 'paid' ? '已发放' : '已确认'}
                    </Badge>
                  </div>
                  <div className="kv-row"><span className="muted">应发合计</span><span>{fmtMoney(data.payslip.gross_total)}</span></div>
                  <div className="kv-row"><span className="muted">社保公积金</span><span>{fmtMoney(Number(data.payslip.social_insurance) + Number(data.payslip.housing_fund))}</span></div>
                  <div className="kv-row"><span className="muted">个人所得税</span><span>{fmtMoney(data.payslip.personal_tax)}</span></div>
                  <Button size="sm" style={{ width: '100%', marginTop: 12 }} onClick={() => nav('/payroll')}>查看薪酬明细</Button>
                </>
              )}
            </div>
          </Card>

          <Card className="card-panel" style={{ marginTop: 16 }}>
            <div className="panel-title">快捷入口</div>
            <div className="card-pad">
              <div className="quick-grid">
                <button className="quick-item" onClick={() => nav('/attendance')}><CalendarCheck size={17} />考勤中心</button>
                <button className="quick-item" onClick={() => nav('/performance')}><Award size={17} />绩效管理</button>
                <button className="quick-item" onClick={() => nav('/training')}><GraduationCap size={17} />培训中心</button>
                <button className="quick-item" onClick={() => nav('/payroll')}><Wallet size={17} />薪酬中心</button>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
