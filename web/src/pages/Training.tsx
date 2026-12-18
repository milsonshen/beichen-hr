import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Award, BookOpen, CalendarDays, CheckCircle2, Circle, Clock, GraduationCap, Layers, Lightbulb, MapPin,
  Pencil, PlayCircle, Plus, Rocket, Search, ShieldCheck, Target, Trash2, UserCheck, UserPlus, Users,
} from 'lucide-react';
import { api, fmtDate, fmtDateTime, timeAgo } from '../api';
import { useAuth } from '../auth';
import {
  Badge, Button, Card, Desc, Drawer, EmptyState, ErrorState, Field, IconButton, Input, Modal, PageHeader,
  Progress, Section, Select, Spinner, Textarea, useToast, type Tone,
} from '../ui';

/* ---------------- 常量 ---------------- */

const CATEGORY_ORDER = ['onboarding', 'leadership', 'professional', 'compliance', 'product', 'general'];
const CATEGORY_LABEL: Record<string, string> = { onboarding: '入职', leadership: '管理力', professional: '专业技能', compliance: '合规必修', product: '产品业务', general: '通用' };
const CATEGORY_TONE: Record<string, Tone> = { onboarding: 'teal', leadership: 'purple', professional: 'blue', compliance: 'red', product: 'indigo', general: 'gray' };
const CATEGORY_ICON: Record<string, any> = { onboarding: Rocket, leadership: Users, professional: Lightbulb, compliance: ShieldCheck, product: Target, general: BookOpen };
const FORMAT_LABEL: Record<string, string> = { online: '线上', offline: '线下', blended: '线上＋线下' };
const FORMAT_TONE: Record<string, Tone> = { online: 'teal', offline: 'amber', blended: 'purple' };
const STATUS_LABEL: Record<string, string> = { enrolled: '已报名', in_progress: '学习中', completed: '已完成', dropped: '已取消' };
const STATUS_TONE: Record<string, Tone> = { enrolled: 'blue', in_progress: 'amber', completed: 'green', dropped: 'gray' };
const SOURCE_LABEL: Record<string, string> = { self: '自主报名', assigned: '指派任务' };
const COVER_THEME: Record<string, { bg: string; fg: string }> = {
  indigo: { bg: '#eef2ff', fg: '#4f46e5' }, violet: { bg: '#f5f3ff', fg: '#7c3aed' }, teal: { bg: '#f0fdfa', fg: '#0d9488' }, amber: { bg: '#fffbeb', fg: '#d97706' },
  rose: { bg: '#fff1f2', fg: '#e11d48' }, sky: { bg: '#f0f9ff', fg: '#0284c7' }, emerald: { bg: '#ecfdf5', fg: '#059669' }, slate: { bg: '#f1f5f9', fg: '#475569' },
};
const COVER_LABEL: Record<string, string> = { indigo: '靛蓝', violet: '紫罗兰', teal: '青绿', amber: '琥珀', rose: '玫红', sky: '天蓝', emerald: '翠绿', slate: '石板灰' };
const COVER_KEYS = Object.keys(COVER_THEME);
const EMPTY_FORM = {
  title: '', subtitle: '', description: '', category: 'general', instructor_name: '', instructor_title: '',
  format: 'online', level: '通用', duration_minutes: 60, tagsText: '', cover: 'indigo', is_required: false,
};

/* ---------------- 课程卡片 ---------------- */

