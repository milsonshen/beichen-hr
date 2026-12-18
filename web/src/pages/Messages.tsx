import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Inbox, Mail, MessageSquare, MessagesSquare, RotateCcw, Search, Send, Smartphone } from 'lucide-react';
import { api, fmtDateTime } from '../api';
import { useAuth } from '../auth';
import {
  Badge, Button, Card, EmptyState, ErrorState, Field, Input, Modal, PageHeader, Pagination,
  Select, Spinner, Textarea, useToast, type Tone,
} from '../ui';

const PAGE_SIZE = 15;

type ChannelKey = 'internal' | 'email' | 'sms' | 'wecom';
type StatusKey = 'queued' | 'sent' | 'failed' | 'read';
type TargetTypeKey = 'candidate' | 'employee' | 'user';

const CHANNELS: Array<{ value: ChannelKey; label: string; icon: any; tone: Tone; fg: string; bg: string }> = [
  { value: 'internal', label: '站内消息', icon: MessageSquare, tone: 'blue', fg: '#2563eb', bg: '#eff6ff' },
  { value: 'email', label: '邮件', icon: Mail, tone: 'indigo', fg: '#4f46e5', bg: '#eef2ff' },
  { value: 'sms', label: '短信', icon: Smartphone, tone: 'teal', fg: '#0d9488', bg: '#f0fdfa' },
  { value: 'wecom', label: '企微', icon: MessagesSquare, tone: 'green', fg: '#059669', bg: '#ecfdf5' },
];
const CHANNEL_LABEL: Record<string, string> = { internal: '站内消息', email: '邮件', sms: '短信', wecom: '企微' };
const CHANNEL_TONE: Record<string, Tone> = { internal: 'blue', email: 'indigo', sms: 'teal', wecom: 'green' };

const STATUSES: Array<{ value: StatusKey; label: string; tone: Tone }> = [
  { value: 'queued', label: '待发送', tone: 'gray' },
  { value: 'sent', label: '已发送', tone: 'green' },
  { value: 'failed', label: '失败', tone: 'red' },
  { value: 'read', label: '已读', tone: 'blue' },
];
const STATUS_LABEL: Record<string, string> = { queued: '待发送', sent: '已发送', failed: '失败', read: '已读' };
const STATUS_TONE: Record<string, Tone> = { queued: 'gray', sent: 'green', failed: 'red', read: 'blue' };

const CATEGORIES = [
  { value: 'interview', label: '面试邀约' },
  { value: 'offer', label: 'Offer 通知' },
  { value: 'onboarding', label: '入职跟进' },
  { value: 'requisition', label: '需求同步' },
  { value: 'other', label: '其他' },
];
const CATEGORY_LABEL: Record<string, string> = {
  interview: '面试邀约', offer: 'Offer 通知', onboarding: '入职跟进', requisition: '需求同步', other: '其他',
};
const TARGET_LABEL: Record<string, string> = { candidate: '候选人', employee: '员工', user: '系统用户' };
const TARGET_TYPES: Array<{ value: TargetTypeKey; label: string }> = [
  { value: 'candidate', label: '候选人' },
  { value: 'employee', label: '员工' },
  { value: 'user', label: '系统用户' },
];

interface TargetOption { id: string; name: string; sub: string }
interface DeliveryRow {
  id: string; channel: string; category: string; target_type: string; target_id: string | null;
  target_name: string | null; subject: string | null; body: string | null; status: string;
  provider: string | null; error: string | null; source: string | null;
  sent_at: string | null; read_at: string | null; created_at: string;
}

