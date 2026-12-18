import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ShieldCheck, Users, SlidersHorizontal, ScrollText, Workflow, Plus, Pencil, Trash2, Search, Check, Lock, UserCog, KeyRound, History, ChevronDown, ChevronRight, ExternalLink,
} from 'lucide-react';
import { api, fmtDateTime, timeAgo } from '../api';
import { useAuth } from '../auth';
import {
  PageHeader, Button, Card, Badge, Modal, Field, Input, Select, Textarea, Spinner, ErrorState, EmptyState, Pagination, useToast, Avatar,
} from '../ui';
import { PERMISSION_GROUPS, ROLE_CODE_LABEL, EMP_STATUS } from '../constants';

const USER_PAGE = 10;
const AUDIT_PAGE = 15;
const DATA_SCOPES = [{ value: 'all', label: '全部数据' }, { value: 'org', label: '本部门及下级组织' }, { value: 'self', label: '仅本人' }];
const FIELD_TYPES: Record<string, string> = { text: '单行文本', textarea: '多行文本', number: '数字', date: '日期', select: '下拉选择', boolean: '是 / 否' };
const ENTITY_TYPES: Record<string, string> = { employee: '员工档案', candidate: '候选人档案', job_requisition: '招聘需求' };
const ACTION_TONE = (action: string): any => action.includes('delete') ? 'red' : action.includes('reject') ? 'red' : action.includes('approve') ? 'green' : action.includes('create') || action.includes('onboard') ? 'blue' : 'gray';

type SectionKey = 'roles' | 'users' | 'fields' | 'audit';

