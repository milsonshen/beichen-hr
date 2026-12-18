import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Lock, Mail, Loader2, Users, Sparkles, Workflow, ShieldCheck, ArrowRight } from 'lucide-react';
import { useAuth } from '../auth';
import { Avatar } from '../ui';
import { DEMO_ACCOUNTS } from '../constants';

export default function Login() {
  const { login } = useAuth();
  const nav = useNavigate();
  const [email, setEmail] = useState('admin@beichen.demo');
  const [password, setPassword] = useState('demo1234');
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!email.trim() || !password) { setError('请输入邮箱和密码'); return; }
    setLoading(true); setError('');
    try {
      await login(email.trim(), password);
      nav('/dashboard', { replace: true });
    } catch (err: any) {
      setError(err?.message || '登录失败');
    } finally { setLoading(false); }
  }

  return (
    <div className="login-page">
      <div className="login-left">
        <div className="login-brand">
          <span className="brand-mark">北</span>
          <span>北辰 HR</span>
        </div>
        <div className="login-hero">
          <h1>让每一位人才<br /><span>都被认真对待</span></h1>
          <p>从招聘需求、候选人跟进、面试评估、Offer 审批到入职办理，一条流畅的人才旅程，一套清晰的组织数据。</p>
          <div className="login-feats">
            <div className="login-feat"><Workflow size={16} /> 可视化审批流</div>
            <div className="login-feat"><Users size={16} /> 全流程招聘管理</div>
            <div className="login-feat"><Sparkles size={16} /> AI 辅助招聘</div>
            <div className="login-feat"><ShieldCheck size={16} /> 权限与审计留痕</div>
          </div>
        </div>
        <div className="login-foot">© 2026 北辰科技 · 一体化人力资源系统</div>
      </div>
      <div className="login-right">
        <div className="login-card">
          <h2>欢迎回来</h2>
          <p className="lead">登录你的工作空间，开始今天的工作。</p>
          <form onSubmit={submit} className="col" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <label className="field">
              <span className="field-label">工作邮箱</span>
              <div className="input-icon"><Mail size={16} /><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" autoComplete="username" /></div>
            </label>
            <label className="field">
              <span className="field-label">密码</span>
              <div className="input-icon pw-wrap"><Lock size={16} /><input className="input" type={showPw ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="请输入密码" autoComplete="current-password" />
                <button type="button" className="icon-btn pw-eye" onClick={() => setShowPw((v) => !v)} title={showPw ? '隐藏密码' : '显示密码'}>{showPw ? <EyeOff size={16} /> : <Eye size={16} />}</button>
              </div>
            </label>
            {error && <div className="note-box red text-sm">{error}</div>}
            <button type="submit" className="btn btn-primary btn-lg" style={{ width: '100%', marginTop: 4 }} disabled={loading}>
              {loading ? <Loader2 size={17} className="spin" /> : null}{loading ? '登录中…' : '登 录'}{!loading && <ArrowRight size={16} />}
            </button>
          </form>
          <div className="demo-accounts">
            <div className="demo-title"><Users size={13} /> 演示账号 · 点击快速填充（密码均为 demo1234）</div>
            <div className="demo-grid">
              {DEMO_ACCOUNTS.map((a, i) => (
                <button key={a.email} type="button" className="demo-acc" onClick={() => { setEmail(a.email); setPassword('demo1234'); setError(''); }}>
                  <Avatar name={a.name} color={['#4f46e5', '#ec4899', '#0d9488', '#d97706', '#2563eb'][i]} size={30} />
                  <div><div className="demo-acc-name">{a.name}</div><div className="demo-acc-role">{a.role}</div></div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