function truncate(v: string | null | undefined, n = 42): string {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

export default function Messages() {
  const { can } = useAuth();
  const toast = useToast();
  const canRead = can('message:read');
  const canWrite = can('message:write');

  const [items, setItems] = useState<DeliveryRow[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<Record<string, number>>({ queued: 0, sent: 0, failed: 0, read: 0 });
  const [channels, setChannels] = useState<Record<string, number>>({ internal: 0, email: 0, sms: 0, wecom: 0 });
  const [stats, setStats] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [page, setPage] = useState(1);
  const [channel, setChannel] = useState('');
  const [status, setStatus] = useState('');
  const [category, setCategory] = useState('');
  const [qInput, setQInput] = useState('');
  const [q, setQ] = useState('');

  // 群发弹窗
  const [composeOpen, setComposeOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [form, setForm] = useState({ channel: 'internal', category: 'interview', subject: '', body: '' });
  const [targetType, setTargetType] = useState<TargetTypeKey>('candidate');
  const [options, setOptions] = useState<TargetOption[]>([]);
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [optionsError, setOptionsError] = useState('');
  const [optionQ, setOptionQ] = useState('');
  const [selected, setSelected] = useState<string[]>([]);

  useEffect(() => {
    const t = setTimeout(() => {
      setQ(qInput);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [qInput]);

  const load = useCallback(async () => {
    if (!canRead) { setLoading(false); return; }
    setLoading(true);
    setError('');
    try {
      const r = await api<any>('/api/messages', { query: { page, pageSize: PAGE_SIZE, channel, status, category, q } });
      setItems(r.items || []);
      setTotal(Number(r.total || 0));
      setCounts(r.counts || { queued: 0, sent: 0, failed: 0, read: 0 });
      setChannels(r.channels || { internal: 0, email: 0, sms: 0, wecom: 0 });
    } catch (e: any) {
      setError(e?.message || '加载投递记录失败');
    } finally {
      setLoading(false);
    }
  }, [canRead, page, channel, status, category, q]);

  const loadStats = useCallback(async () => {
    if (!canRead) return;
    try {
      const r = await api<any>('/api/messages/stats');
      setStats(r);
    } catch {
      /* 统计卡片失败不阻断列表 */
    }
  }, [canRead]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadStats(); }, [loadStats]);

  const loadOptions = useCallback(async (type: TargetTypeKey) => {
    setOptionsLoading(true);
    setOptionsError('');
    try {
      if (type === 'candidate') {
        const r = await api<any>('/api/candidates', { query: { page: 1, pageSize: 100 } });
        setOptions((r.items || []).map((c: any) => ({
          id: c.id,
          name: c.name,
          sub: [c.current_company, c.current_title].filter(Boolean).join(' · ') || c.phone || '候选人',
        })));
      } else if (type === 'employee') {
        const r = await api<any>('/api/employees', { query: { page: 1, pageSize: 100 } });
        setOptions((r.items || []).map((e: any) => ({
          id: e.id,
          name: e.name,
          sub: [e.employee_no, e.email].filter(Boolean).join(' · ') || '员工',
        })));
      } else {
        const r = await api<any>('/api/users', { query: { page: 1, pageSize: 100 } });
        setOptions((r.items || []).map((u: any) => ({
          id: u.id,
          name: u.name,
          sub: [u.title, u.email].filter(Boolean).join(' · ') || '系统用户',
        })));
      }
    } catch (e: any) {
      setOptions([]);
      setOptionsError(e?.message || '目标列表加载失败');
    } finally {
      setOptionsLoading(false);
    }
  }, []);

  const filteredOptions = useMemo(() => {
    const kw = optionQ.trim().toLowerCase();
    if (!kw) return options;
    return options.filter((o) => `${o.name} ${o.sub}`.toLowerCase().includes(kw));
  }, [options, optionQ]);

  const totalCount = useMemo(
    () => CHANNELS.reduce((sum, c) => sum + (channels[c.value] || 0), 0),
    [channels],
  );
  const daily: Array<{ date: string; count: number }> = stats?.daily || [];
  const dailyMax = useMemo(() => Math.max(1, ...daily.map((d) => d.count)), [daily]);
  const dailySum = useMemo(() => daily.reduce((s, d) => s + d.count, 0), [daily]);

  const categoryOptions = useMemo(() => {
    const known = CATEGORIES.map((c) => c.value);
    const extra = Object.keys(stats?.categories || {}).filter((c) => !known.includes(c));
    return [...CATEGORIES, ...extra.map((c) => ({ value: c, label: CATEGORY_LABEL[c] || c }))];
  }, [stats]);

  function resetFilters() {
    setChannel('');
    setStatus('');
    setCategory('');
    setQInput('');
    setQ('');
    setPage(1);
  }

  async function markRead(id: string) {
    try {
      await api(`/api/messages/${id}/read`, { method: 'POST' });
      toast.success('已标记为已读');
      await load();
      await loadStats();
    } catch (e: any) {
      toast.error(e?.message || '操作失败');
    }
  }

  function openCompose() {
    setForm({ channel: 'internal', category: 'interview', subject: '', body: '' });
    setTargetType('candidate');
    setSelected([]);
    setOptionQ('');
    setComposeOpen(true);
    loadOptions('candidate');
  }

  function changeTargetType(type: TargetTypeKey) {
    setTargetType(type);
    setSelected([]);
    setOptionQ('');
    loadOptions(type);
  }

  function toggleTarget(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function sendMessage() {
    if (!form.subject.trim()) { toast.error('请填写消息主题'); return; }
    if (!form.body.trim()) { toast.error('请填写消息正文'); return; }
    if (!selected.length) { toast.error('请至少选择一位收件人'); return; }
    setSending(true);
    try {
      const r = await api<any>('/api/messages', {
        method: 'POST',
        body: {
          channel: form.channel,
          category: form.category,
          subject: form.subject.trim(),
          body: form.body.trim(),
          target_type: targetType,
          target_ids: selected,
        },
      });
      const okCount = Number(r.sent ?? 0);
      const failCount = Array.isArray(r.failed) ? r.failed.length : Number(r.failed_count ?? 0);
      toast.success(`成功 ${okCount} 条，失败 ${failCount} 条`);
      setComposeOpen(false);
      await load();
      await loadStats();
    } catch (e: any) {
      toast.error(e?.message || '发送失败');
    } finally {
      setSending(false);
    }
  }

  if (!canRead) {
    return (
      <div>
        <PageHeader title="消息中心" desc="统一查看站内、邮件、短信与企微的触达记录" />
        <Card>
          <EmptyState title="没有访问权限" desc="当前账号缺少 message:read 权限，请联系管理员开通。" icon={<Inbox size={26} />} />
        </Card>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow="MESSAGE CENTER"
        title="消息中心"
        desc="统一查看站内、邮件、短信与企微的触达记录"
        actions={canWrite ? <Button variant="primary" icon={<Send size={15} />} onClick={openCompose}>群发消息</Button> : undefined}
      />

      {/* 渠道统计 */}
      <div className="stat-grid">
        {CHANNELS.map((c) => {
          const value = channels[c.value] || 0;
          const pct = totalCount ? Math.round((value / totalCount) * 100) : 0;
          return (
            <Card key={c.value} className="stat-card">
              <div className="stat-top">
                <span className="stat-label">{c.label}</span>
                <span className="stat-icon" style={{ background: c.bg, color: c.fg }}><c.icon size={17} /></span>
              </div>
              <div className="stat-value">{value}</div>
              <div className="stat-sub">占全部投递 {pct}%</div>
            </Card>
          );
        })}
      </div>

      {/* 状态统计 */}
      <div className="stat-grid">
        {STATUSES.map((s) => {
          const value = counts[s.value] || 0;
          const pct = totalCount ? Math.round((value / totalCount) * 100) : 0;
          return (
            <Card key={s.value} className="stat-card">
              <div className="stat-top">
                <span className="stat-label">{s.label}</span>
                <Badge tone={s.tone} dot>{pct}%</Badge>
              </div>
              <div className="stat-value">{value}</div>
              <div className="stat-sub">共 {total} 条投递记录</div>
            </Card>
          );
        })}
      </div>

      {daily.length > 0 && (
        <Card style={{ padding: '16px 18px', marginBottom: 18 }}>
          <div className="row-between mb-12">
            <span className="strong">近 7 天投递量</span>
            <span className="text-xs muted">共 {dailySum} 条</span>
          </div>
          <div className="row" style={{ alignItems: 'flex-end', gap: 10, height: 92 }}>
            {daily.map((d) => (
              <div key={d.date} className="grow" style={{ textAlign: 'center' }}>
                <div className="text-xs muted" style={{ marginBottom: 4 }}>{d.count}</div>
                <div
                  style={{
                    height: Math.max(4, Math.round((d.count / dailyMax) * 64)),
                    borderRadius: '6px 6px 2px 2px',
                    background: 'var(--primary-50)',
                    border: '1px solid var(--indigo-100)',
                  }}
                />
                <div className="text-xs faint" style={{ marginTop: 6 }}>{d.date.slice(5)}</div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* 筛选 */}
      <div className="filters">
        <div className="search-box">
          <Search size={15} />
          <Input placeholder="搜索主题、内容或收件人" value={qInput} onChange={(e) => setQInput(e.target.value)} />
        </div>
        <Select value={channel} onChange={(e) => { setChannel(e.target.value); setPage(1); }}>
          <option value="">全部渠道</option>
          {CHANNELS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </Select>
        <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">全部状态</option>
          {STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </Select>
        <Select value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }}>
          <option value="">全部分类</option>
          {categoryOptions.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </Select>
        <Button variant="ghost" icon={<RotateCcw size={14} />} onClick={resetFilters}>重置</Button>
        <div className="grow" />
        <span className="text-sm muted">共 <b>{total}</b> 条投递记录</span>
      </div>

      <Card>
        {loading ? (
          <Spinner label="正在加载投递记录…" />
        ) : error ? (
          <ErrorState message={error} onRetry={load} />
        ) : items.length === 0 ? (
          <EmptyState
            title="暂无投递记录"
            desc="调整筛选条件，或使用「群发消息」发起一次触达。"
            icon={<Inbox size={26} />}
            action={canWrite ? <Button variant="primary" icon={<Send size={15} />} onClick={openCompose}>群发消息</Button> : undefined}
          />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>时间</th>
                    <th>渠道</th>
                    <th>分类</th>
                    <th>目标</th>
                    <th>主题</th>
                    <th>内容摘要</th>
                    <th>状态</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((m) => (
                    <tr key={m.id}>
                      <td className="text-xs muted" style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(m.created_at)}</td>
                      <td><Badge tone={CHANNEL_TONE[m.channel] || 'gray'}>{CHANNEL_LABEL[m.channel] || m.channel}</Badge></td>
                      <td className="text-sm">{CATEGORY_LABEL[m.category] || m.category || '—'}</td>
                      <td>
                        <div className="cell-main">{m.target_name || '—'}</div>
                        <div className="cell-sub">{TARGET_LABEL[m.target_type] || m.target_type || '—'}</div>
                      </td>
                      <td className="cell-main">{m.subject || '—'}</td>
                      <td className="cell-sub" style={{ maxWidth: 260 }} title={m.body || ''}>{truncate(m.body) || '—'}</td>
                      <td>
                        <Badge tone={STATUS_TONE[m.status] || 'gray'}>{STATUS_LABEL[m.status] || m.status}</Badge>
                        {m.error && <div className="cell-sub" style={{ color: 'var(--red)' }}>{truncate(m.error, 24)}</div>}
                      </td>
                      <td>
                        {m.status === 'read' ? (
                          <span className="text-xs muted">已读</span>
                        ) : (
                          <Button variant="ghost" size="sm" icon={<Check size={13} />} onClick={() => markRead(m.id)}>标记已读</Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ padding: '0 16px 12px' }}>
              <Pagination page={page} pageSize={PAGE_SIZE} total={total} onChange={setPage} />
            </div>
          </>
        )}
      </Card>

      {/* 群发消息 */}
      <Modal
        open={composeOpen}
        onClose={() => setComposeOpen(false)}
        title="群发消息"
        subtitle="选择触达渠道与收件人，一次触达多位目标"
        width={620}
        footer={
          <>
            <Button onClick={() => setComposeOpen(false)}>取消</Button>
            <Button variant="primary" loading={sending} icon={<Send size={15} />} onClick={sendMessage}>发送</Button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
          <div className="row wrap gap-8">
            <div className="grow">
              <Field label="触达渠道" required>
                <Select value={form.channel} onChange={(e) => setForm((f) => ({ ...f, channel: e.target.value }))}>
                  {CHANNELS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </Select>
              </Field>
            </div>
            <div className="grow">
              <Field label="消息分类" required>
                <Select value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}>
                  {categoryOptions.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </Select>
              </Field>
            </div>
          </div>
          <Field label="主题" required hint="将作为站内通知的标题">
            <Input value={form.subject} onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))} placeholder="例如：面试邀约 — 后端工程师" maxLength={120} />
          </Field>
          <Field label="正文" required>
            <Textarea rows={5} value={form.body} onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))} placeholder="填写要触达的内容" maxLength={2000} />
          </Field>
          <Field label="目标类型" required>
            <Select value={targetType} onChange={(e) => changeTargetType(e.target.value as TargetTypeKey)}>
              {TARGET_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </Select>
          </Field>

          <div>
            <div className="row-between" style={{ marginBottom: 6 }}>
              <span className="field-label">收件人<em style={{ color: 'var(--red)', fontStyle: 'normal', marginLeft: 2 }}>*</em></span>
              <span className="field-hint">已选 {selected.length} 人</span>
            </div>
            {optionsLoading ? (
              <Spinner label="正在加载可选目标…" />
            ) : optionsError ? (
              <div className="field-error">{optionsError}</div>
            ) : (
              <>
                <div className="search-box" style={{ marginBottom: 8 }}>
                  <Search size={15} />
                  <Input placeholder="搜索姓名或说明" value={optionQ} onChange={(e) => setOptionQ(e.target.value)} />
                </div>
                <div style={{ maxHeight: 210, overflowY: 'auto', border: '1px solid var(--line)', borderRadius: 10, padding: '4px 8px' }}>
                  {filteredOptions.length === 0 ? (
                    <div className="text-sm muted" style={{ padding: '14px 4px' }}>没有匹配的目标</div>
                  ) : (
                    filteredOptions.map((o) => (
                      <label key={o.id} className="row gap-8" style={{ padding: '7px 4px', cursor: 'pointer' }}>
                        <input type="checkbox" checked={selected.includes(o.id)} onChange={() => toggleTarget(o.id)} />
                        <span className="cell-main grow">{o.name}</span>
                        <span className="cell-sub">{o.sub}</span>
                      </label>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}