function CourseCard(props: { course: any; busy: boolean; onOpen: (id: string) => void; onEnroll: (id: string) => void }) {
  const { course, busy, onOpen, onEnroll } = props;
  const theme = COVER_THEME[course.cover] || COVER_THEME.indigo;
  const Icon = CATEGORY_ICON[course.category] || BookOpen;
  const en = course.enrollment;
  const tags: string[] = Array.isArray(course.tags) ? course.tags : [];
  const done = !!en && en.status === 'completed';
  const learning = !!en && en.status === 'in_progress';
  const started = !!en && en.status === 'enrolled';

  return (
    <Card className="card-pad" onClick={() => onOpen(course.id)} style={{ display: 'flex', flexDirection: 'column', gap: 12, cursor: 'pointer' }}>
      <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
        <span className="stat-icon" style={{ background: theme.bg, color: theme.fg, width: 44, height: 44, borderRadius: 12 }}><Icon size={20} /></span>
        <div className="grow">
          <div className="row-between" style={{ alignItems: 'flex-start', gap: 8 }}>
            <span className="strong" style={{ fontSize: 14.5, lineHeight: 1.45 }}>{course.title}</span>
            {course.is_required && <Badge tone="red">必修</Badge>}
          </div>
          <div className="text-xs muted" style={{ marginTop: 2 }}>{course.subtitle || '暂无副标题'}</div>
          <div className="chips" style={{ marginTop: 7 }}>
            <Badge tone={CATEGORY_TONE[course.category] || 'gray'}>{CATEGORY_LABEL[course.category] || course.category}</Badge>
            <Badge tone={FORMAT_TONE[course.format] || 'gray'}>{FORMAT_LABEL[course.format] || course.format}</Badge>
            {course.level && <span className="tag">{course.level}</span>}
          </div>
        </div>
      </div>

      <div className="row wrap text-xs muted" style={{ gap: 12 }}>
        <span className="row" style={{ gap: 4 }}><GraduationCap size={13} />{course.instructor_name || '讲师待定'}{course.instructor_title ? ` · ${course.instructor_title}` : ''}</span>
        <span className="row" style={{ gap: 4 }}><Clock size={13} />{course.duration_minutes} 分钟</span>
        <span className="row" style={{ gap: 4 }}><BookOpen size={13} />{course.lesson_count} 课时</span>
        <span className="row" style={{ gap: 4 }}><Users size={13} />{course.enrolled_count} 人报名</span>
        <span className="row" style={{ gap: 4 }}><CheckCircle2 size={13} />{course.completed_count} 人完成</span>
      </div>

      {tags.length > 0 && <div className="chips">{tags.map((t) => <span className="tag" key={t}>{t}</span>)}</div>}

      <div className="row-between" style={{ marginTop: 'auto', paddingTop: 10, borderTop: '1px solid var(--line-2)', gap: 10 }}>
        <div className="grow" style={{ minWidth: 0 }}>
          {learning ? (
            <>
              <div className="row-between text-xs" style={{ marginBottom: 4 }}><span className="muted">学习进度</span><span className="strong">{Number(en.progress) || 0}%</span></div>
              <Progress value={Number(en.progress) || 0} tone="indigo" />
            </>
          ) : done ? (
            <span className="text-xs muted">已于 {fmtDate(en.completed_at)} 完成</span>
          ) : started ? (
            <span className="text-xs muted">已报名 · 等待开始学习</span>
          ) : (
            <span className="text-xs muted">尚未报名</span>
          )}
        </div>
        {done ? (
          <Badge tone="green" dot>已完成</Badge>
        ) : learning ? (
          <Button size="sm" variant="primary" icon={<PlayCircle size={14} />} onClick={(e) => { e.stopPropagation(); onOpen(course.id); }}>继续学习</Button>
        ) : started ? (
          <Button size="sm" variant="primary" icon={<PlayCircle size={14} />} onClick={(e) => { e.stopPropagation(); onOpen(course.id); }}>开始学习</Button>
        ) : (
          <Button size="sm" variant="primary" icon={<UserPlus size={14} />} loading={busy} onClick={(e) => { e.stopPropagation(); onEnroll(course.id); }}>立即报名</Button>
        )}
      </div>
    </Card>
  );
}

/* ---------------- 培训中心 ---------------- */

