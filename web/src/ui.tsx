import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { X, Loader2, Inbox, CheckCircle2, AlertCircle, Info, ChevronLeft, ChevronRight } from 'lucide-react';
import { avatarText, cn } from './api';

/* ---------------- Toast ---------------- */
type ToastKind = 'success' | 'error' | 'info';
interface ToastItem { id: number; kind: ToastKind; msg: string }
const ToastCtx = createContext<{ push: (kind: ToastKind, msg: string) => void }>({ push: () => {} });
export function useToast() {
  const { push } = useContext(ToastCtx);
  // 必须保持引用稳定：多个页面的 useCallback/useEffect 依赖 toast，若每次渲染都新建对象会触发无限重载。
  return useMemo(() => ({
    success: (msg: string) => push('success', msg),
    error: (msg: string) => push('error', msg),
    info: (msg: string) => push('info', msg),
  }), [push]);
}
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((kind: ToastKind, msg: string) => {
    const id = Date.now() + Math.random();
    setItems((prev) => [...prev.slice(-3), { id, kind, msg }]);
    setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), kind === 'error' ? 5200 : 3200);
  }, []);
  return (
    <ToastCtx.Provider value={{ push }}>
      {children}
      <div className="toast-stack">
        {items.map((t) => (
          <div key={t.id} className={cn('toast', `toast-${t.kind}`)}>
            {t.kind === 'success' ? <CheckCircle2 size={18} /> : t.kind === 'error' ? <AlertCircle size={18} /> : <Info size={18} />}
            <span>{t.msg}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/* ---------------- Button ---------------- */
interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'dark' | 'success' | 'link';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  icon?: ReactNode;
}
export function Button({ variant = 'secondary', size = 'md', loading, icon, children, className, disabled, ...rest }: BtnProps) {
  return (
    <button className={cn('btn', `btn-${variant}`, `btn-${size}`, className)} disabled={disabled || loading} {...rest}>
      {loading ? <Loader2 size={15} className="spin" /> : icon}
      {children}
    </button>
  );
}

export function IconButton({ children, className, title, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { title?: string }) {
  return (
    <button className={cn('icon-btn', className)} title={title} {...rest}>
      {children}
    </button>
  );
}

/* ---------------- Form fields ---------------- */
export function Field({ label, required, hint, error, children, className }: { label?: string; required?: boolean; hint?: string; error?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn('field', className)}>
      {label && (
        <span className="field-label">
          {label}
          {required && <em>*</em>}
        </span>
      )}
      {children}
      {hint && !error && <span className="field-hint">{hint}</span>}
      {error && <span className="field-error">{error}</span>}
    </label>
  );
}
export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn('input', className)} {...rest} />;
}
export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn('input textarea', className)} {...rest} />;
}
export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cn('input select', className)} {...rest}>
      {children}
    </select>
  );
}

/* ---------------- Avatar / Badge ---------------- */
export function Avatar({ name, color, size = 36, square }: { name?: string | null; color?: string | null; size?: number; square?: boolean }) {
  const bg = color || '#6366f1';
  return (
    <span
      className={cn('avatar', square && 'avatar-square')}
      style={{ width: size, height: size, background: `linear-gradient(140deg, ${bg}, ${bg}cc)`, fontSize: Math.max(10, Math.round(size * 0.36)) }}
    >
      {avatarText(name)}
    </span>
  );
}

export type Tone = 'gray' | 'blue' | 'green' | 'amber' | 'red' | 'purple' | 'indigo' | 'teal' | 'pink' | 'dark';
export function Badge({ tone = 'gray', children, dot, className }: { tone?: Tone; children: ReactNode; dot?: boolean; className?: string }) {
  return (
    <span className={cn('badge', `badge-${tone}`, className)}>
      {dot && <i className="badge-dot" />}
      {children}
    </span>
  );
}

/* ---------------- Modal / Drawer ---------------- */
export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  width = 560,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="overlay modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ width }} role="dialog" aria-modal="true">
        {(title || subtitle) && (
          <div className="modal-head">
            <div>
              <h3>{title}</h3>
              {subtitle && <p>{subtitle}</p>}
            </div>
            <IconButton onClick={onClose} title="关闭"><X size={18} /></IconButton>
          </div>
        )}
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  width = 720,
  headerExtra,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
  headerExtra?: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="overlay drawer-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="drawer" style={{ width: `min(${width}px, 96vw)` }} role="dialog" aria-modal="true">
        <div className="drawer-head">
          <div className="drawer-title-wrap">
            <div className="grow">
              <h3>{title}</h3>
              {subtitle && <div className="drawer-sub">{subtitle}</div>}
            </div>
            {headerExtra}
            <IconButton onClick={onClose} title="关闭"><X size={19} /></IconButton>
          </div>
        </div>
        <div className="drawer-body">{children}</div>
        {footer && <div className="drawer-foot">{footer}</div>}
      </div>
    </div>
  );
}

