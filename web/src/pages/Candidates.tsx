import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Plus, Search, Pencil, Trash2, MapPin, Mail, Phone, GraduationCap, Briefcase, ChevronRight, UserSearch, RotateCcw } from 'lucide-react';
import { api, fmtDate, fmtFileSize, fmtSalaryRange } from '../api';
import { useAuth } from '../auth';
import CandidateAttachments, { ALLOWED_ATTACHMENT_EXTENSIONS, fileToBase64, validateAttachmentFile } from '../components/CandidateAttachments';
import {
  PageHeader, Button, Card, Badge, Drawer, Modal, Field, Input, Select, Textarea, Spinner, ErrorState, EmptyState, Pagination, useToast, Desc, Section, Avatar, Tabs,
} from '../ui';
import { SOURCE, STAGE_MAP, EMPLOYMENT_TYPE, GENDER_LABEL } from '../constants';

const PAGE_SIZE = 12;
const EDU = ['大专', '本科', '硕士', '博士', '其他'];
const EMPTY = {
  name: '', gender: '', email: '', phone: '', current_company: '', current_title: '', years_experience: '', education: '本科', school: '', major: '',
  source: 'official', expected_salary: '', current_salary: '', location: '', skillsText: '', tagsText: '', resume_summary: '',
};

export default function Candidates() {
  const toast = useToast();
  const nav = useNavigate();
  const loc = useLocation();
  const { can } = useAuth();
  const writable = can('recruiting:write');

  const [data, setData] = useState<any>({ items: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [q, setQ] = useState(() => new URLSearchParams(loc.search).get('q') || '');
  const [source, setSource] = useState('');

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailTab, setDetailTab] = useState('info');

  const [fields, setFields] = useState<any[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState<any>(EMPTY);
  const [custom, setCustom] = useState<Record<string, any>>({});
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState<any>(null);
  const [resumeFile, setResumeFile] = useState<File | null>(null);

  // 顶部搜索栏会带 ?q= 跳转过来
  useEffect(() => {
    const nq = new URLSearchParams(loc.search).get('q');
    if (nq !== null) { setQ(nq); setPage(1); }
  }, [loc.search]);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const r = await api('/api/candidates', { query: { q, source, page, pageSize: PAGE_SIZE } });
      setData(r);
    } catch (e: any) { setError(e?.message || '加载失败'); } finally { setLoading(false); }
  }, [q, source, page]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setPage(1); }, [q, source]);

  useEffect(() => {
    api('/api/custom-fields', { query: { entityType: 'candidate', active: '1' } }).then((r) => setFields(r.items || [])).catch(() => {});
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    try { setDetail(await api(`/api/candidates/${id}`)); }
    catch (e: any) { toast.error(e?.message || '加载详情失败'); }
    finally { setDetailLoading(false); }
  }, [toast]);

  function openDetail(id: string) { setDetailId(id); setDetail(null); setDetailTab('info'); loadDetail(id); }

  function openCreate() { setEditing(null); setForm({ ...EMPTY }); setCustom({}); setResumeFile(null); setFormOpen(true); }
  function openEdit(c: any) {
    setEditing(c);
    setForm({
      ...EMPTY, ...c, years_experience: c.years_experience ?? '', expected_salary: c.expected_salary ?? '', current_salary: c.current_salary ?? '',
      skillsText: (c.skills || []).join('、'), tagsText: (c.tags || []).join('、'), gender: c.gender || '', education: c.education || '本科',
    });
    setCustom(c.custom && typeof c.custom === 'object' ? c.custom : {});
    setFormOpen(true);
  }
  function setF(k: string, v: any) { setForm((p: any) => ({ ...p, [k]: v })); }

  async function save() {
    if (!form.name.trim()) { toast.error('请填写候选人姓名'); return; }
    if (form.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email)) { toast.error('邮箱格式不正确'); return; }
    if (resumeFile) {
      const invalid = validateAttachmentFile(resumeFile);
      if (invalid) { toast.error(invalid); return; }
    }
    const split = (s: string) => s.split(/[、,，;；\s]+/).map((x) => x.trim()).filter(Boolean);
    const body: any = {
      name: form.name.trim(), gender: form.gender || null, email: form.email || null, phone: form.phone || null,
      current_company: form.current_company || null, current_title: form.current_title || null,
      years_experience: form.years_experience === '' ? null : Number(form.years_experience),
      education: form.education || null, school: form.school || null, major: form.major || null, source: form.source,
      expected_salary: form.expected_salary === '' ? null : Number(form.expected_salary),
      current_salary: form.current_salary === '' ? null : Number(form.current_salary),
      location: form.location || null, skills: Array.from(new Set(split(form.skillsText))), tags: Array.from(new Set(split(form.tagsText))),
      resume_summary: form.resume_summary || null, custom: cleanCustom(fields, custom),
    };
    setSaving(true);
    try {
      if (editing) { await api(`/api/candidates/${editing.id}`, { method: 'PATCH', body }); toast.success('候选人信息已更新'); }
      else {
        const r = await api('/api/candidates', { method: 'POST', body });
        toast.success(`已添加候选人 ${r.name}`);
        if (resumeFile) {
          try {
            const data_base64 = await fileToBase64(resumeFile);
            await api(`/api/candidates/${r.id}/attachments`, {
              method: 'POST',
              body: { file_name: resumeFile.name, mime_type: resumeFile.type || undefined, data_base64, kind: 'resume' },
            });
            toast.success('简历附件已上传');
          } catch (e: any) {
            toast.error(`简历附件上传失败：${e?.message || '请稍后在候选人详情中重新上传'}`);
          }
        }
      }
      setFormOpen(false);
      await load();
      if (detailId) await loadDetail(detailId);
    } catch (e: any) { toast.error(e?.message || '保存失败'); } finally { setSaving(false); }
  }

  async function doDelete(c: any) {
    try {
      await api(`/api/candidates/${c.id}`, { method: 'DELETE' });
      toast.success('候选人已删除');
      setConfirmDel(null); setDetailId(null);
      await load();
    } catch (e: any) { toast.error(e?.message || '删除失败'); setConfirmDel(null); }
  }

  const c: any = detail?.candidate;

  return (
    <div className="page">
      <PageHeader eyebrow="TALENT POOL" title="候选人库" desc="集中沉淀候选人档案、技能画像与应聘记录，让每一次沟通都有迹可循。"
        actions={writable ? <Button variant="primary" icon={<Plus size={16} />} onClick={openCreate}>添加候选人</Button> : undefined} />

      <div className="filters">
        <div className="search-box">
          <Search size={15} />
          <Input placeholder="搜索姓名、职位、公司、技能…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Select value={source} onChange={(e) => setSource(e.target.value)} style={{ width: 150 }}>
          <option value="">全部来源</option>
          {Object.entries(SOURCE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        {(q || source) && <Button variant="ghost" icon={<RotateCcw size={14} />} onClick={() => { setQ(''); setSource(''); }}>重置</Button>}
        <div className="grow" />
        <span className="text-sm muted" style={{ alignSelf: 'center' }}>共 <b style={{ color: 'var(--ink)' }}>{data.total || 0}</b> 位候选人</span>
      </div>

      <Card>
        {loading ? <Spinner label="正在加载候选人…" /> : error ? <ErrorState message={error} onRetry={load} /> : data.items.length === 0 ? (
          <EmptyState title="暂无候选人" desc={q || source ? '换个关键词或来源试试' : '添加第一位候选人，或在招聘看板中为需求录入应聘者'} icon={<UserSearch size={26} />}
            action={writable && !q && !source ? <Button variant="primary" icon={<Plus size={15} />} onClick={openCreate}>添加候选人</Button> : undefined} />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>候选人</th><th>当前职位 / 公司</th><th>经验 / 学历</th><th>技能</th><th>期望月薪</th><th>来源</th><th>应聘进展</th><th>更新</th><th></th></tr>
                </thead>
                <tbody>
                  {data.items.map((it: any) => (
                    <tr key={it.id} className="clickable" onClick={() => openDetail(it.id)}>
                      <td>
                        <div className="user-cell">
                          <Avatar name={it.name} color={it.avatar_color} size={36} />
                          <div>
                            <div className="cell-main">{it.name}</div>
                            <div className="cell-sub">{it.current_title || '—'}{it.location ? ` · ${it.location}` : ''}</div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="cell-main" style={{ fontWeight: 500 }}>{it.current_title || '—'}</div>
                        <div className="cell-sub">{it.current_company || '—'}</div>
                      </td>
                      <td>
                        <div className="cell-main" style={{ fontWeight: 500 }}>{it.years_experience ?? '—'} 年经验</div>
                        <div className="cell-sub">{it.education || '—'}{it.school ? ` · ${it.school}` : ''}</div>
                      </td>
                      <td style={{ maxWidth: 220 }}>
                        <div className="chips">
                          {(it.skills || []).slice(0, 3).map((s: string) => <span key={s} className="tag tag-skill">{s}</span>)}
                          {(it.skills || []).length > 3 && <span className="tag">+{it.skills.length - 3}</span>}
                          {!(it.skills || []).length && <span className="muted">—</span>}
                        </div>
                      </td>
                      <td>{it.expected_salary ? `¥${Math.round(it.expected_salary / 1000)}K/月` : '面议'}</td>
                      <td><span className="text-sm">{SOURCE[it.source] || it.source || '—'}</span></td>
                      <td>
                        {it.application_count > 0 ? (
                          <div>
                            <Badge tone={(STAGE_MAP[it.latest_stage] || {}).tone || 'gray'}>{it.application_count} 个申请 · {(STAGE_MAP[it.latest_stage] || {}).label || it.latest_stage || '—'}</Badge>
                            {it.latest_requisition_title && <div className="cell-sub" style={{ marginTop: 3 }}>{it.latest_requisition_title}</div>}
                          </div>
                        ) : <span className="muted">暂无申请</span>}
                      </td>
                      <td className="text-sm muted">{fmtDate(it.updated_at || it.created_at)}</td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <div className="row gap-4" style={{ justifyContent: 'flex-end' }}>
                          {writable && <Button size="sm" variant="ghost" icon={<Pencil size={13} />} onClick={() => openEdit(it)}>编辑</Button>}
                          <Button size="sm" variant="ghost" icon={<ChevronRight size={14} />} onClick={() => openDetail(it.id)}>详情</Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ padding: '0 16px 12px' }}><Pagination page={data.page || page} pageSize={PAGE_SIZE} total={data.total || 0} onChange={setPage} /></div>
          </>
        )}
      </Card>

      {/* 新增/编辑 */}
      <Modal open={formOpen} onClose={() => !saving && setFormOpen(false)} title={editing ? '编辑候选人' : '添加候选人'} subtitle="带 * 为必填项；技能、标签用顿号或逗号分隔。" width={800}
        footer={<><Button onClick={() => setFormOpen(false)} disabled={saving}>取消</Button><Button variant="primary" loading={saving} onClick={save}>{editing ? '保存修改' : '保存候选人'}</Button></>}>
        <div className="form-grid">
          <Field label="姓名" required><Input value={form.name} onChange={(e) => setF('name', e.target.value)} placeholder="候选人姓名" /></Field>
          <Field label="性别"><Select value={form.gender} onChange={(e) => setF('gender', e.target.value)}><option value="">未填写</option><option value="male">男</option><option value="female">女</option><option value="other">其他</option></Select></Field>
          <Field label="手机号"><Input value={form.phone} onChange={(e) => setF('phone', e.target.value)} placeholder="11 位手机号" /></Field>
          <Field label="邮箱"><Input type="email" value={form.email} onChange={(e) => setF('email', e.target.value)} placeholder="name@example.com" /></Field>
          <Field label="当前公司"><Input value={form.current_company} onChange={(e) => setF('current_company', e.target.value)} /></Field>
          <Field label="当前职位"><Input value={form.current_title} onChange={(e) => setF('current_title', e.target.value)} /></Field>
          <Field label="工作年限（年）"><Input type="number" min={0} max={60} step={0.5} value={form.years_experience} onChange={(e) => setF('years_experience', e.target.value)} /></Field>
          <Field label="学历"><Select value={form.education} onChange={(e) => setF('education', e.target.value)}>{EDU.map((x) => <option key={x} value={x}>{x}</option>)}</Select></Field>
          <Field label="毕业院校"><Input value={form.school} onChange={(e) => setF('school', e.target.value)} /></Field>
          <Field label="专业"><Input value={form.major} onChange={(e) => setF('major', e.target.value)} /></Field>
          <Field label="来源渠道"><Select value={form.source} onChange={(e) => setF('source', e.target.value)}>{Object.entries(SOURCE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          <Field label="所在城市"><Input value={form.location} onChange={(e) => setF('location', e.target.value)} placeholder="如：上海" /></Field>
          <Field label="期望月薪（元）"><Input type="number" min={0} step={1000} value={form.expected_salary} onChange={(e) => setF('expected_salary', e.target.value)} placeholder="如：30000" /></Field>
          <Field label="当前月薪（元）"><Input type="number" min={0} step={1000} value={form.current_salary} onChange={(e) => setF('current_salary', e.target.value)} placeholder="选填" /></Field>
          <Field label="技能标签" className="col-span-2" hint="如：Java、PostgreSQL、微服务；AI 简历初筛会据此与岗位要求比对"><Input value={form.skillsText} onChange={(e) => setF('skillsText', e.target.value)} placeholder="用顿号、逗号或空格分隔" /></Field>
          <Field label="人才标签" className="col-span-2" hint="如：可立即到岗、一线大厂背景"><Input value={form.tagsText} onChange={(e) => setF('tagsText', e.target.value)} /></Field>
          <Field label="简历摘要 / 个人优势" className="col-span-2"><Textarea rows={5} value={form.resume_summary} onChange={(e) => setF('resume_summary', e.target.value)} placeholder="概括核心经历、项目成果与擅长领域。AI 简历初筛会从摘要与技能中提取关键词。" /></Field>
          {!editing && (
            <Field label="简历附件（可选）" className="col-span-2" hint="支持 PDF / Word / TXT / Markdown / 图片，不超过 5MB；候选人创建成功后自动上传。">
              <Input
                type="file"
                accept={ALLOWED_ATTACHMENT_EXTENSIONS.join(',')}
                onChange={(e) => setResumeFile(e.target.files?.[0] || null)}
              />
              {resumeFile && <div className="text-xs muted" style={{ marginTop: 6 }}>已选择：{resumeFile.name}（{fmtFileSize(resumeFile.size)}）</div>}
            </Field>
          )}
          {fields.length > 0 && (
            <div className="col-span-2">
              <div className="field-label" style={{ marginBottom: 8 }}>自定义字段</div>
              <div className="form-grid">
                {fields.map((f) => (
                  <Field key={f.id} label={f.label} required={f.required}>
                    <CustomInput field={f} value={custom[f.key]} onChange={(v) => setCustom((p) => ({ ...p, [f.key]: v }))} />
                  </Field>
                ))}
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* 详情 */}
      <Drawer open={!!detailId} onClose={() => setDetailId(null)} width={780}
        title={c ? <span className="row gap-4 wrap">{c.name}{c.tags?.length ? c.tags.slice(0, 2).map((t: string) => <span key={t} className="tag">{t}</span>) : null}</span> : '候选人详情'}
        subtitle={c ? <span>{c.current_title || '—'}{c.current_company ? ` @ ${c.current_company}` : ''} · 来源 {SOURCE[c.source] || c.source || '—'}</span> : undefined}
        footer={c && writable ? (
          <div className="row-between" style={{ width: '100%' }}>
            <Button variant="danger" icon={<Trash2 size={15} />} onClick={() => setConfirmDel(c)} disabled={(detail.applications || []).length > 0}>删除候选人</Button>
            <div className="row gap-4"><Button icon={<Pencil size={15} />} onClick={() => openEdit(c)}>编辑资料</Button></div>
          </div>
        ) : undefined}>
        {detailLoading && !detail ? <Spinner label="加载候选人档案…" /> : !c ? <EmptyState title="未找到候选人" /> : (
          <>
            <div className="row gap-4" style={{ marginBottom: 16 }}>
              <Avatar name={c.name} color={c.avatar_color} size={56} />
              <div className="grow">
                <div className="row gap-4 wrap">
                  {c.gender && <span className="text-sm muted">{GENDER_LABEL[c.gender] || c.gender}</span>}
                  {c.years_experience !== null && c.years_experience !== undefined && <span className="text-sm muted"><Briefcase size={13} style={{ verticalAlign: -2 }} /> {c.years_experience} 年经验</span>}
                  {c.education && <span className="text-sm muted"><GraduationCap size={14} style={{ verticalAlign: -2 }} /> {c.education}{c.school ? ` · ${c.school}` : ''}{c.major ? ` · ${c.major}` : ''}</span>}
                  {c.location && <span className="text-sm muted"><MapPin size={13} style={{ verticalAlign: -2 }} /> {c.location}</span>}
                </div>
                <div className="row gap-4 wrap" style={{ marginTop: 8 }}>
                  {c.phone && <span className="text-sm muted"><Phone size={13} style={{ verticalAlign: -2 }} /> {c.phone}</span>}
                  {c.email && <span className="text-sm muted"><Mail size={13} style={{ verticalAlign: -2 }} /> {c.email}</span>}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div className="text-xs muted">期望月薪</div>
                <div className="strong" style={{ fontSize: 18 }}>{c.expected_salary ? `¥${Number(c.expected_salary).toLocaleString('zh-CN')}` : '面议'}</div>
                {c.current_salary ? <div className="text-xs faint">当前 ¥{Number(c.current_salary).toLocaleString('zh-CN')}</div> : null}
              </div>
            </div>

            <Tabs tabs={[{ key: 'info', label: '档案信息' }, { key: 'apps', label: '应聘记录', count: (detail.applications || []).length }]} value={detailTab} onChange={setDetailTab} />

            {detailTab === 'info' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <Section title="简历附件" extra={c.attachment_count ? <span className="text-xs muted">{c.attachment_count} 份</span> : undefined}>
                  <CandidateAttachments candidateId={c.id} candidateName={c.name} onChanged={() => loadDetail(c.id)} />
                </Section>
                <Section title="技能画像">
                  <Card className="card-pad">
                    {(c.skills || []).length ? <div className="chips">{c.skills.map((s: string) => <span key={s} className="tag tag-skill">{s}</span>)}</div> : <span className="muted text-sm">暂未填写技能</span>}
                  </Card>
                </Section>
                <Section title="简历摘要">
                  <Card className="card-pad"><div className="pre" style={{ fontSize: 13, lineHeight: 1.8 }}>{c.resume_summary || <span className="muted">暂未填写</span>}</div></Card>
                </Section>
                <Section title="补充信息">
                  <Card className="card-pad">
                    <Desc cols={2} items={[
                      { label: '来源渠道', value: SOURCE[c.source] || c.source || '—' },
                      { label: '入库时间', value: fmtDate(c.created_at) },
                      { label: '当前公司', value: c.current_company || '—' },
                      { label: '当前职位', value: c.current_title || '—' },
                      ...(detail.custom_fields || []).map((f: any) => ({ label: f.label, value: renderCustomValue(f, c.custom?.[f.key]) })),
                    ]} />
                  </Card>
                </Section>
              </div>
            )}
            {detailTab === 'apps' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {(detail.applications || []).length === 0 ? <EmptyState title="暂无应聘记录" desc="可在「招聘看板」中把该候选人添加到某个招聘需求。" /> : detail.applications.map((a: any) => (
                  <Card key={a.id} className="card-pad">
                    <div className="row-between wrap gap-4">
                      <div>
                        <div className="strong">{a.requisition_title || a.title || '—'}</div>
                        <div className="text-xs muted" style={{ marginTop: 4 }}>{a.req_no || ''}{a.org_name ? ` · ${a.org_name}` : ''} · 投递于 {fmtDate(a.applied_at || a.created_at)}</div>
                      </div>
                      <div className="row gap-4">
                        <Badge tone={(STAGE_MAP[a.stage] || {}).tone || 'gray'}>{a.status === 'rejected' && a.stage !== 'rejected' ? '已淘汰' : (STAGE_MAP[a.stage] || {}).label || a.stage}</Badge>
                        <Button size="sm" variant="ghost" icon={<ChevronRight size={14} />} onClick={() => { setDetailId(null); nav(`/recruiting/pipeline?application=${a.id}`); }}>查看进展</Button>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </>
        )}
      </Drawer>

      <Modal open={!!confirmDel} onClose={() => setConfirmDel(null)} title="删除候选人" width={440}
        footer={<><Button onClick={() => setConfirmDel(null)}>取消</Button><Button variant="danger" onClick={() => confirmDel && doDelete(confirmDel)}>确认删除</Button></>}>
        <p style={{ margin: 0, lineHeight: 1.7, color: 'var(--ink-2)' }}>确定删除候选人「{confirmDel?.name}」吗？仅没有应聘记录的候选人可以删除，删除后不可恢复。</p>
      </Modal>
    </div>
  );
}

export function CustomInput({ field, value, onChange }: { field: any; value: any; onChange: (v: any) => void }) {
  if (field.field_type === 'textarea') return <Textarea rows={3} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
  if (field.field_type === 'select') return <Select value={value ?? ''} onChange={(e) => onChange(e.target.value)}><option value="">请选择</option>{(field.options || []).map((o: string) => <option key={o} value={o}>{o}</option>)}</Select>;
  if (field.field_type === 'boolean') return <Select value={value === true ? 'true' : value === false ? 'false' : ''} onChange={(e) => onChange(e.target.value === '' ? null : e.target.value === 'true')}><option value="">未填写</option><option value="true">是</option><option value="false">否</option></Select>;
  if (field.field_type === 'number') return <Input type="number" value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} />;
  if (field.field_type === 'date') return <Input type="date" value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
  return <Input value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
}

export function cleanCustom(fields: any[], custom: Record<string, any>) {
  const out: Record<string, any> = {};
  for (const f of fields) {
    const v = custom[f.key];
    if (v === undefined || v === null || v === '') continue;
    out[f.key] = v;
  }
  return out;
}

export function renderCustomValue(field: any, v: any): any {
  if (v === undefined || v === null || v === '') return '—';
  if (field.field_type === 'boolean') return v === true || v === 'true' ? '是' : '否';
  return String(v);
}
