const TOKEN_KEY = 'beichen_hr_token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}
export function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  status: number;
  code: string;
  details?: any;
  constructor(message: string, status: number, code = 'ERROR', details?: any) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type Query = Record<string, string | number | boolean | undefined | null>;

export async function api<T = any>(
  path: string,
  opts: { method?: string; body?: any; query?: Query; signal?: AbortSignal } = {},
): Promise<T> {
  const { method = 'GET', body, query, signal } = opts;
  let url = path;
  if (query) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    }
    const s = qs.toString();
    if (s) url += (url.includes('?') ? '&' : '?') + s;
  }
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (e: any) {
    if (e?.name === 'AbortError') throw e;
    throw new ApiError('无法连接服务器，请确认后端服务已启动', 0, 'NETWORK');
  }
  const ct = res.headers.get('content-type') || '';
  const isJson = ct.includes('application/json');
  const data: any = isJson ? await res.json().catch(() => null) : await res.text().catch(() => '');
  if (!res.ok) {
    const err = data && typeof data === 'object' ? data.error || data : null;
    const message = err?.message || (typeof data === 'string' && data ? data : '') || `请求失败（${res.status}）`;
    if (res.status === 401 && !path.includes('/api/auth/login')) {
      window.dispatchEvent(new CustomEvent('beichen:unauthorized'));
    }
    throw new ApiError(message, res.status, err?.code || 'ERROR', err?.details);
  }
  return data as T;
}

export async function downloadFile(path: string, filename: string) {
  const token = getToken();
  const res = await fetch(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) {
    let msg = '导出失败';
    try {
      const j = await res.json();
      msg = j?.error?.message || msg;
    } catch {}
    throw new ApiError(msg, res.status);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/* ---------------- 格式化工具 ---------------- */
export function fmtDate(v?: string | null): string {
  if (!v) return '—';
  const d = new Date(v);
  if (isNaN(d.getTime())) return String(v).slice(0, 10);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
export function fmtDateTime(v?: string | null): string {
  if (!v) return '—';
  const d = new Date(v);
  if (isNaN(d.getTime())) return String(v);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${fmtDate(v)} ${hh}:${mm}`;
}
export function timeAgo(v?: string | null): string {
  if (!v) return '—';
  const t = new Date(v).getTime();
  if (isNaN(t)) return '';
  const diff = Date.now() - t;
  const abs = Math.abs(diff);
  const suffix = diff >= 0 ? '前' : '后';
  if (abs < 60_000) return diff >= 0 ? '刚刚' : '即将';
  if (abs < 3_600_000) return `${Math.floor(abs / 60_000)} 分钟${suffix}`;
  if (abs < 86_400_000) return `${Math.floor(abs / 3_600_000)} 小时${suffix}`;
  if (abs < 30 * 86_400_000) return `${Math.floor(abs / 86_400_000)} 天${suffix}`;
  return fmtDate(v);
}
export function fmtMoney(n?: number | null, withUnit = true): string {
  if (n === null || n === undefined || isNaN(Number(n))) return '—';
  const v = Number(n);
  let s: string;
  if (v >= 1_000_000) s = `${(v / 1_000_000).toFixed(v % 1_000_000 === 0 ? 0 : 1)}M`;
  else if (v >= 10_000) s = `${(v / 10_000).toFixed(v % 10_000 === 0 ? 0 : 1)}万`;
  else s = v.toLocaleString('zh-CN');
  return withUnit ? `¥${s}` : s;
}
export function fmtSalaryRange(min?: number | null, max?: number | null, currency = 'CNY'): string {
  if (!min && !max) return '面议';
  const unit = currency === 'CNY' ? 'K' : currency;
  const a = min ? Math.round(min / 1000) : null;
  const b = max ? Math.round(max / 1000) : null;
  if (a && b) return `${a}-${b}${unit}/月`;
  if (a) return `${a}${unit}起/月`;
  return `最高${b}${unit}/月`;
}
export function toDateInput(v?: string | null): string {
  if (!v) return '';
  return String(v).slice(0, 10);
}
export function toDateTimeLocal(v?: string | null): string {
  if (!v) return '';
  const d = new Date(v);
  if (isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function avatarText(name?: string | null): string {
  if (!name) return '?';
  const s = name.trim();
  if (/^[A-Za-z]/.test(s)) {
    const parts = s.split(/\s+/);
    return (parts[0][0] + (parts[1]?.[0] || '')).toUpperCase();
  }
  return s.length <= 2 ? s : s.slice(-2);
}
export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}
export function fmtPercent(n?: number | null): string {
  if (n === null || n === undefined) return '—';
  return `${Number(n).toFixed(0)}%`;
}
export function fmtFileSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
