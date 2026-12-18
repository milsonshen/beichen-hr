import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Users, Briefcase, UserSearch, Rocket, ArrowRight, CalendarClock, ClipboardCheck, TrendingUp, Sparkles,
  UserPlus, Plus, BadgeCheck, Clock, ChevronRight, Activity, Cake,
} from 'lucide-react';
import { api, fmtDate, fmtDateTime, timeAgo, cn } from '../api';
import { useAuth } from '../auth';
import { Avatar, Badge, Card, EmptyState, ErrorState, PageHeader, Spinner, Progress } from '../ui';
import { STAGE_MAP } from '../constants';

export default function Dashboard() {
  const { user, can, unread } = useAuth();
  const nav = useNavigate();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  function load() {
    setLoading(true); setError('');
    api('/api/dashboard/summary').then(setData).catch((e) => setError(e?.message || '加载失败')).finally(() => setLoading(false));
  }
  useEffect(load, []);

  if (loading) return <div className="page"><Spinner label="正在汇总数据…" /></div>;
  if (error) return <div className="page"><ErrorState message={error} onRetry={load} /></div>;
  if (!data) return null;

  const stats = data.stats || {};
  const emp = stats.employees || {};
  const rec = stats.recruiting || {};
  const hrView = can('recruiting:read') || can('onboarding:read');
  const hour = new Date().getHours();
  const greet = hour < 6 ? '夜深了' : hour < 12 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
  const today = new Date();
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
  const funnel: any[] = data.funnel || [];
  const maxFunnel = Math.max(1, ...funnel.map((f) => f.count || 0));
  const dept: any[] = data.dept_distribution || [];
  const maxDept = Math.max(1, ...dept.map((d) => d.count || 0));
  const trend: any[] = data.hire_trend || [];
  const maxTrend = Math.max(1, ...trend.map((t) => t.count || 0));
  const todos: any[] = data.my_todos || [];
  const interviews: any[] = data.upcoming_interviews || [];
  const probation: any[] = data.probation || [];
  const recent: any[] = data.recent_hires || [];
  const activity: any[] = data.activity || [];

  const cards = hrView ? [
    { label: '在职员工', value: emp.total ?? 0, unit: '人', icon: <Users size={17} />, bg: '#eef2ff', color: '#4f46e5', sub: `试用期 ${emp.probation ?? 0} 人 · 正式 ${Math.max(0, (emp.active_total ?? 0) - (emp.probation ?? 0))} 人` },
    { label: '招聘中需求', value: rec.open ?? 0, unit: '个', icon: <Briefcase size={17} />, bg: '#ecfdf5', color: '#059669', sub: `计划招聘 ${rec.open_headcount ?? 0} 人 · 草稿 ${rec.draft ?? 0} 个` },
    { label: '候选人在库', value: stats.candidates ?? 0, unit: '人', icon: <UserSearch size={17} />, bg: '#fff7ed', color: '#d97706', sub: `待审批 Offer ${stats.pending_offers ?? 0} 份 · 已录用 ${stats.applications_hired ?? 0} 人` },
    { label: '入职办理中', value: stats.onboarding_in_progress ?? 0, unit: '人', icon: <Rocket size={17} />, bg: '#f5f3ff', color: '#7c3aed', sub: `未读通知 ${unread} 条` },
  ] : [
    { label: '我的待办', value: todos.length, unit: '项', icon: <ClipboardCheck size={17} />, bg: '#eef2ff', color: '#4f46e5', sub: '需要我处理的审批与任务' },
    { label: '即将面试', value: interviews.length, unit: '场', icon: <CalendarClock size={17} />, bg: '#f5f3ff', color: '#7c3aed', sub: '我参与或负责的面试安排' },
    { label: '试用期提醒', value: probation.length, unit: '人', icon: <Clock size={17} />, bg: '#fff7ed', color: '#d97706', sub: '临近转正节点的同事' },
    { label: '未读通知', value: unread, unit: '条', icon: <Activity size={17} />, bg: '#ecfdf5', color: '#059669', sub: '点击右上角铃铛查看' },
  ];

  const quickActions = [
    can('recruiting:write') && { label: '发起招聘需求', icon: <Plus size={17} />, to: '/recruiting/requisitions?new=1' },
    can('recruiting:write') && { label: '录入候选人', icon: <UserSearch size={17} />, to: '/recruiting/candidates?new=1' },
    can('employee:write') && { label: '新增员工档案', icon: <UserPlus size={17} />, to: '/employees?new=1' },
    can('workflow:read') && { label: '查看审批中心', icon: <BadgeCheck size={17} />, to: '/approvals' },
    can('recruiting:read') && { label: '打开招聘看板', icon: <Briefcase size={17} />, to: '/recruiting/pipeline' },
    can('ai:use') && { label: 'AI 生成职位描述', icon: <Sparkles size={17} />, to: '#ai' },
  ].filter(Boolean) as Array<{ label: string; icon: any; to: string }>;

  return (
    <div className="page">
      <PageHeader
        eyebrow={`${today.getFullYear()} 年 ${today.getMonth() + 1} 月 ${today.getDate()} 日 · 星期${weekdays[today.getDay()]}`}
        title={`${greet}，${user?.name || ''}`}
        desc={hrView ? '这是团队今天的人才动态与待办事项。' : '这里汇总了与你相关的待办、面试与团队提醒。'}
      />

      <div className="stat-grid">
        {cards.map((c) => (
          <div className="stat-card" key={c.label}>
            <div className="stat-top"><span className="stat-label">{c.label}</span><span className="stat-icon" style={{ background: c.bg, color: c.color }}>{c.icon}</span></div>
            <div className="stat-value">{c.value}<small>{c.unit}</small></div>
            <div className="stat-sub">{c.sub}</div>
          </div>
        ))}
      </div>

      {quickActions.length > 0 && (
        <Card className="card-pad" style={{ marginBottom: 16 }}>
          <div className="panel-title"><Sparkles size={15} color="#6366f1" /> 快捷入口</div>
          <div className="quick-grid">
            {quickActions.map((q) => (
              <button key={q.label} className="quick-item" onClick={() => { if (q.to === '#ai') { nav('/recruiting/requisitions'); } else nav(q.to); }}>{q.icon}{q.label}</button>
            ))}
          </div>
        </Card>
      )}

      <div className="dash-grid">
        <Card className="card-pad">
          <div className="row-between mb-12"><div className="panel-title" style={{ marginBottom: 0 }}><TrendingUp size={15} color="#6366f1" /> 招聘漏斗</div><span className="text-xs muted">按当前阶段统计 · 共 {stats.candidates ?? 0} 位候选人</span></div>
          {funnel.length === 0 ? <EmptyState title="暂无招聘漏斗数据" /> : (
            <div className="funnel">
              {funnel.map((f) => (
                <div className="funnel-row" key={f.stage}>
                  <span className="muted">{f.label}</span>
                  <div className="funnel-track"><div className="funnel-bar" style={{ width: `${Math.max(4, ((f.count || 0) / maxFunnel) * 100)}%` }} /></div>
                  <span className="funnel-count">{f.count ?? 0}</span>
                </div>
              ))}
            </div>
          )}
          {can('recruiting:read') && (
            <div className="row mt-16" style={{ gap: 16 }}>
              <button className="btn btn-link btn-sm" onClick={() => nav('/recruiting/pipeline')}>进入招聘看板 <ArrowRight size={13} /></button>
              <button className="btn btn-link btn-sm" onClick={() => nav('/recruiting/requisitions')}>查看全部需求 <ArrowRight size={13} /></button>
            </div>
          )}
        </Card>
        <Card className="card-pad">
          <div className="row-between mb-12"><div className="panel-title" style={{ marginBottom: 0 }}><Users size={15} color="#6366f1" /> 部门人数分布</div><span className="text-xs muted">在职员工</span></div>
          {dept.length === 0 ? <EmptyState title="暂无组织数据" /> : (
            <div className="dept-list">
              {dept.map((d) => (
                <div className="dept-row" key={d.name}>
                  <span className="dept-name" title={d.name}>{d.name}</span>
                  <div className="dept-bar"><i style={{ width: `${Math.max(3, ((d.count || 0) / maxDept) * 100)}%` }} /></div>
                  <span className="dept-count">{d.count}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <div className="dash-grid-2">
        <Card className="card-pad">
          <div className="row-between mb-12">
            <div className="panel-title" style={{ marginBottom: 0 }}><ClipboardCheck size={15} color="#d97706" /> 我的待办 {todos.length > 0 && <span className="badge badge-amber">{todos.length}</span>}</div>
            {can('workflow:read') && <button className="btn btn-link btn-sm" onClick={() => nav('/approvals')}>全部审批 <ChevronRight size={13} /></button>}
          </div>
          {todos.length === 0 ? (
            <EmptyState icon={<ClipboardCheck size={24} />} title="暂无待办事项" desc="目前没有需要你处理的审批，保持高效节奏。" />
          ) : todos.slice(0, 5).map((t) => (
            <div key={t.task_id || t.id} className="todo-mini" onClick={() => nav('/approvals')}>
              <span className="todo-mini-icon"><ClipboardCheck size={15} /></span>
              <div className="grow">
                <div className="todo-mini-title">{t.title}</div>
                <div className="todo-mini-sub">{t.applicant_name} · {t.step_name || t.current_step_name} · {timeAgo(t.task_created_at || t.created_at)}</div>
              </div>
              <ChevronRight size={16} color="#94a3b8" style={{ marginTop: 6 }} />
            </div>
          ))}
        </Card>

        <Card className="card-pad">
          <div className="row-between mb-12"><div className="panel-title" style={{ marginBottom: 0 }}><CalendarClock size={15} color="#7c3aed" /> 即将开始的面试</div><span className="text-xs muted">{interviews.length} 场</span></div>
          {interviews.length === 0 ? <EmptyState icon={<CalendarClock size={24} />} title="暂无面试安排" desc="新的面试邀约或日程会显示在这里。" /> : interviews.slice(0, 5).map((iv) => (
            <div key={iv.id} className="todo-mini" onClick={() => can('recruiting:read') && nav('/recruiting/pipeline?tab=interviews')}>
              <Avatar name={iv.candidate_name} color="#8b5cf6" size={32} />
              <div className="grow">
                <div className="todo-mini-title">{iv.candidate_name} <span className="muted" style={{ fontWeight: 400 }}>· {iv.title || `第 ${iv.round} 轮面试`}</span></div>
                <div className="todo-mini-sub">{fmtDateTime(iv.scheduled_at)} · {iv.location || '地点待定'}</div>
                <div className="text-xs muted mt-4">{iv.requisition_title}</div>
              </div>
              <Badge tone="purple">{iv.round ? `第 ${iv.round} 轮` : '面试'}</Badge>
            </div>
          ))}
        </Card>
      </div>

      <div className="dash-grid-2">
        <Card className="card-pad">
          <div className="row-between mb-12"><div className="panel-title" style={{ marginBottom: 0 }}><Clock size={15} color="#d97706" /> 试用期提醒</div><span className="text-xs muted">临近转正节点</span></div>
          {probation.length === 0 ? <EmptyState icon={<Clock size={24} />} title="暂无试用期提醒" /> : probation.map((p) => (
            <div key={p.id} className="row" style={{ padding: '8px 0', borderBottom: '1px dashed var(--line-2)' }}>
              <Avatar name={p.name} color={p.avatar_color || '#f59e0b'} size={32} />
              <div className="grow">
                <div className="text-sm strong">{p.name} <span className="muted" style={{ fontWeight: 400 }}>· {p.org_name}</span></div>
                <div className="text-xs muted mt-4">入职 {fmtDate(p.hire_date)} · 预计转正 {fmtDate(p.due_date)}</div>
              </div>
              <Badge tone={(p.days_left ?? 99) <= 14 ? 'red' : (p.days_left ?? 99) <= 30 ? 'amber' : 'gray'}>{p.days_left <= 0 ? '已到期' : `还有 ${p.days_left} 天`}</Badge>
            </div>
          ))}
        </Card>
        <Card className="card-pad">
          <div className="row-between mb-12"><div className="panel-title" style={{ marginBottom: 0 }}><UserPlus size={15} color="#059669" /> 最近入职</div><span className="text-xs muted">新伙伴</span></div>
          {recent.length === 0 ? <EmptyState icon={<UserPlus size={24} />} title="暂无新入职同事" /> : recent.map((r) => (
            <div key={r.id} className="row" style={{ padding: '8px 0', borderBottom: '1px dashed var(--line-2)' }}>
              <Avatar name={r.name} color={r.avatar_color || '#10b981'} size={32} />
              <div className="grow">
                <div className="text-sm strong">{r.name} <span className="muted" style={{ fontWeight: 400 }}>· {r.position_name}</span></div>
                <div className="text-xs muted mt-4">{r.org_name} · 入职 {fmtDate(r.hire_date)}</div>
              </div>
              <Badge tone={r.status === 'probation' ? 'amber' : 'green'}>{r.status === 'probation' ? '试用期' : '正式'}</Badge>
            </div>
          ))}
        </Card>
      </div>

      <div className="dash-grid">
        <Card className="card-pad">
          <div className="row-between mb-12"><div className="panel-title" style={{ marginBottom: 0 }}><TrendingUp size={15} color="#6366f1" /> 入职趋势</div><span className="text-xs muted">近 {trend.length} 个月</span></div>
          {trend.length === 0 ? <EmptyState title="暂无趋势数据" /> : (
            <div className="bars">
              {trend.map((t) => (
                <div className="bar-col" key={t.month}>
                  <span className="bar-val">{t.count}</span>
                  <div className="bar-fill" style={{ height: `${Math.max(4, ((t.count || 0) / maxTrend) * 100)}%` }} />
                  <span className="bar-label">{t.label}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
        <Card className="card-pad">
          <div className="row-between mb-12"><div className="panel-title" style={{ marginBottom: 0 }}><Activity size={15} color="#059669" /> 最近动态</div></div>
          {activity.length === 0 ? <EmptyState icon={<Activity size={24} />} title="暂无动态" /> : (
            <div className="timeline">
              {activity.slice(0, 7).map((a) => (
                <div className="tl-item" key={a.id}>
                  <div className="tl-title">{a.summary}</div>
                  <div className="tl-meta">{a.actor_name} · {timeAgo(a.created_at)}</div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
