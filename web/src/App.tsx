import { useCallback, useEffect, useRef, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, Building2, Users, ClipboardList, UserSearch, SquareKanban, FileSignature, Rocket,
  BadgeCheck, Settings, Sparkles, Bell, Search, ChevronDown, LogOut, KeyRound, X, Check, Menu, Briefcase,
  CalendarCheck, Wallet, Target, GraduationCap, UserCircle, MessageSquare, Tags,
} from 'lucide-react';
import { AuthProvider, useAuth } from './auth';
import { ToastProvider, Avatar, Button, Field, Input, Modal, useToast, IconButton, Spinner } from './ui';
import { api, fmtDateTime, timeAgo } from './api';
import AiAssistant from './components/AiAssistant';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Org from './pages/Org';
import Employees from './pages/Employees';
import Requisitions from './pages/Requisitions';
import Candidates from './pages/Candidates';
import Pipeline from './pages/Pipeline';
import Offers from './pages/Offers';
import Onboarding from './pages/Onboarding';
import Approvals from './pages/Approvals';
import SettingsPage from './pages/Settings';
import Attendance from './pages/Attendance';
import Payroll from './pages/Payroll';
import Performance from './pages/Performance';
import Training from './pages/Training';
import MyWork from './pages/MyWork';
import Messages from './pages/Messages';
import CandidateTags from './pages/CandidateTags';

const CRUMBS: Array<[RegExp, string]> = [
  [/^\/dashboard/, '工作台'],
  [/^\/org/, '组织架构'],
  [/^\/employees/, '员工档案'],
  [/^\/recruiting\/requisitions/, '招聘需求'],
  [/^\/recruiting\/candidates/, '候选人库'],
  [/^\/recruiting\/pipeline/, '招聘看板'],
  [/^\/recruiting\/offers/, 'Offer 管理'],
  [/^\/recruiting\/tags/, '标签与批量'],
  [/^\/onboarding/, '入职管理'],
  [/^\/approvals/, '审批中心'],
  [/^\/my(\/|$)/, '我的工作台'],
  [/^\/attendance/, '考勤中心'],
  [/^\/payroll/, '薪酬管理'],
  [/^\/performance/, '绩效管理'],
  [/^\/training/, '培训中心'],
  [/^\/messages/, '消息中心'],
  [/^\/settings/, '系统设置'],
];

