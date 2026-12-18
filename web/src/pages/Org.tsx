import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Building2, ChevronRight, ChevronDown, Plus, Pencil, Trash2, Users, Layers, FolderOpen, Briefcase,
  ArrowUpRight, Clock, GitBranch, UserRound,
} from 'lucide-react';
import { api, fmtDate, cn } from '../api';
import { useAuth } from '../auth';
import { Avatar, Badge, Button, Card, Desc, EmptyState, ErrorState, Field, IconButton, Input, Modal, PageHeader, Select, Spinner, Tabs, Textarea, useToast } from '../ui';
import { UNIT_TYPE } from '../constants';

const TYPE_TONE: Record<string, any> = { company: 'indigo', division: 'purple', department: 'blue', team: 'teal' };

function TreeNode({ node, depth, expanded, toggle, selectedId, onSelect }: any) {
  const hasKids = node.children && node.children.length > 0;
  const open = expanded.has(node.id);
  const Icon = node.type === 'company' || node.type === 'division' ? Building2 : node.type === 'department' ? FolderOpen : Users;
  return (
    <>
      <div className={cn('tree-node', selectedId === node.id && 'selected')} style={{ paddingLeft: 8 + depth * 16 }} onClick={() => onSelect(node.id)}>
        {hasKids ? (
          <span className="tree-caret" onClick={(e) => { e.stopPropagation(); toggle(node.id); }}>{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</span>
        ) : <span className="tree-caret-spacer" />}
        <Icon size={15} className="tree-ico" />
        <span className="tree-name">{node.name}</span>
        <span className="tree-count">{node.total_headcount ?? 0}</span>
      </div>
      {hasKids && open && node.children.map((c: any) => <TreeNode key={c.id} node={c} depth={depth + 1} expanded={expanded} toggle={toggle} selectedId={selectedId} onSelect={onSelect} />)}
    </>
  );
}

export default function Org() {
  const { can } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [tab, setTab] = useState('org');
  const [tree, setTree] = useState<any[]>([]);
  const [units, setUnits] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailRefresh, setDetailRefresh] = useState(0);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [employees, setEmployees] = useState<any[]>([]);
  const [unitModal, setUnitModal] = useState<{ mode: 'create' | 'edit'; parentId?: string | null; unit?: any } | null>(null);
  const [positions, setPositions] = useState<any[]>([]);
  const [posLoading, setPosLoading] = useState(false);
  const [posModal, setPosModal] = useState<{ mode: 'create' | 'edit'; item?: any } | null>(null);

  const loadTree = useCallback(async (keepId?: string | null) => {
    try {
      const r = await api('/api/org/tree');
      setTree(r.tree || []);
      setUnits(r.units || []);
      const ids = new Set<string>();
      const walk = (nodes: any[]) => nodes.forEach((n) => { if (n.children?.length) { ids.add(n.id); walk(n.children); } });
      walk(r.tree || []);
      setExpanded(ids);
      const target = keepId !== undefined ? (keepId ?? r.tree?.[0]?.id ?? null) : (selectedId ?? r.tree?.[0]?.id ?? null);
      setSelectedId(target);
      setError('');
    } catch (e: any) { setError(e?.message || '加载组织架构失败'); } finally { setLoading(false); }
  }, [selectedId]);

  useEffect(() => { loadTree(null); /* eslint-disable-next-line */ }, []);
  useEffect(() => {
    if (!selectedId) { setDetail(null); return; }
    setDetailLoading(true);
    api(`/api/org/units/${selectedId}`).then(setDetail).catch((e) => toast.error(e?.message || '加载部门详情失败')).finally(() => setDetailLoading(false));
  }, [selectedId, detailRefresh]);
  useEffect(() => {
    if (can('employee:read')) api('/api/employees', { query: { pageSize: 500 } }).then((r) => setEmployees(r.items || [])).catch(() => {});
  }, [can]);
  const loadPositions = useCallback(() => {
    setPosLoading(true);
    api('/api/positions').then((r) => setPositions(r.items || [])).catch((e) => toast.error(e?.message || '加载职位失败')).finally(() => setPosLoading(false));
  }, []);
  useEffect(() => { if (tab === 'positions') loadPositions(); }, [tab, loadPositions]);

  function toggle(id: string) {
    setExpanded((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }
  const unit = detail?.unit;
  const leader = employees.find((e) => e.id === unit?.leader_id);
  const children: any[] = detail?.children || [];
  const history: any[] = detail?.history || [];

  const parentOptions = useMemo(() => units.filter((u) => u.id !== unitModal?.unit?.id), [units, unitModal]);

  async function deleteUnit() {
    if (!unit) return;
    if (!window.confirm(`确认删除组织「${unit.name}」？仅在没有下级、员工和引用时可以删除。`)) return;
    try {
      await api(`/api/org/units/${unit.id}`, { method: 'DELETE' });
      toast.success('组织已删除');
      setSelectedId(null);
      loadTree(null);
    } catch (e: any) { toast.error(e?.message || '删除失败'); }
  }
  async function deletePosition(p: any) {
    if (!window.confirm(`确认删除职位「${p.name}」？仅在没有员工和需求引用时可以删除。`)) return;
    try {
      await api(`/api/positions/${p.id}`, { method: 'DELETE' });
      toast.success('职位已删除'); loadPositions();
    } catch (e: any) { toast.error(e?.message || '删除失败'); }
  }

  return (
    <div className="page">
      <PageHeader
        title="组织架构" desc="维护公司、事业群、部门与团队层级，清晰掌握每个组织单元的人员与负责人。"
        actions={tab === 'org' ? (
          can('org:write') ? <Button variant="primary" icon={<Plus size={16} />} onClick={() => setUnitModal({ mode: 'create', parentId: selectedId })}>新建组织单元</Button> : undefined
        ) : (
          can('position:write') ? <Button variant="primary" icon={<Plus size={16} />} onClick={() => setPosModal({ mode: 'create' })}>新建职位</Button> : undefined
        )}
      />
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'org', label: '组织架构', icon: <GitBranch size={15} /> },
        { key: 'positions', label: '职位体系', icon: <Briefcase size={15} /> },
      ]} />

      {tab === 'org' && (loading ? <Spinner label="正在加载组织架构…" /> : error ? <ErrorState message={error} onRetry={() => loadTree(null)} /> : (
        <div className="org-layout">
          <Card className="org-tree">
            <div className="row-between" style={{ padding: '4px 10px 10px' }}>
              <span className="text-xs muted">组织树 · {units.length} 个单元</span>
              <button className="btn btn-link btn-sm" onClick={() => { const s = new Set<string>(); units.forEach((u) => s.add(u.id)); setExpanded(s); }}>展开全部</button>
            </div>
            {tree.length === 0 ? <EmptyState title="暂无组织数据" /> : tree.map((n) => <TreeNode key={n.id} node={n} depth={0} expanded={expanded} toggle={toggle} selectedId={selectedId} onSelect={setSelectedId} />)}
          </Card>

          <div>
            {detailLoading && !detail ? <Card className="card-pad"><Spinner /></Card> : !unit ? <Card><EmptyState title="请选择左侧组织单元" /></Card> : (
              <>
                <Card className="card-pad" style={{ marginBottom: 16 }}>
                  <div className="unit-head">
                    <div className="row gap-16" style={{ alignItems: 'flex-start' }}>
                      <div className="unit-icon"><Building2 size={22} /></div>
                      <div>
                        <div className="row gap-8 wrap">
                          <h2 style={{ fontSize: 20, fontWeight: 700 }}>{unit.name}</h2>
                          <Badge tone={TYPE_TONE[unit.type] || 'gray'}>{UNIT_TYPE[unit.type] || unit.type}</Badge>
                          <Badge tone={unit.status === 'active' ? 'green' : 'gray'} dot>{unit.status === 'active' ? '生效中' : '已停用'}</Badge>
                        </div>
                        <div className="text-sm muted mt-4"><span className="mono">{unit.code}</span> · {unit.description || '暂无部门描述'}</div>
                      </div>
                    </div>
                    {can('org:write') && (
                      <div className="row gap-6">
                        <Button size="sm" icon={<Pencil size={14} />} onClick={() => setUnitModal({ mode: 'edit', unit })}>编辑</Button>
                        <IconButton className="danger" title="删除" onClick={deleteUnit}><Trash2 size={15} /></IconButton>
                      </div>
                    )}
                  </div>
                  <div className="unit-stats">
                    <div className="unit-stat"><div className="n">{unit.total_headcount ?? 0}</div><div className="l">总人数（含下级）</div></div>
                    <div className="unit-stat"><div className="n">{detail.direct_headcount ?? unit.direct_headcount ?? 0}</div><div className="l">直属人数</div></div>
                    <div className="unit-stat"><div className="n">{children.length}</div><div className="l">下级组织</div></div>
                  </div>
                  <div className="divider" />
                  <Desc cols={3} items={[
                    { label: '负责人', value: unit.leader_name ? <span className="person-line"><Avatar name={unit.leader_name} color={unit.leader_color || '#6366f1'} size={22} />{unit.leader_name}</span> : <span className="muted">暂未指定</span> },
                    { label: '生效日期', value: fmtDate(unit.effective_from) },
                    { label: '排序', value: unit.sort_order ?? 0 },
                  ]} />
                </Card>

                <div className="dash-grid-2">
                  <Card className="card-pad">
                    <div className="row-between mb-12"><div className="panel-title" style={{ marginBottom: 0 }}><Layers size={15} color="#6366f1" /> 下级组织 <span className="badge badge-gray">{children.length}</span></div></div>
                    {children.length === 0 ? <EmptyState title="没有下级组织" desc="这是一个末级团队。" /> : children.map((c) => (
                      <div key={c.id} className="child-unit" onClick={() => setSelectedId(c.id)}>
                        <div className="unit-icon" style={{ width: 34, height: 34, borderRadius: 9 }}><FolderOpen size={16} /></div>
                        <div className="grow"><div className="text-sm strong">{c.name}</div><div className="text-xs muted mt-4">{UNIT_TYPE[c.type] || c.type} · {c.leader_name ? `负责人 ${c.leader_name}` : '未指定负责人'} · {c.total_headcount ?? 0} 人</div></div>
                        <ChevronRight size={16} color="#94a3b8" />
                      </div>
                    ))}
                  </Card>
                  <Card className="card-pad">
                    <div className="row-between mb-12"><div className="panel-title" style={{ marginBottom: 0 }}><Clock size={15} color="#64748b" /> 变更历史</div></div>
                    {history.length === 0 ? <EmptyState icon={<Clock size={24} />} title="暂无变更记录" /> : history.map((h: any, i: number) => (
                      <div key={i} className="history-row">
                        <span className="tag" style={{ flexShrink: 0 }}>{h.action === 'create' ? '创建' : h.action === 'update' ? '更新' : h.action === 'move' ? '调整上级' : h.action || '变更'}</span>
                        <div className="grow"><div className="text-sm">{h.summary || h.description || `${h.changed_by_name || ''} 调整了组织信息`}</div><div className="text-xs muted mt-4">{h.changed_by_name || h.actor_name} · {fmtDate(h.created_at || h.effective_from)}</div></div>
                      </div>
                    ))}
                  </Card>
                </div>

                {can('employee:read') && (
                  <Card className="card-pad">
                    <div className="row-between mb-12">
                      <div className="panel-title" style={{ marginBottom: 0 }}><Users size={15} color="#059669" /> 直属成员</div>
                      <Button size="sm" variant="ghost" icon={<ArrowUpRight size={14} />} onClick={() => nav(`/employees?orgUnitId=${unit.id}`)}>在员工档案中查看</Button>
                    </div>
                    {employees.filter((e) => e.org_unit_id === unit.id).length === 0 ? (
                      <div className="text-sm muted">该组织暂无直属员工（可能员工分布在子部门中）。</div>
                    ) : (
                      <div className="row wrap gap-8">
                        {employees.filter((e) => e.org_unit_id === unit.id).map((e) => (
                          <div key={e.id} className="row gap-8" style={{ padding: '6px 10px', border: '1px solid var(--line-2)', borderRadius: 10 }}>
                            <Avatar name={e.name} color={e.avatar_color} size={28} />
                            <div><div className="text-sm semibold">{e.name}</div><div className="text-xs muted">{e.position_name || e.position || ''}</div></div>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                )}
              </>
            )}
          </div>
        </div>
      ))}

      {tab === 'positions' && (
        <Card className="list-card">
          {posLoading ? <Spinner label="正在加载职位…" /> : positions.length === 0 ? <EmptyState title="暂无职位" desc="创建职位后即可在招聘需求与员工档案中使用。" /> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>职位</th><th>职族</th><th>职级</th><th>职等</th><th className="th-right">在职人数</th><th className="th-right">在招需求</th><th>状态</th><th className="th-right">操作</th></tr></thead>
                <tbody>
                  {positions.map((p) => (
                    <tr key={p.id}>
                      <td><div className="cell-main">{p.name}</div><div className="cell-sub mono">{p.code}</div></td>
                      <td><span className="tag">{p.family || '通用'}</span></td>
                      <td>{p.grade || '—'}</td>
                      <td>{p.rank ?? '—'}</td>
                      <td className="td-right">{p.employee_count ?? 0}</td>
                      <td className="td-right">{p.open_requisitions ? <Badge tone="green">{p.open_requisitions} 个在招</Badge> : <span className="muted">0</span>}</td>
                      <td><Badge tone={p.status === 'active' ? 'green' : 'gray'} dot>{p.status === 'active' ? '启用' : '停用'}</Badge></td>
                      <td className="td-right">
                        {can('position:write') && (
                          <div className="row gap-4" style={{ justifyContent: 'flex-end' }}>
                            <IconButton title="编辑" onClick={() => setPosModal({ mode: 'edit', item: p })}><Pencil size={15} /></IconButton>
                            <IconButton className="danger" title="删除" onClick={() => deletePosition(p)}><Trash2 size={15} /></IconButton>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {unitModal && (
        <UnitFormModal
          mode={unitModal.mode} unit={unitModal.unit} defaultParentId={unitModal.parentId}
          parentOptions={parentOptions} employees={employees}
          onClose={() => setUnitModal(null)}
          onSaved={(id: string) => { setUnitModal(null); loadTree(id); setDetailRefresh((v) => v + 1); }}
        />
      )}
      {posModal && <PositionFormModal mode={posModal.mode} item={posModal.item} onClose={() => setPosModal(null)} onSaved={() => { setPosModal(null); loadPositions(); }} />}
    </div>
  );
}

function UnitFormModal({ mode, unit, defaultParentId, parentOptions, employees, onClose, onSaved }: any) {
  const toast = useToast();
  const [form, setForm] = useState<any>({
    code: unit?.code || '', name: unit?.name || '', type: unit?.type || 'department',
    parent_id: unit ? unit.parent_id || '' : defaultParentId || '', leader_id: unit?.leader_id || '',
    sort_order: unit?.sort_order ?? 0, effective_from: unit?.effective_from ? String(unit.effective_from).slice(0, 10) : '',
    description: unit?.description || '', status: unit?.status || 'active',
  });
  const [saving, setSaving] = useState(false);
  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));

  async function save() {
    if (!form.name.trim()) { toast.error('请填写组织名称'); return; }
    if (mode === 'create' && !/^[A-Za-z0-9_-]{2,20}$/.test(form.code.trim())) { toast.error('组织编码需为 2-20 位字母、数字、下划线或连字符'); return; }
    setSaving(true);
    try {
      const body: any = {
        name: form.name.trim(), type: form.type, parent_id: form.parent_id || null, leader_id: form.leader_id || null,
        sort_order: Number(form.sort_order) || 0, description: form.description.trim() || (mode === 'create' ? undefined : null),
      };
      if (form.effective_from) body.effective_from = form.effective_from;
      if (mode === 'create') body.code = form.code.trim();
      else { body.status = form.status; if (unit.parent_id === null && form.parent_id) { /* root parent changes handled by backend */ } }
      let saved: any;
      if (mode === 'create') saved = await api('/api/org/units', { method: 'POST', body });
      else saved = await api(`/api/org/units/${unit.id}`, { method: 'PATCH', body });
      toast.success(mode === 'create' ? '组织单元已创建' : '组织信息已更新');
      onSaved(saved?.id || saved?.unit?.id || unit?.id || form.parent_id);
    } catch (e: any) { toast.error(e?.message || '保存失败'); } finally { setSaving(false); }
  }

  return (
    <Modal open onClose={onClose} title={mode === 'create' ? '新建组织单元' : `编辑组织 · ${unit?.name}`} subtitle="组织层级调整会影响数据权限范围，请谨慎操作" width={620}
      footer={<><Button onClick={onClose}>取消</Button><Button variant="primary" loading={saving} onClick={save}>保存</Button></>}>
      <div className="form-grid">
        <Field label="组织名称" required><Input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="如：基础架构组" /></Field>
        <Field label="组织编码" required={mode === 'create'} hint={mode === 'edit' ? '编码创建后不可修改' : '2-20 位字母、数字、_ 或 -'}>
          <Input value={form.code} onChange={(e) => set('code', e.target.value)} disabled={mode === 'edit'} placeholder="如：INFRA" className="mono" />
        </Field>
        <Field label="组织类型" required>
          <Select value={form.type} onChange={(e) => set('type', e.target.value)}>{Object.entries(UNIT_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        </Field>
        <Field label="上级组织" hint="留空表示顶级组织">
          <Select value={form.parent_id} onChange={(e) => set('parent_id', e.target.value)}>
            <option value="">— 无上级（顶级）—</option>
            {parentOptions.map((u: any) => <option key={u.id} value={u.id}>{'　'.repeat(Math.max(0, (u.path || '').split('/').filter(Boolean).length - 1))}{u.name}</option>)}
          </Select>
        </Field>
        <Field label="负责人" hint={employees.length === 0 ? '当前账号无法读取员工列表' : '从员工档案中选择'}>
          <Select value={form.leader_id} onChange={(e) => set('leader_id', e.target.value)}>
            <option value="">— 暂不指定 —</option>
            {employees.map((e: any) => <option key={e.id} value={e.id}>{e.name} · {e.position_name || e.employee_no || ''}</option>)}
          </Select>
        </Field>
        <Field label="生效日期"><Input type="date" value={form.effective_from} onChange={(e) => set('effective_from', e.target.value)} /></Field>
        <Field label="排序值" hint="数字越小越靠前"><Input type="number" value={form.sort_order} onChange={(e) => set('sort_order', e.target.value)} /></Field>
        {mode === 'edit' && <Field label="状态"><Select value={form.status} onChange={(e) => set('status', e.target.value)}><option value="active">生效中</option><option value="inactive">已停用</option></Select></Field>}
        <Field label="职责描述" className="col-span-full"><Textarea value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="描述该组织的核心职责与定位" /></Field>
      </div>
    </Modal>
  );
}

function PositionFormModal({ mode, item, onClose, onSaved }: any) {
  const toast = useToast();
  const [form, setForm] = useState<any>({ code: item?.code || '', name: item?.name || '', family: item?.family || 'general', grade: item?.grade || '', rank: item?.rank ?? 0, description: item?.description || '', status: item?.status || 'active' });
  const [saving, setSaving] = useState(false);
  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));
  async function save() {
    if (!form.name.trim()) { toast.error('请填写职位名称'); return; }
    if (mode === 'create' && form.code && !/^[A-Za-z0-9_-]{2,20}$/.test(form.code.trim())) { toast.error('职位编码需为 2-20 位字母、数字、下划线或连字符'); return; }
    setSaving(true);
    try {
      const body: any = { name: form.name.trim(), family: form.family.trim() || 'general', grade: form.grade.trim() || null, rank: form.rank === '' ? null : Number(form.rank), description: form.description.trim() || (mode === 'create' ? undefined : null) };
      if (mode === 'create') { if (form.code.trim()) body.code = form.code.trim(); await api('/api/positions', { method: 'POST', body }); }
      else { body.status = form.status; await api(`/api/positions/${item.id}`, { method: 'PATCH', body }); }
      toast.success(mode === 'create' ? '职位已创建' : '职位已更新'); onSaved();
    } catch (e: any) { toast.error(e?.message || '保存失败'); } finally { setSaving(false); }
  }
  return (
    <Modal open onClose={onClose} title={mode === 'create' ? '新建职位' : `编辑职位 · ${item?.name}`} width={560} footer={<><Button onClick={onClose}>取消</Button><Button variant="primary" loading={saving} onClick={save}>保存</Button></>}>
      <div className="form-grid">
        <Field label="职位名称" required><Input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="如：高级后端开发工程师" /></Field>
        <Field label="职位编码" hint={mode === 'edit' ? '编码不可修改' : '留空自动生成'}><Input className="mono" value={form.code} disabled={mode === 'edit'} onChange={(e) => set('code', e.target.value)} placeholder="如：BE-001" /></Field>
        <Field label="职族"><Input value={form.family} onChange={(e) => set('family', e.target.value)} placeholder="如：技术 / 产品 / 职能" /></Field>
        <Field label="职级"><Input value={form.grade} onChange={(e) => set('grade', e.target.value)} placeholder="如：P6 / M2" /></Field>
        <Field label="职等" hint="0-99 的整数"><Input type="number" value={form.rank} onChange={(e) => set('rank', e.target.value)} /></Field>
        {mode === 'edit' && <Field label="状态"><Select value={form.status} onChange={(e) => set('status', e.target.value)}><option value="active">启用</option><option value="inactive">停用</option></Select></Field>}
        <Field label="职位说明" className="col-span-full"><Textarea value={form.description} onChange={(e) => set('description', e.target.value)} /></Field>
      </div>
    </Modal>
  );
}