/* ---------------- Misc ---------------- */
export function Spinner({ label }: { label?: string }) {
  return (
    <div className="spinner-wrap">
      <Loader2 className="spin" size={22} />
      {label && <span>{label}</span>}
    </div>
  );
}

export function EmptyState({ title = '暂无数据', desc, action, icon }: { title?: string; desc?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon || <Inbox size={26} />}</div>
      <h4>{title}</h4>
      {desc && <p>{desc}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="empty">
      <div className="empty-icon empty-icon-error"><AlertCircle size={26} /></div>
      <h4>加载失败</h4>
      <p>{message}</p>
      {onRetry && <Button onClick={onRetry}>重试</Button>}
    </div>
  );
}

export function PageHeader({ title, desc, actions, eyebrow }: { title: string; desc?: string; actions?: ReactNode; eyebrow?: string }) {
  return (
    <div className="page-head">
      <div>
        {eyebrow && <div className="page-eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {desc && <p>{desc}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

export function Card({ children, className, onClick, style }: { children: ReactNode; className?: string; onClick?: () => void; style?: CSSProperties }) {
  return <div className={cn('card', className)} onClick={onClick} style={style}>{children}</div>;
}

export function Tabs({ tabs, value, onChange, className }: { tabs: Array<{ key: string; label: string; count?: number; icon?: ReactNode }>; value: string; onChange: (k: string) => void; className?: string }) {
  return (
    <div className={cn('tabs', className)}>
      {tabs.map((t) => (
        <button key={t.key} className={cn('tab', value === t.key && 'active')} onClick={() => onChange(t.key)}>
          {t.icon}
          {t.label}
          {t.count !== undefined && <span className="tab-count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Pagination({ page, pageSize, total, onChange }: { page: number; pageSize: number; total: number; onChange: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
  if (total <= pageSize) return <div className="pagination"><span className="muted">共 {total} 条</span></div>;
  const nums: number[] = [];
  const start = Math.max(1, Math.min(page - 2, pages - 4));
  const end = Math.min(pages, start + 4);
  for (let i = start; i <= end; i++) nums.push(i);
  return (
    <div className="pagination">
      <span className="muted">共 {total} 条 · 第 {page}/{pages} 页</span>
      <div className="pager">
        <IconButton disabled={page <= 1} onClick={() => onChange(page - 1)} title="上一页"><ChevronLeft size={16} /></IconButton>
        {nums.map((n) => (
          <button key={n} className={cn('pager-num', n === page && 'active')} onClick={() => onChange(n)}>{n}</button>
        ))}
        <IconButton disabled={page >= pages} onClick={() => onChange(page + 1)} title="下一页"><ChevronRight size={16} /></IconButton>
      </div>
    </div>
  );
}

export function Progress({ value, tone = 'indigo', height = 6 }: { value: number; tone?: 'indigo' | 'green' | 'amber' | 'red'; height?: number }) {
  return (
    <div className="progress" style={{ height }}>
      <div className={cn('progress-bar', `progress-${tone}`)} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

export function Desc({ items, cols = 2 }: { items: Array<{ label: string; value: ReactNode; full?: boolean }>; cols?: number }) {
  return (
    <div className="desc" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {items.map((it, i) => (
        <div key={i} className={cn('desc-item', it.full && 'desc-full')}>
          <span className="desc-label">{it.label}</span>
          <div className="desc-value">{it.value ?? '—'}</div>
        </div>
      ))}
    </div>
  );
}

export function Section({ title, extra, children, className }: { title?: ReactNode; extra?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('section', className)}>
      {(title || extra) && (
        <div className="section-head">
          <h3>{title}</h3>
          {extra}
        </div>
      )}
      {children}
    </section>
  );
}

export function Segmented({ options, value, onChange }: { options: Array<{ value: string; label: string }>; value: string; onChange: (v: string) => void }) {
  return (
    <div className="segmented">
      {options.map((o) => (
        <button key={o.value} className={cn(value === o.value && 'active')} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