function Shell() {
  const { user, logout, unread, refreshUnread, setUnread, can, isAdmin } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const loc = useLocation();
  const [aiOpen, setAiOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifs, setNotifs] = useState<any[]>([]);
  const [notifLoading, setNotifLoading] = useState(false);
  const [userMenu, setUserMenu] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [todoCount, setTodoCount] = useState(0);
  const [msgPending, setMsgPending] = useState(0);
  const [search, setSearch] = useState('');
  const [mobileNav, setMobileNav] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);
  const userRef = useRef<HTMLDivElement>(null);

  const canAi = can('ai:use');
  const canSettings = isAdmin || can('user:read') || can('role:read') || can('audit:read') || can('workflow:write') || can('custom_field:write');

  const loadTodo = useCallback(() => {
    if (!can('workflow:read')) return;
    api('/api/approvals/todo').then((r) => setTodoCount(r.total || 0)).catch(() => {});
  }, [can]);

  // 未阅消息数（待发送 + 已发送未读），并入顶栏铃铛展示
  const loadMsgPending = useCallback(() => {
    if (!can('message:read')) { setMsgPending(0); return; }
    api('/api/messages', { query: { page: 1, pageSize: 1 } })
      .then((r) => {
        const c = r.counts || {};
        setMsgPending(Number(c.queued || 0) + Number(c.sent || 0));
      })
      .catch(() => {});
  }, [can]);

  useEffect(() => { loadTodo(); }, [loc.pathname, loadTodo]);
  useEffect(() => { loadMsgPending(); }, [loc.pathname, loadMsgPending]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false);
      if (userRef.current && !userRef.current.contains(e.target as Node)) setUserMenu(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  useEffect(() => { setMobileNav(false); }, [loc.pathname]);

  async function openNotifs() {
    const next = !notifOpen;
    setNotifOpen(next);
    if (next) {
      setNotifLoading(true);
      try {
        const r = await api('/api/notifications');
        setNotifs(r.items || []);
        setUnread(r.unread || 0);
      } catch (e: any) { toast.error(e?.message || '加载通知失败'); } finally { setNotifLoading(false); }
    }
  }
  async function readAll() {
    try {
      await api('/api/notifications/read-all', { method: 'POST' });
      setNotifs((prev) => prev.map((n) => ({ ...n, read_at: n.read_at || new Date().toISOString() })));
      setUnread(0);
      toast.success('已全部标为已读');
    } catch (e: any) { toast.error(e?.message || '操作失败'); }
  }
  async function clickNotif(n: any) {
    if (!n.read_at) {
      try {
        await api(`/api/notifications/${n.id}/read`, { method: 'POST' });
        setNotifs((prev) => prev.map((x) => (x.id === n.id ? { ...x, read_at: new Date().toISOString() } : x)));
        refreshUnread();
      } catch {}
    }
    setNotifOpen(false);
    if (n.link) nav(n.link);
  }
  function submitSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = search.trim();
    if (!q) return;
    if (can('recruiting:read')) nav(`/recruiting/candidates?q=${encodeURIComponent(q)}`);
    else if (can('employee:read')) nav(`/employees?q=${encodeURIComponent(q)}`);
    else toast.info('当前账号没有搜索业务数据的权限');
  }
  async function doLogout() { await logout(); nav('/login'); }

  const groups: Array<{ title: string; items: Array<{ to: string; label: string; icon: any; show: boolean; badge?: number }> }> = [
    { title: '概览', items: [
      { to: '/dashboard', label: '工作台', icon: LayoutDashboard, show: true },
      { to: '/my', label: '我的工作台', icon: UserCircle, show: true },
    ] },
    { title: '组织与人才', items: [
      { to: '/org', label: '组织架构', icon: Building2, show: can('org:read') },
      { to: '/employees', label: '员工档案', icon: Users, show: can('employee:read') },
    ] },
    { title: '员工服务', items: [
      { to: '/attendance', label: '考勤中心', icon: CalendarCheck, show: can('attendance:read') },
      { to: '/performance', label: '绩效管理', icon: Target, show: can('performance:read') },
      { to: '/training', label: '培训中心', icon: GraduationCap, show: can('training:read') },
      { to: '/payroll', label: '薪酬管理', icon: Wallet, show: can('payroll:view') },
    ] },
    { title: '招聘与入职', items: [
      { to: '/recruiting/requisitions', label: '招聘需求', icon: ClipboardList, show: can('recruiting:read') },
      { to: '/recruiting/candidates', label: '候选人库', icon: UserSearch, show: can('recruiting:read') },
      { to: '/recruiting/tags', label: '标签与批量', icon: Tags, show: can('recruiting:write') },
      { to: '/recruiting/pipeline', label: '招聘看板', icon: SquareKanban, show: can('recruiting:read') },
      { to: '/recruiting/offers', label: 'Offer 管理', icon: FileSignature, show: can('recruiting:read') || can('offer:write') },
      { to: '/onboarding', label: '入职管理', icon: Rocket, show: can('onboarding:read') },
    ] },
    { title: '流程与协同', items: [
      { to: '/approvals', label: '审批中心', icon: BadgeCheck, show: can('workflow:read'), badge: todoCount },
      { to: '/messages', label: '消息中心', icon: MessageSquare, show: can('message:read') },
    ] },
    { title: '系统', items: [
      { to: '/settings', label: '系统设置', icon: Settings, show: canSettings },
    ] },
  ];

  const crumb = CRUMBS.find(([re]) => re.test(loc.pathname))?.[1] || '工作台';
  const roleName = user?.roles?.[0]?.name || '成员';

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <span className="brand-mark">北</span>
          <div className="brand-text"><div className="brand-name">北辰 HR</div><div className="brand-sub">BEICHEN PEOPLE OS</div></div>
        </div>
        <div className="side-scroll">
          {groups.map((g) => {
            const items = g.items.filter((i) => i.show);
            if (!items.length) return null;
            return (
              <div className="side-group" key={g.title}>
                <div className="side-group-title">{g.title}</div>
                {items.map((it) => (
                  <NavLink key={it.to} to={it.to} className={({ isActive }) => `side-link${isActive ? ' active' : ''}`} title={it.label}>
                    <it.icon size={17} />
                    <span>{it.label}</span>
                    {!!it.badge && <span className="side-badge">{it.badge > 99 ? '99+' : it.badge}</span>}
                  </NavLink>
                ))}
              </div>
            );
          })}
        </div>
        <div className="side-foot">
          <div className="side-user" onClick={() => setUserMenu((v) => !v)}>
            <Avatar name={user?.name} color="#6366f1" size={34} />
            <div className="side-user-info grow">
              <div className="side-user-name">{user?.name}</div>
              <div className="side-user-role">{roleName} · {user?.tenant_name || '北辰科技'}</div>
            </div>
          </div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="topbar-crumb">
            <span>{user?.tenant_name || '北辰科技'}</span><span>/</span><b>{crumb}</b>
          </div>
          <form className="topbar-search" onSubmit={submitSearch}>
            <Search size={15} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="搜索候选人、员工… 回车查找" />
          </form>
          <div className="topbar-right">
            {canAi && <button className="ai-btn" onClick={() => setAiOpen(true)}><Sparkles size={15} /> AI 助手</button>}
            <div style={{ position: 'relative' }} ref={notifRef}>
              <button className="top-icon" onClick={openNotifs} title={msgPending > 0 ? `通知（待阅消息 ${msgPending} 条）` : '通知'}>
                <Bell size={18} />
                {unread > 0 && <span className="dot" />}
                {msgPending > 0 && (
                  <span style={{ position: 'absolute', top: -3, right: -4, minWidth: 16, height: 16, padding: '0 4px', borderRadius: 8, background: 'var(--primary)', color: '#fff', fontSize: 10, fontWeight: 600, lineHeight: '16px', textAlign: 'center' }}>
                    {msgPending > 99 ? '99+' : msgPending}
                  </span>
                )}
              </button>
              {notifOpen && (
                <div className="notif-panel">
                  <div className="notif-head"><span>通知 {unread > 0 && <span className="badge badge-red" style={{ marginLeft: 4 }}>{unread} 条未读</span>} {msgPending > 0 && <span className="badge badge-indigo" style={{ marginLeft: 4 }}>待阅消息 {msgPending} 条</span>}</span><button className="btn btn-link btn-sm" onClick={readAll}><Check size={13} /> 全部已读</button></div>
                  {notifLoading ? <Spinner /> : notifs.length === 0 ? <div className="empty" style={{ padding: '26px 10px' }}><p style={{ margin: 0 }}>暂无通知</p></div> : notifs.map((n) => (
                    <div key={n.id} className={`notif-item${n.read_at ? '' : ' unread'}`} onClick={() => clickNotif(n)}>
                      <span className={`notif-dot${n.read_at ? ' read' : ''}`} />
                      <div className="grow">
                        <div className="text-sm strong">{n.title}</div>
                        {n.body && <div className="text-xs muted mt-4" style={{ whiteSpace: 'pre-wrap' }}>{n.body}</div>}
                        <div className="text-xs faint mt-4">{timeAgo(n.created_at)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div style={{ position: 'relative' }} ref={userRef}>
              <div className="topbar-user" onClick={() => setUserMenu((v) => !v)}>
                <Avatar name={user?.name} color="#4f46e5" size={30} />
                <span className="text-sm semibold topbar-user-name">{user?.name}</span>
                <ChevronDown size={14} color="#94a3b8" />
              </div>
              {userMenu && (
                <div className="card" style={{ position: 'absolute', right: 0, top: 44, width: 230, padding: 6, zIndex: 70, boxShadow: 'var(--shadow-lg)' }}>
                  <div style={{ padding: '8px 10px 10px', borderBottom: '1px solid var(--line-2)', marginBottom: 4 }}>
                    <div className="strong">{user?.name}</div>
                    <div className="text-xs muted">{user?.email}</div>
                    <div className="row gap-4 mt-4 wrap">{user?.roles?.map((r) => <span key={r.code} className="tag" style={{ fontSize: 11 }}>{r.name}</span>)}</div>
                  </div>
                  <button className="btn btn-ghost btn-sm" style={{ width: '100%', justifyContent: 'flex-start' }} onClick={() => { setUserMenu(false); setPwOpen(true); }}><KeyRound size={15} /> 修改密码</button>
                  <button className="btn btn-ghost btn-sm" style={{ width: '100%', justifyContent: 'flex-start', color: 'var(--red)' }} onClick={doLogout}><LogOut size={15} /> 退出登录</button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="page-scroll">
          <Routes>
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/org" element={<Org />} />
            <Route path="/employees" element={<Employees />} />
            <Route path="/recruiting/requisitions" element={<Requisitions />} />
            <Route path="/recruiting/candidates" element={<Candidates />} />
            <Route path="/recruiting/pipeline" element={<Pipeline />} />
            <Route path="/recruiting/offers" element={<Offers />} />
            <Route path="/recruiting/tags" element={<CandidateTags />} />
            <Route path="/onboarding" element={<Onboarding />} />
            <Route path="/approvals" element={<Approvals />} />
            <Route path="/attendance" element={<Attendance />} />
            <Route path="/payroll" element={<Payroll />} />
            <Route path="/performance" element={<Performance />} />
            <Route path="/training" element={<Training />} />
            <Route path="/messages" element={<Messages />} />
            <Route path="/my" element={<MyWork />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </main>
      </div>

      {canAi && <AiAssistant open={aiOpen} onClose={() => setAiOpen(false)} />}
      {pwOpen && <ChangePasswordModal onClose={() => setPwOpen(false)} />}
    </div>
  );
}

function ChangePasswordModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [oldPassword, setOld] = useState('');
  const [newPassword, setNew] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  async function submit() {
    if (!oldPassword || !newPassword) { toast.error('请填写完整'); return; }
    if (newPassword.length < 8) { toast.error('新密码至少 8 位'); return; }
    if (newPassword !== confirm) { toast.error('两次输入的新密码不一致'); return; }
    setLoading(true);
    try {
      await api('/api/auth/change-password', { method: 'POST', body: { oldPassword, newPassword } });
      toast.success('密码修改成功');
      onClose();
    } catch (e: any) { toast.error(e?.message || '修改失败'); } finally { setLoading(false); }
  }
  return (
    <Modal open onClose={onClose} title="修改密码" subtitle="修改后其他设备上的登录将失效" width={430} footer={<><Button onClick={onClose}>取消</Button><Button variant="primary" loading={loading} onClick={submit}>确认修改</Button></>}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
        <Field label="当前密码" required><Input type="password" value={oldPassword} onChange={(e) => setOld(e.target.value)} autoComplete="current-password" /></Field>
        <Field label="新密码" required hint="至少 8 位，建议包含字母与数字"><Input type="password" value={newPassword} onChange={(e) => setNew(e.target.value)} autoComplete="new-password" /></Field>
        <Field label="确认新密码" required><Input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" /></Field>
      </div>
    </Modal>
  );
}

function AppRoutes() {
  const { user, loading } = useAuth();
  if (loading) return <div style={{ height: '100vh', display: 'grid', placeItems: 'center' }}><Spinner label="正在加载工作空间…" /></div>;
  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/dashboard" replace /> : <Login />} />
      <Route path="/*" element={user ? <Shell /> : <Navigate to="/login" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <AppRoutes />
      </ToastProvider>
    </AuthProvider>
  );
}