export default function Training() {
  const toast = useToast();
  const { can } = useAuth();
  const canManage = can('training:manage');

  const [data, setData] = useState<any>({ items: [], stats: {}, categories: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [kw, setKw] = useState('');
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [onlyRequired, setOnlyRequired] = useState(false);
  const [includeAll, setIncludeAll] = useState(false);

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [enrollBusy, setEnrollBusy] = useState('');
  const [lessonBusy, setLessonBusy] = useState('');
  const lessonAnchorRef = useRef<HTMLDivElement>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState<any>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const [lessonOpen, setLessonOpen] = useState(false);
  const [lessonForm, setLessonForm] = useState({ title: '', content: '', duration_minutes: 15 });
  const [lessonSaving, setLessonSaving] = useState(false);

  const [assignOpen, setAssignOpen] = useState(false);
  const [employees, setEmployees] = useState<any[]>([]);
  const [empLoading, setEmpLoading] = useState(false);
  const [assignIds, setAssignIds] = useState<string[]>([]);
  const [assignForm, setAssignForm] = useState({ due_date: '', note: '', session_id: '' });
  const [assigning, setAssigning] = useState(false);

  /* ---------- 数据加载 ---------- */

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const r = await api('/api/training/courses', {
        query: { category: category || undefined, q: q || undefined, required: onlyRequired ? '1' : undefined, include_all: canManage && includeAll ? '1' : undefined },
      });
      setData(r);
    } catch (e: any) { setError(e?.message || '加载课程失败'); } finally { setLoading(false); }
  }, [category, q, onlyRequired, includeAll, canManage]);
  useEffect(() => { load(); }, [load]);

  // 关键词防抖，避免每敲一个字就请求一次
  useEffect(() => { const t = setTimeout(() => setQ(kw.trim()), 300); return () => clearTimeout(t); }, [kw]);

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    try { setDetail(await api(`/api/training/courses/${id}`)); }
    catch (e: any) { toast.error(e?.message || '加载课程详情失败'); }
    finally { setDetailLoading(false); }
  }, [toast]);

  function openDetail(id: string) { setDetailId(id); setDetail(null); loadDetail(id); }
  function closeDetail() { setDetailId(null); setDetail(null); }
  function scrollToLessons() { lessonAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }

  /* ---------- 报名 / 学习 ---------- */

  async function enrollCourse(courseId: string) {
    setEnrollBusy(courseId);
    try {
      await api(`/api/training/courses/${courseId}/enroll`, { method: 'POST', body: {} });
      toast.success('报名成功，可开始学习');
      await load();
      if (detailId) await loadDetail(detailId);
    } catch (e: any) { toast.error(e?.message || '报名失败'); } finally { setEnrollBusy(''); }
  }

  async function enrollSession(sessionId: string) {
    try {
      await api(`/api/training/sessions/${sessionId}/enroll`, { method: 'POST', body: {} });
      toast.success('已预约该场培训');
      await load();
      if (detailId) await loadDetail(detailId);
    } catch (e: any) { toast.error(e?.message || '场次预约失败'); }
  }

  async function completeLesson(lessonId: string) {
    if (!detail?.enrollment) { toast.info('请先报名课程，再标记课时完成'); return; }
    setLessonBusy(lessonId);
    try {
      const r = await api(`/api/training/enrollments/${detail.enrollment.id}/lessons/${lessonId}/complete`, { method: 'POST', body: {} });
      if (r?.already_done) toast.info('该课时此前已完成'); else toast.success('课时已标记完成');
      await loadDetail(detail.id);
      await load();
    } catch (e: any) { toast.error(e?.message || '标记失败'); } finally { setLessonBusy(''); }
  }

  /* ---------- 课程维护（training:manage） ---------- */

  function openCreate() { setEditing(null); setForm({ ...EMPTY_FORM }); setFormOpen(true); }
  function openEdit(c: any) {
    setEditing(c);
    setForm({
      title: c.title || '', subtitle: c.subtitle || '', description: c.description || '', category: c.category || 'general',
      instructor_name: c.instructor_name || '', instructor_title: c.instructor_title || '', format: c.format || 'online',
      level: c.level || '通用', duration_minutes: c.duration_minutes || 60,
      tagsText: (Array.isArray(c.tags) ? c.tags : []).join('、'), cover: c.cover || 'indigo', is_required: !!c.is_required,
    });
    setFormOpen(true);
  }
  function setF(k: string, v: any) { setForm((p: any) => ({ ...p, [k]: v })); }

  async function saveCourse() {
    const title = String(form.title || '').trim();
    const description = String(form.description || '').trim();
    const instructor = String(form.instructor_name || '').trim();
    const duration = Number(form.duration_minutes);
    if (title.length < 2) { toast.error('课程标题至少 2 个字'); return; }
    if (description.length < 5) { toast.error('课程简介至少 5 个字'); return; }
    if (instructor.length < 2) { toast.error('请填写讲师姓名'); return; }
    if (!duration || duration < 5 || duration > 6000) { toast.error('课程时长需在 5～6000 分钟之间'); return; }
    const tags = String(form.tagsText || '').split(/[,，、;；\s]+/).map((s) => s.trim()).filter(Boolean).slice(0, 8);
    const base: any = {
      title, description, category: form.category, instructor_name: instructor, format: form.format,
      level: String(form.level || '通用').trim().slice(0, 20), duration_minutes: duration, tags, cover: form.cover, is_required: !!form.is_required,
    };
    const body: any = editing
      ? { ...base, subtitle: String(form.subtitle || '').trim() || null, instructor_title: String(form.instructor_title || '').trim() || null }
      : { ...base, subtitle: String(form.subtitle || '').trim() || undefined, instructor_title: String(form.instructor_title || '').trim() || undefined };
    setSaving(true);
    try {
      if (editing) { await api(`/api/training/courses/${editing.id}`, { method: 'PATCH', body }); toast.success('课程信息已更新'); }
      else { await api('/api/training/courses', { method: 'POST', body }); toast.success('课程已创建'); }
      setFormOpen(false);
      await load();
      if (detailId) await loadDetail(detailId);
    } catch (e: any) { toast.error(e?.message || '保存失败'); } finally { setSaving(false); }
  }

  function openLesson() { setLessonForm({ title: '', content: '', duration_minutes: 15 }); setLessonOpen(true); }

  async function saveLesson() {
    if (!detail) return;
    const title = String(lessonForm.title || '').trim();
    const minutes = Number(lessonForm.duration_minutes);
    if (title.length < 2) { toast.error('课时标题至少 2 个字'); return; }
    if (!minutes || minutes < 1 || minutes > 600) { toast.error('课时时长需在 1～600 分钟之间'); return; }
    setLessonSaving(true);
    try {
      await api(`/api/training/courses/${detail.id}/lessons`, { method: 'POST', body: { title, content: String(lessonForm.content || '').trim(), duration_minutes: minutes } });
      toast.success('课时已添加');
      setLessonOpen(false);
      await loadDetail(detail.id);
      await load();
    } catch (e: any) { toast.error(e?.message || '添加课时失败'); } finally { setLessonSaving(false); }
  }

  async function deleteLesson(lessonId: string) {
    if (!detail) return;
    try {
      await api(`/api/training/lessons/${lessonId}`, { method: 'DELETE' });
      toast.success('课时已删除');
      await loadDetail(detail.id);
      await load();
    } catch (e: any) { toast.error(e?.message || '删除课时失败'); }
  }

  /* ---------- 指派必修 ---------- */

  function openAssign() {
    setAssignIds([]); setAssignForm({ due_date: '', note: '', session_id: '' }); setAssignOpen(true);
    setEmpLoading(true);
    api('/api/employees', { query: { pageSize: 200 } })
      .then((r) => setEmployees((r?.items || []).filter((e: any) => e.status !== 'terminated')))
      .catch((e: any) => toast.error(e?.message || '加载员工列表失败'))
      .finally(() => setEmpLoading(false));
  }
  function toggleEmp(id: string, checked: boolean) { setAssignIds((prev) => (checked ? [...new Set([...prev, id])] : prev.filter((x) => x !== id))); }

  async function saveAssign() {
    if (!detail) return;
    if (!assignIds.length) { toast.error('请至少选择一位员工'); return; }
    const body: any = { employee_ids: assignIds };
    if (assignForm.session_id) body.session_id = assignForm.session_id;
    // 截止日期与备注显式传 null 表示清空（留空即清空已有值）
    body.due_date = assignForm.due_date || null;
    body.note = assignForm.note.trim() || null;
    setAssigning(true);
    try {
      const r = await api(`/api/training/courses/${detail.id}/assign`, { method: 'POST', body });
      toast.success(`已指派 ${r?.assigned ?? 0} 人${r?.skipped ? `，跳过 ${r.skipped} 人（已有学习记录）` : ''}`);
      setAssignOpen(false);
      await load();
      if (detailId) await loadDetail(detailId);
    } catch (e: any) { toast.error(e?.message || '指派失败'); } finally { setAssigning(false); }
  }

  /* ---------- 视图数据 ---------- */

  const stats = data.stats || {};
  const items: any[] = Array.isArray(data.items) ? data.items : [];
  const categoryCount = (data.categories || []).length || CATEGORY_ORDER.length;
  const statCards = useMemo(() => [
    { label: '课程总数', value: stats.total ?? 0, unit: '门', icon: <BookOpen size={16} />, bg: '#eef2ff', color: '#4f46e5', sub: `覆盖 ${categoryCount} 个分类` },
    { label: '必修课程', value: stats.required ?? 0, unit: '门', icon: <ShieldCheck size={16} />, bg: '#fff1f2', color: '#e11d48', sub: `必修待完成 ${stats.required_pending ?? 0} 门` },
    { label: '进行中', value: stats.in_progress ?? 0, unit: '门', icon: <PlayCircle size={16} />, bg: '#fffbeb', color: '#d97706', sub: `已报名 ${stats.enrolled ?? 0} 门` },
    { label: '已完成', value: stats.completed ?? 0, unit: '门', icon: <CheckCircle2 size={16} />, bg: '#ecfdf5', color: '#059669', sub: `累计学习 ${stats.learning_minutes ?? 0} 分钟` },
    { label: '必修待完成', value: stats.required_pending ?? 0, unit: '门', icon: <Award size={16} />, bg: '#f5f3ff', color: '#7c3aed', sub: '需按期完成并回写进度' },
    { label: '完成率', value: stats.completion_rate ?? 0, unit: '%', icon: <Target size={16} />, bg: '#f0f9ff', color: '#0284c7', sub: '按我的报名课程统计' },
  ], [stats, categoryCount]);

  const en = detail?.enrollment;
  const doneIds: string[] = Array.isArray(en?.completed_lesson_ids) ? en!.completed_lesson_ids : [];
  const lessons: any[] = detail?.lessons || [];
  const sessions: any[] = detail?.sessions || [];
  const roster: any[] = Array.isArray(detail?.enrollments) ? detail.enrollments : [];

  return (
    <div className="page">
      <PageHeader
        eyebrow="TRAINING" title="培训中心" desc="沉淀内部课程与必修任务，让成长路径看得见、跟得上。"
        actions={canManage ? <Button variant="primary" icon={<Plus size={16} />} onClick={openCreate}>新建课程</Button> : undefined}
      />

      <div className="stat-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(158px,1fr))' }}>
        {statCards.map((s) => (
          <Card key={s.label} className="stat-card">
            <div className="stat-top">
              <span className="stat-label">{s.label}</span>
              <span className="stat-icon" style={{ background: s.bg, color: s.color }}>{s.icon}</span>
            </div>
            <div className="stat-value">{s.value}<small>{s.unit}</small></div>
            <div className="stat-sub">{s.sub}</div>
          </Card>
        ))}
      </div>

      <div className="filters">
        <div className="search-box">
          <Search size={15} />
          <Input placeholder="搜索课程名称、讲师…" value={kw} onChange={(e) => setKw(e.target.value)} />
        </div>
        <Select value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">全部分类</option>
          {CATEGORY_ORDER.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
        </Select>
        <Button variant={onlyRequired ? 'primary' : 'secondary'} icon={<ShieldCheck size={14} />} onClick={() => setOnlyRequired((v) => !v)}>只看待修</Button>
        {canManage && <Button variant={includeAll ? 'primary' : 'secondary'} icon={<Layers size={14} />} onClick={() => setIncludeAll((v) => !v)}>含草稿与归档</Button>}
        <span className="text-xs faint">共 {items.length} 门课程</span>
      </div>

      {loading ? (
        <Card><Spinner label="正在加载课程…" /></Card>
      ) : error ? (
        <Card><ErrorState message={error} onRetry={load} /></Card>
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            title="暂无课程" icon={<BookOpen size={26} />}
            desc={kw || category || onlyRequired ? '换个筛选条件试试' : '还没有课程，可由培训管理员创建第一门课程。'}
            action={canManage && !kw && !category && !onlyRequired ? <Button variant="primary" icon={<Plus size={15} />} onClick={openCreate}>新建课程</Button> : undefined}
          />
        </Card>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(292px,1fr))', gap: 16 }}>
          {items.map((c) => <CourseCard key={c.id} course={c} busy={enrollBusy === c.id} onOpen={openDetail} onEnroll={enrollCourse} />)}
        </div>
      )}

      {/* ---------------- 课程详情 ---------------- */}
      <Drawer
        open={!!detailId} onClose={closeDetail} width={880}
        title={detail?.title || '课程详情'}
        subtitle={detail ? `${detail.code} · ${CATEGORY_LABEL[detail.category] || detail.category} · ${FORMAT_LABEL[detail.format] || detail.format}` : ''}
        headerExtra={canManage && detail ? (
          <div className="row" style={{ gap: 6 }}>
            <Button size="sm" icon={<UserCheck size={14} />} onClick={openAssign}>指派</Button>
            <Button size="sm" icon={<Plus size={14} />} onClick={openLesson}>课时</Button>
            <Button size="sm" icon={<Pencil size={14} />} onClick={() => openEdit(detail)}>编辑</Button>
          </div>
        ) : undefined}
        footer={detail ? (
          <div className="row-between">
            <span className="text-xs muted">{en ? `我的状态：${STATUS_LABEL[en.status] || en.status}` : '你尚未报名这门课程'}</span>
            {en && en.status === 'completed' ? <Badge tone="green" dot>已完成全部课时</Badge>
              : en ? <Button variant="primary" icon={<PlayCircle size={15} />} onClick={scrollToLessons}>继续学习</Button>
              : <Button variant="primary" icon={<UserPlus size={15} />} loading={enrollBusy === detail.id} onClick={() => enrollCourse(detail.id)}>立即报名</Button>}
          </div>
        ) : undefined}
      >
        {detailLoading ? <Spinner label="正在加载课程详情…" />
          : !detail ? <EmptyState title="未找到课程" desc="课程可能已被删除或不在你的可见范围内。" />
          : (
            <div style={{ display: 'grid', gap: 18 }}>
              <Desc
                cols={3}
                items={[
                  { label: '课程编号', value: <span className="mono">{detail.code}</span> },
                  { label: '分类', value: CATEGORY_LABEL[detail.category] || detail.category },
                  { label: '形式', value: FORMAT_LABEL[detail.format] || detail.format },
                  { label: '难度', value: detail.level || '通用' },
                  { label: '总时长', value: `${detail.duration_minutes} 分钟` },
                  { label: '课时数', value: `${lessons.length} 课时` },
                  { label: '讲师', value: `${detail.instructor_name || '—'}${detail.instructor_title ? ` · ${detail.instructor_title}` : ''}` },
                  { label: '报名人数', value: `${detail.enrolled_count ?? 0} 人` },
                  { label: '完成人数', value: `${detail.completed_count ?? 0} 人` },
                ]}
              />

              {detail.description && <div className="note-box">{detail.description}</div>}

              <Section title="我的学习">
                <div className="card-panel">
                  {en ? (
                    <>
                      <div className="row-between wrap" style={{ gap: 10 }}>
                        <div className="row wrap" style={{ gap: 8 }}>
                          <Badge tone={STATUS_TONE[en.status] || 'gray'} dot>{STATUS_LABEL[en.status] || en.status}</Badge>
                          <span className="text-xs muted">来源：{SOURCE_LABEL[en.source] || en.source}</span>
                          {detail.is_required && <Badge tone="red">必修</Badge>}
                        </div>
                        <span className="text-sm strong">{Number(en.progress) || 0}%</span>
                      </div>
                      <div style={{ margin: '10px 0 12px' }}><Progress value={Number(en.progress) || 0} tone={en.status === 'completed' ? 'green' : 'indigo'} /></div>
                      <div className="kv-row"><span className="k">已完成课时</span><span className="v">{doneIds.length} / {lessons.length}</span></div>
                      <div className="kv-row"><span className="k">累计学习时长</span><span className="v">{en.learning_minutes ?? 0} 分钟</span></div>
                      <div className="kv-row"><span className="k">最近学习</span><span className="v">{timeAgo(en.last_activity_at)}</span></div>
                      {en.completed_at && <div className="kv-row"><span className="k">完成时间</span><span className="v">{fmtDateTime(en.completed_at)}</span></div>}
                    </>
                  ) : (
                    <div className="row-between wrap" style={{ gap: 10 }}>
                      <span className="text-sm muted">报名后可逐课时标记完成，学习进度会自动回写。</span>
                      <Button size="sm" variant="primary" icon={<UserPlus size={14} />} loading={enrollBusy === detail.id} onClick={() => enrollCourse(detail.id)}>立即报名</Button>
                    </div>
                  )}
                </div>
              </Section>

              <Section title="课时清单" extra={canManage ? <Button size="sm" icon={<Plus size={14} />} onClick={openLesson}>新增课时</Button> : undefined}>
                <div ref={lessonAnchorRef} />
                {lessons.length === 0 ? <div className="note-box">该课程暂未配置课时。</div> : (
                  <div className="card-panel" style={{ display: 'grid', gap: 2 }}>
                    {lessons.map((l, i) => {
                      const finished = doneIds.includes(l.id);
                      const courseDone = !!en && en.status === 'completed';
                      return (
                        <div key={l.id} className="row-between" style={{ gap: 12, padding: '9px 0', borderTop: i === 0 ? 'none' : '1px dashed var(--line-2)' }}>
                          <div className="row grow" style={{ gap: 10, minWidth: 0 }}>
                            {finished ? <CheckCircle2 size={17} color="#10b981" /> : <Circle size={17} color="#cbd5e1" />}
                            <div className="grow" style={{ minWidth: 0 }}>
                              <div className="text-sm semibold">{i + 1}. {l.title}</div>
                              {l.content ? <div className="text-xs muted" style={{ whiteSpace: 'pre-wrap' }}>{l.content}</div> : null}
                              <div className="text-xs muted">{l.duration_minutes} 分钟</div>
                            </div>
                          </div>
                          <div className="row" style={{ gap: 6 }}>
                            {finished ? <span className="text-xs muted">已完成</span>
                              : courseDone ? <span className="text-xs faint">课程已结课</span>
                              : <Button size="sm" loading={lessonBusy === l.id} icon={<CheckCircle2 size={14} />} onClick={() => completeLesson(l.id)}>标记完成</Button>}
                            {canManage && <IconButton className="danger" title="删除课时" onClick={() => deleteLesson(l.id)}><Trash2 size={15} /></IconButton>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Section>

              <Section title="线下场次">
                {sessions.length === 0 ? <div className="note-box">该课程暂未安排线下场次。</div> : (
                  <div style={{ display: 'grid', gap: 10 }}>
                    {sessions.map((s) => (
                      <div key={s.id} className="card-panel">
                        <div className="row-between wrap" style={{ gap: 10 }}>
                          <div className="grow" style={{ minWidth: 0 }}>
                            <div className="text-sm strong">{s.title}</div>
                            <div className="row wrap text-xs muted" style={{ gap: 12, marginTop: 4 }}>
                              <span className="row" style={{ gap: 4 }}><CalendarDays size={13} />{fmtDateTime(s.start_at)} — {fmtDateTime(s.end_at)}</span>
                              <span className="row" style={{ gap: 4 }}><MapPin size={13} />{s.location}</span>
                              <span className="row" style={{ gap: 4 }}><Users size={13} />{s.enrolled_count ?? 0} / {s.capacity ?? 0} 人</span>
                            </div>
                          </div>
                          <Button size="sm" variant="primary" icon={<UserPlus size={14} />} onClick={() => enrollSession(s.id)}>报名本场</Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Section>

              <Section title="学员名单">
                {roster.length === 0 ? (
                  <div className="note-box">
                    暂无学员报名本课程（汇总 {detail.enrolled_count ?? 0} 人报名 / {detail.completed_count ?? 0} 人完成），可从「指派必修」批量安排学习任务。
                  </div>
                ) : (
                  <div className="table-wrap">
                    <table className="table table-compact">
                      <thead><tr><th>姓名</th><th>状态</th><th className="th-right">进度</th><th>来源</th><th>截止日期</th><th>备注</th></tr></thead>
                      <tbody>
                        {roster.map((r) => (
                          <tr key={r.id}>
                            <td>{r.employee_name}</td>
                            <td><Badge tone={STATUS_TONE[r.status] || 'gray'}>{STATUS_LABEL[r.status] || r.status}</Badge></td>
                            <td className="td-right">{Number(r.progress) || 0}%</td>
                            <td>{SOURCE_LABEL[r.source] || r.source}</td>
                            <td className="mono">{r.due_date ? fmtDate(r.due_date) : '—'}</td>
                            <td className="cell-sub" style={{ maxWidth: 220 }}>{r.note || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Section>
            </div>
          )}
      </Drawer>

      {/* ---------------- 新建 / 编辑课程 ---------------- */}
      <Modal
        open={formOpen} onClose={() => !saving && setFormOpen(false)} width={760}
        title={editing ? '编辑课程' : '新建课程'}
        subtitle={editing ? `${editing.code} · 修改后立即生效` : '创建课程后可继续添加课时并指派必修'}
        footer={(
          <>
            <Button onClick={() => setFormOpen(false)} disabled={saving}>取消</Button>
            <Button variant="primary" loading={saving} onClick={saveCourse}>{editing ? '保存修改' : '创建课程'}</Button>
          </>
        )}
      >
        <div className="form-grid">
          <Field label="课程标题" required>
            <Input value={form.title} onChange={(e) => setF('title', e.target.value)} placeholder="例如：结构化沟通：向上汇报与跨部门协作" />
          </Field>
          <Field label="副标题" hint="一句话说明课程价值">
            <Input value={form.subtitle} onChange={(e) => setF('subtitle', e.target.value)} placeholder="例如：让汇报更有结构，让协作更有效" />
          </Field>
          <Field label="课程分类" required>
            <Select value={form.category} onChange={(e) => setF('category', e.target.value)}>
              {CATEGORY_ORDER.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
            </Select>
          </Field>
          <Field label="授课形式" required>
            <Select value={form.format} onChange={(e) => setF('format', e.target.value)}>
              <option value="online">线上</option><option value="offline">线下</option><option value="blended">线上＋线下</option>
            </Select>
          </Field>
          <Field label="讲师姓名" required>
            <Input value={form.instructor_name} onChange={(e) => setF('instructor_name', e.target.value)} placeholder="讲师姓名" />
          </Field>
          <Field label="讲师职务">
            <Input value={form.instructor_title} onChange={(e) => setF('instructor_title', e.target.value)} placeholder="例如：人力资源总监" />
          </Field>
          <Field label="难度等级">
            <Input value={form.level} onChange={(e) => setF('level', e.target.value)} placeholder="例如：通用 / 进阶 / 高阶" />
          </Field>
          <Field label="总时长（分钟）" required hint="5～6000 分钟">
            <Input type="number" min={5} max={6000} value={form.duration_minutes} onChange={(e) => setF('duration_minutes', e.target.value)} />
          </Field>
          <Field label="课程简介" required hint="至少 5 个字" className="desc-full">
            <Textarea value={form.description} onChange={(e) => setF('description', e.target.value)} placeholder="说明课程目标、适用人群与收获" />
          </Field>
          <Field label="标签" hint="用顿号或逗号分隔，最多 8 个" className="desc-full">
            <Input value={form.tagsText} onChange={(e) => setF('tagsText', e.target.value)} placeholder="管理力、必修、实战" />
          </Field>
          <Field label="封面色块" hint="用于课程卡片标识">
            <div className="chips">
              {COVER_KEYS.map((k) => (
                <button
                  key={k} type="button" title={COVER_LABEL[k]} onClick={() => setF('cover', k)}
                  style={{ width: 30, height: 30, borderRadius: 9, cursor: 'pointer', display: 'grid', placeItems: 'center', background: COVER_THEME[k].bg, border: form.cover === k ? '2px solid #6366f1' : '1px solid var(--line)' }}
                >
                  {form.cover === k && <CheckCircle2 size={15} color={COVER_THEME[k].fg} />}
                </button>
              ))}
            </div>
          </Field>
          <Field label="必修课程" hint="设为必修后可指派给指定员工">
            <Button type="button" size="sm" variant={form.is_required ? 'primary' : 'secondary'} icon={<ShieldCheck size={14} />} onClick={() => setF('is_required', !form.is_required)}>
              {form.is_required ? '已设为必修' : '设为必修'}
            </Button>
          </Field>
        </div>
      </Modal>

      {/* ---------------- 新增课时 ---------------- */}
      <Modal
        open={lessonOpen} onClose={() => !lessonSaving && setLessonOpen(false)} width={520}
        title="新增课时" subtitle={detail ? `课程「${detail.title}」` : ''}
        footer={(
          <>
            <Button onClick={() => setLessonOpen(false)} disabled={lessonSaving}>取消</Button>
            <Button variant="primary" loading={lessonSaving} onClick={saveLesson}>添加课时</Button>
          </>
        )}
      >
        <div className="form-grid">
          <Field label="课时标题" required hint="至少 2 个字">
            <Input value={lessonForm.title} onChange={(e) => setLessonForm((p) => ({ ...p, title: e.target.value }))} placeholder="例如：数据分类分级与保护" />
          </Field>
          <Field label="时长（分钟）" required hint="1～600 分钟">
            <Input type="number" min={1} max={600} value={lessonForm.duration_minutes} onChange={(e) => setLessonForm((p) => ({ ...p, duration_minutes: Number(e.target.value) }))} />
          </Field>
          <Field label="课时内容" hint="选填，可写大纲、课件链接或要点">
            <Textarea rows={3} value={lessonForm.content} onChange={(e) => setLessonForm((p) => ({ ...p, content: e.target.value }))} placeholder="例如：1. 数据分类分级原则  2. 个人信息保护要求" />
          </Field>
        </div>
      </Modal>

      {/* ---------------- 指派必修 ---------------- */}
      <Modal
        open={assignOpen} onClose={() => !assigning && setAssignOpen(false)} width={720}
        title="指派必修" subtitle={detail ? `课程「${detail.title}」${detail.is_required ? '（必修）' : ''}` : ''}
        footer={(
          <>
            <Button onClick={() => setAssignOpen(false)} disabled={assigning}>取消</Button>
            <Button variant="primary" loading={assigning} onClick={saveAssign}>确认指派</Button>
          </>
        )}
      >
        <div style={{ display: 'grid', gap: 14 }}>
          <div className="row-between">
            <span className="text-sm strong">选择员工</span>
            <Button size="sm" onClick={() => setAssignIds(employees.map((e) => e.id))} disabled={empLoading || !employees.length}>全选</Button>
          </div>
          {empLoading ? <Spinner label="正在加载员工…" />
            : employees.length === 0 ? <div className="note-box">暂无可指派的员工。</div>
            : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(190px,1fr))', gap: 8, maxHeight: 240, overflow: 'auto', border: '1px solid var(--line)', borderRadius: 10, padding: 10 }}>
                {employees.map((e) => (
                  <label key={e.id} className="row" style={{ gap: 8, cursor: 'pointer' }}>
                    <input type="checkbox" checked={assignIds.includes(e.id)} onChange={(ev) => toggleEmp(e.id, ev.target.checked)} />
                    <span className="text-sm">{e.name}</span>
                    <span className="text-xs faint">{e.position_name || e.employee_no}</span>
                  </label>
                ))}
              </div>
            )}
          <div className="form-grid">
            <Field label="指定场次" hint="可留空；场次需属于本课程">
              <Select value={assignForm.session_id} onChange={(e) => setAssignForm((p) => ({ ...p, session_id: e.target.value }))}>
                <option value="">不指定场次</option>
                {sessions.map((s) => <option key={s.id} value={s.id}>{s.title}（{fmtDateTime(s.start_at)}）</option>)}
              </Select>
            </Field>
            <Field label="完成截止日期" hint="选填；已有截止日期时留空可清空">
              <Input type="date" value={assignForm.due_date} onChange={(e) => setAssignForm((p) => ({ ...p, due_date: e.target.value }))} />
            </Field>
            <Field label="备注" className="desc-full" hint="选填，随学习任务一起保存；已有备注时留空可清空">
              <Textarea value={assignForm.note} onChange={(e) => setAssignForm((p) => ({ ...p, note: e.target.value }))} placeholder="补充说明本次指派要求" />
            </Field>
          </div>
        </div>
      </Modal>
    </div>
  );
}