export default function Settings() {
  const toast = useToast();
  const nav = useNavigate();
  const { can, user: me, refreshProfile } = useAuth();
  const sections = useMemo(() => ([
    { key: 'roles' as SectionKey, label: '角色与权限', desc: '角色、数据范围与功能权限', icon: <ShieldCheck size={17} />, perm: 'role:read', show: can('role:read') },
    { key: 'users' as SectionKey, label: '账号管理', desc: '登录账号、角色分配与状态', icon: <Users size={17} />, perm: 'user:read', show: can('user:read') },
    { key: 'fields' as SectionKey, label: '自定义字段', desc: '扩展员工、候选人与需求表单', icon: <SlidersHorizontal size={17} />, perm: 'custom_field:read', show: can('custom_field:read') },
    { key: 'audit' as SectionKey, label: '操作审计', desc: '关键业务操作留痕查询', icon: <ScrollText size={17} />, perm: 'audit:read', show: can('audit:read') },
  ]), [can]);
  const [section, setSection] = useState<SectionKey>('roles');
  useEffect(() => {
    if (!sections.some((s) => s.key === section) && sections.length) setSection(sections[0].key);
  }, [sections, section]);

  /* ================= 角色 ================= */
  const [roles, setRoles] = useState<any[]>([]);
  const [rolesLoading, setRolesLoading] = useState(false);
  const [selRoleId, setSelRoleId] = useState<string | null>(null);
  const [roleEdit, setRoleEdit] = useState<{ mode: 'new' | 'edit'; name: string; description: string; data_scope: string; permissions: string[] } | null>(null);
  const [roleSaving, setRoleSaving] = useState(false);

  const loadRoles = useCallback(async () => {
    if (!can('role:read')) return;
    setRolesLoading(true);
    try {
      const r = await api('/api/roles');
      setRoles(r.items || []);
      setSelRoleId((prev) => prev || (r.items?.[0]?.id ?? null));
    } catch (e: any) { toast.error(e?.message || '加载角色失败'); } finally { setRolesLoading(false); }
  }, [can, toast]);
  useEffect(() => { loadRoles(); }, [loadRoles]);
  const selRole = roles.find((r) => r.id === selRoleId) || null;

  function startNewRole() { setRoleEdit({ mode: 'new', name: '', description: '', data_scope: 'all', permissions: ['dashboard:read'] }); }
  function startEditRole(r: any) {
    setRoleEdit({ mode: 'edit', name: r.name, description: r.description || '', data_scope: r.data_scope || 'all', permissions: r.permissions?.includes('*') ? PERMISSION_GROUPS.flatMap((g) => g.items.map((i) => i.code)) : [...(r.permissions || [])] });
  }
  function togglePerm(code: string) {
    setRoleEdit((p) => p ? { ...p, permissions: p.permissions.includes(code) ? p.permissions.filter((c) => c !== code) : [...p.permissions, code] } : p);
  }
  async function saveRole() {
    if (!roleEdit) return;
    if (!roleEdit.name.trim()) { toast.error('请填写角色名称'); return; }
    if (roleEdit.mode === 'edit' && selRole?.code === 'super_admin') { toast.error('系统管理员角色拥有全部权限，不可修改'); return; }
    setRoleSaving(true);
    try {
      // 角色说明在接口中是非空字符串（可省略），清空时提交空串而不是 null。
      const body = { name: roleEdit.name.trim(), description: roleEdit.description.trim(), data_scope: roleEdit.data_scope, permissions: roleEdit.permissions };
      if (roleEdit.mode === 'new') { const r = await api('/api/roles', { method: 'POST', body }); toast.success('角色已创建'); setRoleEdit(null); await loadRoles(); if (r?.id) setSelRoleId(r.id); }
      else if (selRole) { await api(`/api/roles/${selRole.id}`, { method: 'PATCH', body }); toast.success('角色权限已更新，相关账号重新登录后生效'); setRoleEdit(null); await loadRoles(); }
    } catch (e: any) { toast.error(e?.message || '保存失败'); } finally { setRoleSaving(false); }
  }
  async function deleteRole(r: any) {
    try { await api(`/api/roles/${r.id}`, { method: 'DELETE' }); toast.success('角色已删除'); setSelRoleId(null); await loadRoles(); }
    catch (e: any) { toast.error(e?.message || '删除失败'); }
  }

  /* ================= 账号 ================= */
  const [users, setUsers] = useState<any>({ items: [], total: 0 });
  const [usersLoading, setUsersLoading] = useState(false);
  const [uQ, setUQ] = useState('');
  const [uStatus, setUStatus] = useState('');
  const [uPage, setUPage] = useState(1);
  const [userOpen, setUserOpen] = useState(false);
  const [userEditing, setUserEditing] = useState<any>(null);
  const [userForm, setUserForm] = useState<any>({ name: '', email: '', title: '', phone: '', password: '', roleIds: [], employeeId: '', status: 'active' });
  const [userSaving, setUserSaving] = useState(false);
  const [emps, setEmps] = useState<any[]>([]);

  const loadUsers = useCallback(async () => {
    if (!can('user:read')) return;
    setUsersLoading(true);
    try { setUsers(await api('/api/users', { query: { q: uQ, status: uStatus, page: uPage, pageSize: USER_PAGE } })); }
    catch (e: any) { toast.error(e?.message || '加载账号失败'); } finally { setUsersLoading(false); }
  }, [can, uQ, uStatus, uPage, toast]);
  useEffect(() => { loadUsers(); }, [loadUsers]);
  useEffect(() => { setUPage(1); }, [uQ, uStatus]);
  useEffect(() => { const t = setTimeout(() => { if (can('user:read')) loadUsers(); }, 250); return () => clearTimeout(t); }, [uQ]); // eslint-disable-line react-hooks/exhaustive-deps

  async function openUserModal(u: any | null) {
    setUserEditing(u);
    setUserForm(u ? { name: u.name || '', email: u.email || '', title: u.title || '', phone: u.phone || '', password: '', roleIds: [...(u.role_ids || [])], employeeId: u.employee_id || '', status: u.status || 'active' }
      : { name: '', email: '', title: '', phone: '', password: '', roleIds: roles.find((r) => r.code === 'employee') ? [roles.find((r) => r.code === 'employee').id] : [], employeeId: '', status: 'active' });
    setUserOpen(true);
    if (!emps.length && can('employee:read')) {
      try { const r = await api('/api/employees', { query: { pageSize: 500 } }); setEmps((r.items || []).filter((e: any) => e.status !== 'terminated')); } catch {}
    }
  }
  function toggleUserRole(id: string) { setUserForm((p: any) => ({ ...p, roleIds: p.roleIds.includes(id) ? p.roleIds.filter((x: string) => x !== id) : [...p.roleIds, id] })); }
  async function saveUser() {
    if (!userForm.name.trim()) { toast.error('请填写姓名'); return; }
    if (!userEditing && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(userForm.email)) { toast.error('请填写有效的邮箱地址'); return; }
    if (!userForm.roleIds.length) { toast.error('请至少分配一个角色'); return; }
    if (userForm.password && userForm.password.length < 8) { toast.error('密码长度至少 8 位'); return; }
    const editingSelf = !!userEditing && userEditing.id === me?.id;
    setUserSaving(true);
    try {
      if (userEditing) {
        // 后端禁止修改自己的角色/状态；本人编辑只提交基础资料与可选的重置密码。
        const body: any = editingSelf
          ? { name: userForm.name.trim(), title: userForm.title || null, phone: userForm.phone || null, employeeId: userForm.employeeId || null }
          : { name: userForm.name.trim(), title: userForm.title || null, phone: userForm.phone || null, status: userForm.status, roleIds: userForm.roleIds, employeeId: userForm.employeeId || null };
        if (userForm.password) body.password = userForm.password;
        await api(`/api/users/${userEditing.id}`, { method: 'PATCH', body });
        toast.success('账号已更新' + (userForm.password ? '，密码已重置' : ''));
        if (userEditing.id === me?.id) refreshProfile();
      } else {
        const body: any = { name: userForm.name.trim(), email: userForm.email.trim(), title: userForm.title || null, phone: userForm.phone || null, roleIds: userForm.roleIds, employeeId: userForm.employeeId || null, status: userForm.status };
        if (userForm.password) body.password = userForm.password;
        await api('/api/users', { method: 'POST', body });
        toast.success('账号已创建');
      }
      setUserOpen(false); await Promise.all([loadUsers(), loadRoles()]);
    } catch (e: any) { toast.error(e?.message || '保存失败'); } finally { setUserSaving(false); }
  }

  /* ================= 自定义字段 ================= */
  const [fields, setFields] = useState<any[]>([]);
  const [fieldsLoading, setFieldsLoading] = useState(false);
  const [fieldTab, setFieldTab] = useState('employee');
  const [fieldOpen, setFieldOpen] = useState(false);
  const [fieldEditing, setFieldEditing] = useState<any>(null);
  const [fieldForm, setFieldForm] = useState<any>({ entity_type: 'employee', key: '', label: '', field_type: 'text', optionsText: '', required: false, sort_order: 0, is_active: true });
  const [fieldSaving, setFieldSaving] = useState(false);

  const loadFields = useCallback(async () => {
    if (!can('custom_field:read')) return;
    setFieldsLoading(true);
    try { const r = await api('/api/custom-fields'); setFields(r.items || []); }
    catch (e: any) { toast.error(e?.message || '加载自定义字段失败'); } finally { setFieldsLoading(false); }
  }, [can, toast]);
  useEffect(() => { loadFields(); }, [loadFields]);
  const fieldGroups = useMemo(() => {
    const m: Record<string, any[]> = { employee: [], candidate: [], job_requisition: [] };
    for (const f of fields) (m[f.entity_type] ||= []).push(f);
    for (const k of Object.keys(m)) m[k].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
    return m;
  }, [fields]);
  function openFieldCreate() { setFieldEditing(null); setFieldForm({ entity_type: fieldTab, key: '', label: '', field_type: 'text', optionsText: '', required: false, sort_order: (fieldGroups[fieldTab]?.length || 0) + 1, is_active: true }); setFieldOpen(true); }
  function openFieldEdit(f: any) { setFieldEditing(f); setFieldForm({ entity_type: f.entity_type, key: f.key, label: f.label, field_type: f.field_type, optionsText: (f.options || []).join('，'), required: !!f.required, sort_order: f.sort_order ?? 0, is_active: f.is_active !== false }); setFieldOpen(true); }
  async function saveField() {
    if (!fieldEditing && !/^[a-z][a-z0-9_]{1,30}$/.test(fieldForm.key)) { toast.error('字段标识需为小写字母开头，2-31 位小写字母、数字或下划线'); return; }
    if (!fieldForm.label.trim()) { toast.error('请填写字段名称'); return; }
    const options = fieldForm.field_type === 'select' ? fieldForm.optionsText.split(/[，,、\n]/).map((s: string) => s.trim()).filter(Boolean) : [];
    if (fieldForm.field_type === 'select' && options.length < 1) { toast.error('下拉选择类型至少需要一个选项'); return; }
    setFieldSaving(true);
    try {
      if (fieldEditing) { await api(`/api/custom-fields/${fieldEditing.id}`, { method: 'PATCH', body: { label: fieldForm.label.trim(), options, required: fieldForm.required, sort_order: Number(fieldForm.sort_order) || 0, is_active: fieldForm.is_active } }); toast.success('字段已更新'); }
      else { await api('/api/custom-fields', { method: 'POST', body: { entity_type: fieldForm.entity_type, key: fieldForm.key, label: fieldForm.label.trim(), field_type: fieldForm.field_type, options, required: fieldForm.required, sort_order: Number(fieldForm.sort_order) || 0, is_active: fieldForm.is_active } }); toast.success('字段已添加'); }
      setFieldOpen(false); await loadFields();
    } catch (e: any) { toast.error(e?.message || '保存失败'); } finally { setFieldSaving(false); }
  }
  async function toggleFieldActive(f: any) {
    try { await api(`/api/custom-fields/${f.id}`, { method: 'PATCH', body: { is_active: !f.is_active } }); toast.success(f.is_active ? '字段已停用（历史数据保留）' : '字段已启用'); await loadFields(); }
    catch (e: any) { toast.error(e?.message || '操作失败'); }
  }
  async function deleteField(f: any) {
    try { await api(`/api/custom-fields/${f.id}`, { method: 'DELETE' }); toast.success('字段已删除'); await loadFields(); }
    catch (e: any) { toast.error(e?.message || '删除失败'); }
  }

  /* ================= 审计 ================= */
  const [audit, setAudit] = useState<any>({ items: [], total: 0 });
  const [auditLoading, setAuditLoading] = useState(false);
  const [aQ, setAQ] = useState('');
  const [aEntity, setAEntity] = useState('');
  const [aFrom, setAFrom] = useState('');
  const [aTo, setATo] = useState('');
  const [aPage, setAPage] = useState(1);
  const [aOpen, setAOpen] = useState<number | null>(null);
  const loadAudit = useCallback(async () => {
    if (!can('audit:read')) return;
    setAuditLoading(true);
    try { setAudit(await api('/api/audit-logs', { query: { q: aQ, entityType: aEntity, from: aFrom || '', to: aTo || '', page: aPage, pageSize: AUDIT_PAGE } })); }
    catch (e: any) { toast.error(e?.message || '加载审计日志失败'); } finally { setAuditLoading(false); }
  }, [can, aQ, aEntity, aFrom, aTo, aPage, toast]);
  useEffect(() => { if (section === 'audit') loadAudit(); }, [section, loadAudit]);
  useEffect(() => { setAPage(1); }, [aQ, aEntity, aFrom, aTo]);
  useEffect(() => { const t = setTimeout(() => { if (section === 'audit') loadAudit(); }, 250); return () => clearTimeout(t); }, [aQ]); // eslint-disable-line react-hooks/exhaustive-deps

  const [confirm, setConfirm] = useState<{ title: string; desc: string; danger?: boolean; okText?: string; onOk: () => Promise<void> } | null>(null);

  return (
    <div className="page">
      <PageHeader eyebrow="SYSTEM SETTINGS" title="系统设置" desc="配置角色权限、登录账号、业务自定义字段，并查询全量操作审计日志。" />
      <div className="settings-grid">
        <Card className="settings-nav">
          {sections.map((s) => (
            <button key={s.key} type="button" className={`settings-nav-item ${section === s.key ? 'active' : ''}`} onClick={() => setSection(s.key)}>
              <span className="settings-nav-ico">{s.icon}</span>
              <span><span className="settings-nav-label">{s.label}</span><span className="settings-nav-desc">{s.desc}</span></span>
            </button>
          ))}
          {can('workflow:read') && (
            <button type="button" className="settings-nav-item" onClick={() => nav('/approvals?tab=defs')}>
              <span className="settings-nav-ico"><Workflow size={17} /></span>
              <span><span className="settings-nav-label">审批流程</span><span className="settings-nav-desc">在审批中心配置多级审批流</span></span>
            </button>
          )}
        </Card>

        <div style={{ minWidth: 0 }}>
          {/* ============ 角色与权限 ============ */}
          {section === 'roles' && (
            <div className="role-layout">
              <Card className="card-pad">
                <div className="row-between" style={{ marginBottom: 10 }}>
                  <div><div className="strong">角色列表</div><div className="text-xs muted" style={{ marginTop: 2 }}>共 {roles.length} 个角色</div></div>
                  {can('role:write') && <Button size="sm" variant="primary" icon={<Plus size={13} />} onClick={startNewRole}>新建角色</Button>}
                </div>
                {rolesLoading ? <Spinner /> : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {roles.map((r) => (
                      <button key={r.id} type="button" className={`role-item ${selRoleId === r.id ? 'active' : ''}`} onClick={() => { setSelRoleId(r.id); setRoleEdit(null); }}>
                        <div className="row-between"><span className="strong text-sm">{r.name}</span>{r.is_system && <Lock size={12} className="faint" />}</div>
                        <div className="text-xs muted" style={{ marginTop: 3 }}>{r.user_count} 人 · {DATA_SCOPES.find((d) => d.value === r.data_scope)?.label || r.data_scope}</div>
                      </button>
                    ))}
                  </div>
                )}
              </Card>

              <Card className="card-pad">
                {selRole && !roleEdit && (
                  <>
                    <div className="row-between wrap gap-4">
                      <div>
                        <div className="row gap-4 wrap"><span style={{ fontSize: 17, fontWeight: 700 }}>{selRole.name}</span>{selRole.is_system ? <Badge tone="indigo"><Lock size={11} /> 系统内置</Badge> : <Badge tone="gray">自定义角色</Badge>}<Badge tone="blue">{DATA_SCOPES.find((d) => d.value === selRole.data_scope)?.label || selRole.data_scope}</Badge></div>
                        <div className="text-xs mono muted" style={{ marginTop: 3 }}>{selRole.code}</div>
                        {selRole.description && <p className="text-sm muted" style={{ margin: '8px 0 0' }}>{selRole.description}</p>}
                      </div>
                      {can('role:write') && selRole.code !== 'super_admin' && (
                        <div className="row gap-4">
                          {!selRole.is_system && <Button size="sm" variant="ghost" icon={<Trash2 size={13} />} disabled={(selRole.user_count || 0) > 0} onClick={() => setConfirm({ title: '删除角色', desc: `确认删除角色「${selRole.name}」？删除后不可恢复。`, danger: true, okText: '确认删除', onOk: () => deleteRole(selRole) })}>删除</Button>}
                          <Button size="sm" variant="primary" icon={<Pencil size={13} />} onClick={() => startEditRole(selRole)}>编辑权限</Button>
                        </div>
                      )}
                    </div>
                    <div className="row gap-4 wrap text-xs muted" style={{ margin: '12px 0 14px' }}><span><Users size={12} style={{ verticalAlign: -1 }} /> 已分配给 {selRole.user_count} 个账号</span>{selRole.code === 'super_admin' && <span>· 拥有全部权限（*），不可修改</span>}{selRole.is_system && selRole.code !== 'super_admin' && <span>· 内置角色不可删除，权限可按需调整</span>}</div>
                    {selRole.permissions?.includes('*') ? (
                      <div className="note-box indigo" style={{ marginBottom: 12 }}><ShieldCheck size={15} style={{ verticalAlign: -2 }} /> 系统管理员拥有全部功能权限与全部数据范围，可管理账号、角色与所有业务数据。</div>
                    ) : null}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                      {PERMISSION_GROUPS.map((g) => {
                        const owned = selRole.permissions?.includes('*') ? g.items.map((i) => i.code) : (selRole.permissions || []);
                        return (
                          <div key={g.title}>
                            <div className="text-xs strong muted" style={{ marginBottom: 6, letterSpacing: '.04em' }}>{g.title}</div>
                            <div className="perm-grid">
                              {g.items.map((it) => {
                                const on = owned.includes(it.code);
                                return <div key={it.code} className={`perm-check ${on ? 'on' : ''}`}><span className={`perm-box ${on ? 'on' : ''}`}>{on && <Check size={12} strokeWidth={3} />}</span><span>{it.label}</span></div>;
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
                {selRole && roleEdit && (
                  <>
                    <div className="row-between" style={{ marginBottom: 12 }}>
                      <div style={{ fontSize: 16, fontWeight: 700 }}>{roleEdit.mode === 'new' ? '新建角色' : `编辑角色 · ${selRole.name}`}</div>
                      <div className="row gap-4"><Button size="sm" onClick={() => setRoleEdit(null)}>取消</Button><Button size="sm" variant="primary" loading={roleSaving} onClick={saveRole}>保存</Button></div>
                    </div>
                    <div className="form-grid">
                      <Field label="角色名称" required><Input value={roleEdit.name} onChange={(e) => setRoleEdit({ ...roleEdit, name: e.target.value })} placeholder="如：招聘实习生" /></Field>
                      <Field label="数据范围" required><Select value={roleEdit.data_scope} onChange={(e) => setRoleEdit({ ...roleEdit, data_scope: e.target.value })}>{DATA_SCOPES.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}</Select></Field>
                      <Field label="角色说明" className="col-span-2"><Textarea rows={2} value={roleEdit.description} onChange={(e) => setRoleEdit({ ...roleEdit, description: e.target.value })} /></Field>
                    </div>
                    <div className="row-between" style={{ margin: '12px 0 8px' }}>
                      <div className="text-xs strong muted">功能权限（已选 {roleEdit.permissions.length} 项）</div>
                      <div className="row gap-4"><button type="button" className="link-btn" onClick={() => setRoleEdit({ ...roleEdit, permissions: PERMISSION_GROUPS.flatMap((g) => g.items.map((i) => i.code)) })}>全选</button><button type="button" className="link-btn" onClick={() => setRoleEdit({ ...roleEdit, permissions: [] })}>清空</button></div>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      {PERMISSION_GROUPS.map((g) => (
                        <div key={g.title}>
                          <div className="text-xs strong muted" style={{ marginBottom: 6 }}>{g.title}</div>
                          <div className="perm-grid">
                            {g.items.map((it) => {
                              const on = roleEdit.permissions.includes(it.code);
                              return <button type="button" key={it.code} className={`perm-check ${on ? 'on' : ''}`} onClick={() => togglePerm(it.code)}><span className={`perm-box ${on ? 'on' : ''}`}>{on && <Check size={12} strokeWidth={3} />}</span><span>{it.label}</span></button>;
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
                {!selRole && !rolesLoading && <EmptyState title="请选择或新建角色" icon={<ShieldCheck size={26} />} action={can('role:write') ? <Button variant="primary" icon={<Plus size={14} />} onClick={startNewRole}>新建角色</Button> : undefined} />}
                {rolesLoading && <Spinner />}
              </Card>
            </div>
          )}

          {/* ============ 账号管理 ============ */}
          {section === 'users' && (
            <>
              <div className="filters" style={{ marginTop: 0 }}>
                <div className="search-box"><Search size={15} /><Input placeholder="搜索姓名、邮箱、职位…" value={uQ} onChange={(e) => setUQ(e.target.value)} /></div>
                <Select value={uStatus} onChange={(e) => setUStatus(e.target.value)} style={{ width: 140 }}><option value="">全部状态</option><option value="active">启用</option><option value="disabled">已停用</option></Select>
                {can('user:write') && <Button variant="primary" icon={<Plus size={15} />} onClick={() => openUserModal(null)}>新建账号</Button>}
              </div>
              <Card>
                {usersLoading ? <Spinner label="加载账号…" /> : users.items.length === 0 ? <EmptyState title="暂无账号" desc="换个筛选条件，或新建一个登录账号。" icon={<Users size={26} />} /> : (
                  <>
                    <div className="table-wrap"><table className="table">
                      <thead><tr><th>用户</th><th>职位</th><th>角色</th><th>关联员工</th><th>状态</th><th>最近登录</th><th></th></tr></thead>
                      <tbody>
                        {users.items.map((u: any) => (
                          <tr key={u.id}>
                            <td><div className="user-cell"><Avatar name={u.name} size={34} /><div><div className="cell-main">{u.name}{u.id === me?.id && <span className="tag" style={{ marginLeft: 6, fontSize: 11 }}>我</span>}</div><div className="cell-sub">{u.email}</div></div></div></td>
                            <td className="text-sm">{u.title || '—'}</td>
                            <td><div className="row gap-4 wrap">{(u.role_ids || []).map((rid: string) => { const r = roles.find((x) => x.id === rid); return <Badge key={rid} tone="indigo">{r?.name || rid}</Badge>; })}</div></td>
                            <td className="text-sm">{u.employee_no ? <span className="mono">{u.employee_no}</span> : <span className="muted">未关联</span>}</td>
                            <td><Badge tone={u.status === 'active' ? 'green' : 'gray'} dot>{u.status === 'active' ? '启用' : '已停用'}</Badge></td>
                            <td className="text-sm">{u.last_login_at ? timeAgo(u.last_login_at) : <span className="muted">从未登录</span>}</td>
                            <td>{can('user:write') && <Button size="sm" variant="ghost" icon={<Pencil size={13} />} onClick={() => openUserModal(u)}>编辑</Button>}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table></div>
                    <div style={{ padding: '0 16px 12px' }}><Pagination page={users.page || uPage} pageSize={USER_PAGE} total={users.total || 0} onChange={setUPage} /></div>
                  </>
                )}
              </Card>
            </>
          )}

          {/* ============ 自定义字段 ============ */}
          {section === 'fields' && (
            <>
              <div className="row-between wrap gap-4" style={{ marginBottom: 12 }}>
                <div className="row gap-4 wrap">
                  {Object.entries(ENTITY_TYPES).map(([k, v]) => (
                    <button key={k} type="button" className={`seg-btn ${fieldTab === k ? 'active' : ''}`} onClick={() => setFieldTab(k)}>{v} <span className="seg-count">{fieldGroups[k]?.length || 0}</span></button>
                  ))}
                </div>
                {can('custom_field:write') && <Button variant="primary" icon={<Plus size={15} />} onClick={openFieldCreate}>添加字段</Button>}
              </div>
              <Card>
                {fieldsLoading ? <Spinner label="加载自定义字段…" /> : (fieldGroups[fieldTab] || []).length === 0 ? <EmptyState title={`${ENTITY_TYPES[fieldTab]}暂无自定义字段`} desc="添加自定义字段后，将在对应表单、详情页与导入模板中自动出现。" icon={<SlidersHorizontal size={26} />} action={can('custom_field:write') ? <Button variant="primary" icon={<Plus size={14} />} onClick={openFieldCreate}>添加字段</Button> : undefined} /> : (
                  <div className="table-wrap"><table className="table">
                    <thead><tr><th>字段名称</th><th>字段标识</th><th>类型</th><th>选项</th><th>必填</th><th>排序</th><th>状态</th><th></th></tr></thead>
                    <tbody>
                      {(fieldGroups[fieldTab] || []).map((f: any) => (
                        <tr key={f.id}>
                          <td><div className="cell-main strong">{f.label}</div></td>
                          <td><span className="mono text-sm">{f.key}</span></td>
                          <td><Badge tone="gray">{FIELD_TYPES[f.field_type] || f.field_type}</Badge></td>
                          <td className="text-sm" style={{ maxWidth: 240 }}>{f.field_type === 'select' ? (f.options || []).join(' / ') : <span className="muted">—</span>}</td>
                          <td>{f.required ? <Badge tone="amber">必填</Badge> : <span className="muted text-sm">选填</span>}</td>
                          <td className="text-sm">{f.sort_order}</td>
                          <td>{f.is_active ? <Badge tone="green" dot>启用</Badge> : <Badge tone="gray" dot>已停用</Badge>}</td>
                          <td>{can('custom_field:write') && <div className="row gap-4" style={{ justifyContent: 'flex-end' }}>
                            <Button size="sm" variant="ghost" onClick={() => toggleFieldActive(f)}>{f.is_active ? '停用' : '启用'}</Button>
                            <Button size="sm" variant="ghost" icon={<Pencil size={13} />} onClick={() => openFieldEdit(f)}>编辑</Button>
                            <Button size="sm" variant="ghost" icon={<Trash2 size={13} />} onClick={() => setConfirm({ title: '删除自定义字段', desc: `确认删除字段「${f.label}」（${f.key}）？已填写的历史数据将不再展示，且不可恢复。如仅需停用，请点击「停用」。`, danger: true, okText: '确认删除', onOk: () => deleteField(f) })} />
                          </div>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table></div>
                )}
              </Card>
              <div className="note-box blue" style={{ marginTop: 12 }}><SlidersHorizontal size={15} style={{ verticalAlign: -2 }} /> 自定义字段会动态出现在：员工档案、候选人档案、招聘需求的新建/编辑表单与详情页；停用后历史数据保留但不再展示在新表单中。</div>
            </>
          )}

          {/* ============ 操作审计 ============ */}
          {section === 'audit' && (
            <>
              <div className="filters" style={{ marginTop: 0 }}>
                <div className="search-box"><Search size={15} /><Input placeholder="搜索操作人、摘要、动作…" value={aQ} onChange={(e) => setAQ(e.target.value)} /></div>
                <Select value={aEntity} onChange={(e) => setAEntity(e.target.value)} style={{ width: 150 }}>
                  <option value="">全部对象类型</option><option value="requisition">招聘需求</option><option value="offer">Offer</option><option value="application">应聘申请</option><option value="candidate">候选人</option><option value="employee">员工</option><option value="onboarding_case">入职流程</option><option value="user">账号</option><option value="role">角色</option><option value="workflow_definition">流程定义</option><option value="custom_field">自定义字段</option>
                </Select>
                <Input type="date" value={aFrom} onChange={(e) => setAFrom(e.target.value)} style={{ width: 150 }} title="开始日期" />
                <span className="muted text-sm">至</span>
                <Input type="date" value={aTo} onChange={(e) => setATo(e.target.value)} style={{ width: 150 }} title="结束日期" />
                {(aQ || aEntity || aFrom || aTo) && <Button size="sm" variant="ghost" onClick={() => { setAQ(''); setAEntity(''); setAFrom(''); setATo(''); }}>清空筛选</Button>}
              </div>
              <Card>
                {auditLoading ? <Spinner label="加载审计日志…" /> : audit.items.length === 0 ? <EmptyState title="暂无审计日志" desc="调整筛选条件后再试。" icon={<ScrollText size={26} />} /> : (
                  <>
                    <div className="table-wrap"><table className="table">
                      <thead><tr><th style={{ width: 34 }}></th><th>时间</th><th>操作人</th><th>动作</th><th>摘要</th><th>对象</th></tr></thead>
                      <tbody>
                        {audit.items.map((a: any) => {
                          const open = aOpen === a.id; const hasDetail = a.detail && typeof a.detail === 'object' && Object.keys(a.detail).length > 0;
                          return (
                            <>
                              <tr key={a.id} className={hasDetail ? 'clickable' : ''} onClick={() => hasDetail && setAOpen(open ? null : a.id)}>
                                <td>{hasDetail ? (open ? <ChevronDown size={14} className="muted" /> : <ChevronRight size={14} className="muted" />) : null}</td>
                                <td className="text-sm" style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(a.created_at)}</td>
                                <td><div className="cell-main">{a.actor_name || '系统'}</div></td>
                                <td><Badge tone={ACTION_TONE(a.action || '')}>{a.action}</Badge></td>
                                <td className="text-sm" style={{ maxWidth: 380 }}>{a.summary}</td>
                                <td className="text-xs muted">{a.entity_type || '—'}</td>
                              </tr>
                              {open && hasDetail && (
                                <tr key={`${a.id}-d`}><td></td><td colSpan={5}><pre className="audit-detail">{JSON.stringify(a.detail, null, 2)}</pre></td></tr>
                              )}
                            </>
                          );
                        })}
                      </tbody>
                    </table></div>
                    <div style={{ padding: '0 16px 12px' }}><Pagination page={audit.page || aPage} pageSize={AUDIT_PAGE} total={audit.total || 0} onChange={setAPage} /></div>
                  </>
                )}
              </Card>
              <div className="text-xs muted" style={{ marginTop: 10 }}>审计日志不可修改、不可删除，覆盖登录、员工异动、招聘、Offer、入职、审批、账号与配置等关键操作。</div>
            </>
          )}
        </div>
      </div>

      {/* 账号弹窗 */}
      <Modal open={userOpen} onClose={() => !userSaving && setUserOpen(false)} title={userEditing ? `编辑账号 · ${userEditing.name}` : '新建账号'} subtitle={userEditing ? userEditing.email : '创建后可立即登录系统，密码留空则使用默认初始密码 Beichen@2026'} width={640}
        footer={<><Button onClick={() => setUserOpen(false)} disabled={userSaving}>取消</Button><Button variant="primary" loading={userSaving} onClick={saveUser}>{userEditing ? '保存修改' : '创建账号'}</Button></>}>
        <div className="form-grid">
          <Field label="姓名" required><Input value={userForm.name} onChange={(e) => setUserForm({ ...userForm, name: e.target.value })} /></Field>
          <Field label="登录邮箱" required hint={userEditing ? '登录邮箱不可修改' : '作为登录账号，需唯一'}><Input type="email" value={userForm.email} onChange={(e) => setUserForm({ ...userForm, email: e.target.value })} disabled={!!userEditing} placeholder="name@beichen.demo" /></Field>
          <Field label="职位"><Input value={userForm.title} onChange={(e) => setUserForm({ ...userForm, title: e.target.value })} placeholder="如：招聘专员" /></Field>
          <Field label="手机号"><Input value={userForm.phone} onChange={(e) => setUserForm({ ...userForm, phone: e.target.value })} /></Field>
          <Field label={userEditing ? '重置密码（留空则不修改）' : '初始密码（留空则用默认密码）'} hint="至少 8 位；修改密码后该账号需重新登录" className="col-span-2">
            <div className="input-icon-wrap"><KeyRound size={14} /><Input type="text" value={userForm.password} onChange={(e) => setUserForm({ ...userForm, password: e.target.value })} placeholder={userEditing ? '不修改请留空' : '默认 Beichen@2026'} autoComplete="new-password" /></div>
          </Field>
          <Field label="账号状态">
            <Select value={userForm.status} onChange={(e) => setUserForm({ ...userForm, status: e.target.value })} disabled={userEditing?.id === me?.id}><option value="active">启用</option><option value="disabled">停用（禁止登录）</option></Select>
          </Field>
          <Field label="关联员工档案" hint="关联后该账号可查看本人员工档案，并可作为用人经理发起审批">
            <Select value={userForm.employeeId} onChange={(e) => setUserForm({ ...userForm, employeeId: e.target.value })}>
              <option value="">不关联</option>
              {emps.map((e: any) => <option key={e.id} value={e.id}>{e.name} · {e.employee_no} · {e.org_name || ''}</option>)}
              {userEditing?.employee_id && !emps.some((e: any) => e.id === userEditing.employee_id) && <option value={userEditing.employee_id}>{userEditing.employee_no}（当前关联）</option>}
            </Select>
          </Field>
          <Field label="分配角色" required className="col-span-2" hint="可多选；权限为各角色权限的并集，数据范围取最大值">
            <div className="role-check-grid">
              {roles.map((r) => {
                const on = userForm.roleIds.includes(r.id);
                const locked = !!userEditing && userEditing.id === me?.id;
                return (
                  <button type="button" key={r.id} className={`role-check ${on ? 'on' : ''}`} disabled={locked} title={locked ? '不能修改自己的角色' : undefined} onClick={() => !locked && toggleUserRole(r.id)}>
                    <span className={`perm-box ${on ? 'on' : ''}`}>{on && <Check size={12} strokeWidth={3} />}</span>
                    <span><span className="strong text-sm">{r.name}</span><span className="text-xs muted" style={{ display: 'block', marginTop: 1 }}>{r.description || r.code}</span></span>
                  </button>
                );
              })}
              {roles.length === 0 && <div className="text-sm muted">暂无可分配角色（需要 role:read 权限）</div>}
            </div>
          </Field>
        </div>
        {userEditing?.id === me?.id && <div className="note-box amber" style={{ marginTop: 10 }}>正在编辑当前登录账号：不可停用自己或修改自己的角色；修改姓名/职位后需刷新页面生效。</div>}
      </Modal>

      {/* 自定义字段弹窗 */}
      <Modal open={fieldOpen} onClose={() => !fieldSaving && setFieldOpen(false)} title={fieldEditing ? `编辑字段 · ${fieldEditing.label}` : '添加自定义字段'} width={620}
        footer={<><Button onClick={() => setFieldOpen(false)} disabled={fieldSaving}>取消</Button><Button variant="primary" loading={fieldSaving} onClick={saveField}>{fieldEditing ? '保存修改' : '添加字段'}</Button></>}>
        <div className="form-grid">
          <Field label="适用对象" required hint={fieldEditing ? '适用对象与字段标识创建后不可修改' : '选择该字段出现的业务表单'}>
            <Select value={fieldForm.entity_type} onChange={(e) => setFieldForm({ ...fieldForm, entity_type: e.target.value })} disabled={!!fieldEditing}>{Object.entries(ENTITY_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
          </Field>
          <Field label="字段标识（Key）" required hint={fieldEditing ? '不可修改' : '小写字母开头，如 portfolio_url'}>
            <Input value={fieldForm.key} onChange={(e) => setFieldForm({ ...fieldForm, key: e.target.value })} disabled={!!fieldEditing} placeholder="如：emergency_contact" />
          </Field>
          <Field label="字段名称" required><Input value={fieldForm.label} onChange={(e) => setFieldForm({ ...fieldForm, label: e.target.value })} placeholder="如：紧急联系人" /></Field>
          <Field label="字段类型" required hint={fieldEditing ? '字段类型创建后不可修改' : undefined}>
            <Select value={fieldForm.field_type} onChange={(e) => setFieldForm({ ...fieldForm, field_type: e.target.value })} disabled={!!fieldEditing}>{Object.entries(FIELD_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
          </Field>
          {fieldForm.field_type === 'select' && (
            <Field label="下拉选项" required className="col-span-2" hint="用逗号、顿号或换行分隔，如：男，女，其他"><Textarea rows={2} value={fieldForm.optionsText} onChange={(e) => setFieldForm({ ...fieldForm, optionsText: e.target.value })} /></Field>
          )}
          <Field label="排序值" hint="数字越小越靠前"><Input type="number" value={fieldForm.sort_order} onChange={(e) => setFieldForm({ ...fieldForm, sort_order: e.target.value })} /></Field>
          <Field label="其他设置">
            <div className="row gap-4 wrap" style={{ paddingTop: 8 }}>
              <label className="row gap-4 text-sm" style={{ cursor: 'pointer' }}><input type="checkbox" checked={!!fieldForm.required} onChange={(e) => setFieldForm({ ...fieldForm, required: e.target.checked })} /> 必填字段</label>
              <label className="row gap-4 text-sm" style={{ cursor: 'pointer' }}><input type="checkbox" checked={!!fieldForm.is_active} onChange={(e) => setFieldForm({ ...fieldForm, is_active: e.target.checked })} /> 启用</label>
            </div>
          </Field>
        </div>
        <div className="note-box blue" style={{ marginTop: 10 }}>修改字段名称、选项或必填属性会立即反映到对应业务表单；字段标识用于数据存储，创建后不可修改。</div>
      </Modal>

      <Modal open={!!confirm} onClose={() => setConfirm(null)} title={confirm?.title} width={460}
        footer={<><Button onClick={() => setConfirm(null)}>取消</Button><Button variant={confirm?.danger ? 'danger' : 'primary'} onClick={async () => { const c = confirm; if (!c) return; setConfirm(null); await c.onOk(); }}>{confirm?.okText || '确认'}</Button></>}>
        <p style={{ margin: 0, lineHeight: 1.7, color: 'var(--ink-2)' }}>{confirm?.desc}</p>
      </Modal>
    </div>
  );
}
