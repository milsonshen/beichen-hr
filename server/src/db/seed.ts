/**
 * 演示数据：北辰科技（一家 24 人的虚构科技公司）
 * 账号（密码均为 demo1234）：
 *   admin@beichen.demo      赵北辰 · 总经理（super_admin，全部权限）
 *   hr@beichen.demo         林婉清 · 人力资源负责人（hr_admin）
 *   recruiter@beichen.demo  苏明   · 招聘专员（recruiter）
 *   manager@beichen.demo    王磊   · 研发总监（manager，仅本组织数据）
 *   employee@beichen.demo   陈晨   · 产品经理（employee，仅本人数据）
 */
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createDb, type Db, ROOT_DIR } from './driver.js';
import { migrate, dropAll } from './migrate.js';
import { hashPassword } from '../lib/password.js';
import { ROLE_SEEDS } from '../lib/permissions.js';
import { seedP2 } from './p2seed.js';

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const daysAgo = (d: number) => new Date(Date.now() - d * 86400_000).toISOString();
const daysAhead = (d: number) => new Date(Date.now() + d * 86400_000).toISOString();

async function ins(db: Db, table: string, data: Record<string, any>): Promise<any> {
  const keys = Object.keys(data);
  const vals = keys.map((k) => {
    const v = data[k];
    if (v !== null && typeof v === 'object' && !(v instanceof Date)) return JSON.stringify(v);
    return v;
  });
  const ph = keys.map((_, i) => `$${i + 1}`).join(',');
  return db.one(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${ph}) RETURNING *`, vals);
}

export async function seedDemo(db: Db): Promise<{ tenantId: string; users: Record<string, any> }> {
  // ---------- 租户 / 角色 / 用户 ----------
  const tenant = await ins(db, 'tenants', { name: '北辰科技', code: 'beichen', plan: 'enterprise' });
  const tenantId: string = tenant.id;

  const roleByCode: Record<string, any> = {};
  for (const r of ROLE_SEEDS) {
    roleByCode[r.code] = await ins(db, 'roles', {
      tenant_id: tenantId, code: r.code, name: r.name, description: r.description, is_system: true,
      data_scope: r.data_scope, permissions: r.permissions,
    });
  }

  const pwd = hashPassword('demo1234');
  const userDefs = [
    { key: 'admin', email: 'admin@beichen.demo', name: '赵北辰', title: '总经理', phone: '13800000001', role: 'super_admin' },
    { key: 'hr', email: 'hr@beichen.demo', name: '林婉清', title: '人力资源负责人', phone: '13800000002', role: 'hr_admin' },
    { key: 'recruiter', email: 'recruiter@beichen.demo', name: '苏明', title: '招聘专员', phone: '13800000003', role: 'recruiter' },
    { key: 'manager', email: 'manager@beichen.demo', name: '王磊', title: '研发总监', phone: '13800000004', role: 'manager' },
    { key: 'employee', email: 'employee@beichen.demo', name: '陈晨', title: '产品经理', phone: '13800000005', role: 'employee' },
  ];
  const users: Record<string, any> = {};
  for (const u of userDefs) {
    const row = await ins(db, 'users', {
      tenant_id: tenantId, email: u.email, name: u.name, title: u.title, phone: u.phone, password_hash: pwd,
    });
    await ins(db, 'user_roles', { user_id: row.id, role_id: roleByCode[u.role].id });
    users[u.key] = row;
  }

  // ---------- 组织架构 ----------
  const orgDefs: Array<{ key: string; code: string; name: string; type: string; parent?: string; sort: number; desc?: string }> = [
    { key: 'root', code: 'BC', name: '北辰科技', type: 'company', sort: 0, desc: '让每一位奋斗者被看见' },
    { key: 'rd', code: 'RD', name: '研发中心', type: 'division', parent: 'root', sort: 1, desc: '负责北辰 HR 产品与平台研发' },
    { key: 'rd_plat', code: 'RD-PLAT', name: '平台研发部', type: 'department', parent: 'rd', sort: 1, desc: '核心业务平台与基础架构' },
    { key: 'rd_fe', code: 'RD-PLAT-FE', name: '前端组', type: 'team', parent: 'rd_plat', sort: 1 },
    { key: 'rd_be', code: 'RD-PLAT-BE', name: '后端组', type: 'team', parent: 'rd_plat', sort: 2 },
    { key: 'rd_pd', code: 'RD-PD', name: '产品设计部', type: 'department', parent: 'rd', sort: 2, desc: '产品规划、体验设计' },
    { key: 'rd_qa', code: 'RD-QA', name: '质量保障部', type: 'department', parent: 'rd', sort: 3, desc: '质量体系与自动化测试' },
    { key: 'mkt', code: 'MKT', name: '市场营销中心', type: 'division', parent: 'root', sort: 2, desc: '品牌、市场与商务增长' },
    { key: 'mkt_brand', code: 'MKT-BRAND', name: '品牌市场部', type: 'department', parent: 'mkt', sort: 1 },
    { key: 'mkt_bd', code: 'MKT-BD', name: '商务拓展部', type: 'department', parent: 'mkt', sort: 2 },
    { key: 'ga', code: 'GA', name: '职能中心', type: 'division', parent: 'root', sort: 3, desc: '人力、财务与行政' },
    { key: 'ga_hr', code: 'GA-HR', name: '人力资源部', type: 'department', parent: 'ga', sort: 1 },
    { key: 'ga_fin', code: 'GA-FIN', name: '财务部', type: 'department', parent: 'ga', sort: 2 },
    { key: 'ga_adm', code: 'GA-ADM', name: '行政部', type: 'department', parent: 'ga', sort: 3 },
  ];
  const orgs: Record<string, any> = {};
  for (const o of orgDefs) {
    const parent = o.parent ? orgs[o.parent] : null;
    const row = await ins(db, 'org_units', {
      tenant_id: tenantId, code: o.code, name: o.name, type: o.type, parent_id: parent?.id ?? null,
      depth: parent ? parent.depth + 1 : 0, sort_order: o.sort, description: o.desc ?? null,
      effective_from: '2024-01-01',
    });
    const p = `${parent ? parent.path : '/'}${row.id}/`;
    const updated = await db.one(`UPDATE org_units SET path=$2 WHERE id=$1 RETURNING *`, [row.id, p]);
    orgs[o.key] = updated;
    await ins(db, 'org_unit_history', {
      tenant_id: tenantId, org_unit_id: row.id, code: o.code, name: o.name, type: o.type, parent_id: parent?.id ?? null,
      path: p, sort_order: o.sort, status: 'active', effective_from: '2024-01-01', description: o.desc ?? null, valid_from: daysAgo(400),
    });
  }

  // ---------- 职位 ----------
  const posDefs = [
    ['P001', '后端开发工程师', 'tech', 'P5-P7', 5, '负责核心业务服务的设计与研发'],
    ['P002', '前端开发工程师', 'tech', 'P5-P7', 5, '负责 Web 与移动端应用研发'],
    ['P003', '产品经理', 'product', 'P6', 6, '负责产品规划、需求分析与交付'],
    ['P004', '研发总监', 'tech', 'M2', 12, '负责研发体系与团队管理'],
    ['P005', '招聘专员', 'hr', 'P4', 4, '负责端到端招聘交付'],
    ['P006', '人力资源总监', 'hr', 'M2', 12, '负责人力资源战略与体系建设'],
    ['P007', '市场总监', 'marketing', 'M2', 12, '负责市场策略与品牌增长'],
    ['P008', '商务拓展经理', 'sales', 'P6', 7, '负责渠道拓展与大客户合作'],
    ['P009', '财务经理', 'finance', 'P6', 7, '负责财务核算与预算管理'],
    ['P010', '行政专员', 'ops', 'P3', 3, '负责办公行政与员工服务'],
    ['P011', '测试工程师', 'tech', 'P5', 5, '负责质量保障与自动化测试'],
    ['P012', '总经理', 'management', 'M3', 15, '负责公司整体经营管理'],
    ['P013', '财务专员', 'finance', 'P4', 4, '负责费用报销、发票与账务处理'],
    ['P014', '品牌市场经理', 'marketing', 'P6', 7, '负责品牌内容与市场活动'],
    ['P015', '商务拓展专员', 'sales', 'P4', 4, '负责线索拓展与客户跟进'],
    ['P016', '测试经理', 'tech', 'M1', 9, '负责质量团队与测试体系建设'],
    ['P017', '交互设计师', 'product', 'P5', 5, '负责产品交互与体验设计'],
  ];
  const positions: Record<string, any> = {};
  for (const [code, name, family, grade, rank, description] of posDefs) {
    positions[code] = await ins(db, 'positions', { tenant_id: tenantId, code, name, family, grade, rank, description });
  }

  // ---------- 员工 ----------
  type EmpDef = {
    no: string; name: string; gender: string; org: string; pos: string; manager?: string; grade: string;
    hire: string; status?: string; education: string; school: string; major: string; birth: string;
    user?: string; custom?: Record<string, any>; terminated?: { date: string; reason: string }; phone: string;
  };
  const empDefs: EmpDef[] = [
    { no: 'EMP-0001', name: '赵北辰', gender: 'male', org: 'root', pos: 'P012', grade: 'M3', hire: '2018-06-01', education: '硕士', school: '复旦大学', major: '工商管理', birth: '1982-03-12', user: 'admin', phone: '13800000001', custom: { cost_center: '职能中心', seat_no: 'A-12F-001', is_key_talent: true } },
    { no: 'EMP-0002', name: '林婉清', gender: 'female', org: 'ga_hr', pos: 'P006', manager: 'EMP-0001', grade: 'M2', hire: '2019-02-18', education: '硕士', school: '华东师范大学', major: '人力资源管理', birth: '1985-08-21', user: 'hr', phone: '13800000002', custom: { cost_center: '职能中心', seat_no: 'A-11F-008', is_key_talent: true } },
    { no: 'EMP-0003', name: '苏明', gender: 'male', org: 'ga_hr', pos: 'P005', manager: 'EMP-0002', grade: 'P4', hire: '2024-03-04', education: '本科', school: '南京大学', major: '心理学', birth: '1996-11-02', user: 'recruiter', phone: '13800000003', custom: { cost_center: '职能中心', seat_no: 'A-11F-010', is_key_talent: false } },
    { no: 'EMP-0004', name: '王磊', gender: 'male', org: 'rd', pos: 'P004', manager: 'EMP-0001', grade: 'M2', hire: '2021-03-15', education: '硕士', school: '上海交通大学', major: '计算机科学', birth: '1988-05-17', user: 'manager', phone: '13800000004', custom: { cost_center: '研发中心', seat_no: 'A-12F-018', is_key_talent: true } },
    { no: 'EMP-0005', name: '陈晨', gender: 'female', org: 'rd_pd', pos: 'P003', manager: 'EMP-0004', grade: 'P6', hire: '2022-08-01', education: '本科', school: '浙江大学', major: '工业设计', birth: '1993-09-09', user: 'employee', phone: '13800000005', custom: { cost_center: '研发中心', seat_no: 'A-12F-026', is_key_talent: true } },
    { no: 'EMP-0006', name: '李娜', gender: 'female', org: 'rd_fe', pos: 'P002', manager: 'EMP-0004', grade: 'P6', hire: '2022-05-09', education: '本科', school: '武汉大学', major: '软件工程', birth: '1992-04-23', phone: '13800000006', custom: { cost_center: '研发中心', seat_no: 'A-12F-021', is_key_talent: false } },
    { no: 'EMP-0007', name: '张伟', gender: 'male', org: 'rd_be', pos: 'P001', manager: 'EMP-0004', grade: 'P6', hire: '2021-11-22', education: '硕士', school: '同济大学', major: '计算机技术', birth: '1990-12-01', phone: '13800000007', custom: { cost_center: '研发中心', seat_no: 'A-12F-024', is_key_talent: true } },
    { no: 'EMP-0008', name: '刘洋', gender: 'male', org: 'rd_qa', pos: 'P016', manager: 'EMP-0004', grade: 'M1', hire: '2023-01-09', education: '本科', school: '北京邮电大学', major: '软件工程', birth: '1991-06-15', phone: '13800000008', custom: { cost_center: '研发中心', seat_no: 'A-12F-030', is_key_talent: false } },
    { no: 'EMP-0009', name: '周敏', gender: 'female', org: 'mkt', pos: 'P007', manager: 'EMP-0001', grade: 'M2', hire: '2020-09-07', education: '硕士', school: '上海外国语大学', major: '市场营销', birth: '1987-01-30', phone: '13800000009', custom: { cost_center: '市场中心', seat_no: 'A-10F-003', is_key_talent: true } },
    { no: 'EMP-0010', name: '孙浩', gender: 'male', org: 'mkt_bd', pos: 'P008', manager: 'EMP-0009', grade: 'P6', hire: '2023-06-12', education: '本科', school: '华东理工大学', major: '国际经济与贸易', birth: '1991-10-08', phone: '13800000010', custom: { cost_center: '市场中心', seat_no: 'A-10F-012', is_key_talent: false } },
    { no: 'EMP-0011', name: '吴静', gender: 'female', org: 'ga_fin', pos: 'P009', manager: 'EMP-0001', grade: 'P6', hire: '2020-04-20', education: '本科', school: '上海财经大学', major: '会计学', birth: '1989-07-19', phone: '13800000011', custom: { cost_center: '职能中心', seat_no: 'A-11F-015', is_key_talent: false } },
    { no: 'EMP-0012', name: '郑凯', gender: 'male', org: 'ga_adm', pos: 'P010', manager: 'EMP-0002', grade: 'P3', hire: '2023-09-01', education: '大专', school: '上海城建职业学院', major: '行政管理', birth: '1995-02-14', phone: '13800000012', custom: { cost_center: '职能中心', seat_no: 'A-11F-002', is_key_talent: false } },
    { no: 'EMP-0013', name: '王芳', gender: 'female', org: 'rd_fe', pos: 'P002', manager: 'EMP-0004', grade: 'P5', hire: '2026-11-16', status: 'probation', education: '本科', school: '华中科技大学', major: '计算机科学', birth: '1997-03-05', phone: '13800000013', custom: { cost_center: '研发中心', seat_no: 'A-12F-022', is_key_talent: false } },
    { no: 'EMP-0014', name: '赵强', gender: 'male', org: 'rd_be', pos: 'P001', manager: 'EMP-0004', grade: 'P5', hire: '2023-03-27', education: '本科', school: '电子科技大学', major: '软件工程', birth: '1995-08-28', phone: '13800000014', custom: { cost_center: '研发中心', seat_no: 'A-12F-025', is_key_talent: false } },
    { no: 'EMP-0015', name: '陈静', gender: 'female', org: 'mkt_brand', pos: 'P014', manager: 'EMP-0009', grade: 'P6', hire: '2024-01-15', education: '本科', school: '中国传媒大学', major: '广告学', birth: '1994-05-06', phone: '13800000015', custom: { cost_center: '市场中心', seat_no: 'A-10F-006', is_key_talent: false } },
    { no: 'EMP-0016', name: '杨帆', gender: 'male', org: 'mkt_bd', pos: 'P015', manager: 'EMP-0010', grade: 'P4', hire: '2026-12-01', status: 'probation', education: '本科', school: '上海大学', major: '市场营销', birth: '1998-01-17', phone: '13800000016', custom: { cost_center: '市场中心', seat_no: 'A-10F-013', is_key_talent: false } },
    { no: 'EMP-0017', name: '黄婷', gender: 'female', org: 'ga_hr', pos: 'P005', manager: 'EMP-0002', grade: 'P4', hire: '2024-07-08', education: '本科', school: '苏州大学', major: '人力资源管理', birth: '1996-06-24', phone: '13800000017', custom: { cost_center: '职能中心', seat_no: 'A-11F-011', is_key_talent: false } },
    { no: 'EMP-0018', name: '徐磊', gender: 'male', org: 'rd_qa', pos: 'P011', manager: 'EMP-0008', grade: 'P5', hire: '2023-08-14', education: '本科', school: '西安电子科技大学', major: '软件工程', birth: '1996-09-30', phone: '13800000018', custom: { cost_center: '研发中心', seat_no: 'A-12F-031', is_key_talent: false } },
    { no: 'EMP-0019', name: '朱琳', gender: 'female', org: 'rd_pd', pos: 'P017', manager: 'EMP-0005', grade: 'P5', hire: '2024-05-06', education: '本科', school: '江南大学', major: '视觉传达设计', birth: '1997-12-11', phone: '13800000019', custom: { cost_center: '研发中心', seat_no: 'A-12F-027', is_key_talent: false } },
    { no: 'EMP-0020', name: '何军', gender: 'male', org: 'rd_be', pos: 'P001', manager: 'EMP-0004', grade: 'P6', hire: '2022-10-10', status: 'leave', education: '硕士', school: '中国科学技术大学', major: '计算机科学', birth: '1990-02-02', phone: '13800000020', custom: { cost_center: '研发中心', seat_no: 'A-12F-023', is_key_talent: true } },
    { no: 'EMP-0021', name: '高雪', gender: 'female', org: 'rd_fe', pos: 'P002', manager: 'EMP-0004', grade: 'P5', hire: '2024-02-19', education: '本科', school: '东南大学', major: '软件工程', birth: '1997-07-07', phone: '13800000021', custom: { cost_center: '研发中心', seat_no: 'A-12F-022', is_key_talent: false } },
    { no: 'EMP-0022', name: '马超', gender: 'male', org: 'ga_fin', pos: 'P013', manager: 'EMP-0011', grade: 'P4', hire: '2025-04-07', education: '本科', school: '江西财经大学', major: '财务管理', birth: '1997-10-19', phone: '13800000022', custom: { cost_center: '职能中心', seat_no: 'A-11F-016', is_key_talent: false } },
    { no: 'EMP-0023', name: '罗丹', gender: 'female', org: 'ga_adm', pos: 'P010', manager: 'EMP-0012', grade: 'P3', hire: '2024-11-11', education: '本科', school: '上海师范大学', major: '行政管理', birth: '1998-04-01', phone: '13800000023', custom: { cost_center: '职能中心', seat_no: 'A-11F-003', is_key_talent: false } },
    { no: 'EMP-0024', name: '郭涛', gender: 'male', org: 'mkt_bd', pos: 'P015', manager: 'EMP-0010', grade: 'P4', hire: '2022-07-04', status: 'terminated', education: '本科', school: '上海理工大学', major: '市场营销', birth: '1994-08-16', phone: '13800000024', terminated: { date: '2026-11-30', reason: '个人发展原因' } },
  ];
  const colors = ['#4F46E5', '#0EA5E9', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899', '#14B8A6', '#F97316', '#6366F1'];
  const emps: Record<string, any> = {};
  let idx = 0;
  for (const e of empDefs) {
    const row = await ins(db, 'employees', {
      tenant_id: tenantId, employee_no: e.no, name: e.name, gender: e.gender, phone: e.phone,
      email: `${e.no.toLowerCase()}@beichen.tech`, id_type: '居民身份证', id_number: `310101${e.birth.replaceAll('-', '')}${String(1000 + idx).slice(-4)}`,
      birth_date: e.birth, education: e.education, school: e.school, major: e.major, hire_date: e.hire,
      employment_type: 'full_time', status: e.status ?? 'active', work_location: '上海',
      avatar_color: colors[idx % colors.length], emergency_contact: '家属', emergency_phone: '13900000000',
      current_org_unit_id: orgs[e.org].id, current_position_id: positions[e.pos].id,
      current_manager_id: e.manager ? emps[e.manager].id : null, grade: e.grade,
      user_id: e.user ? users[e.user].id : null, custom: e.custom ?? {},
      terminated_at: e.terminated?.date ?? null, termination_reason: e.terminated?.reason ?? null,
      created_at: `${e.hire}T09:00:00.000Z`,
    });
    emps[e.no] = row;
    idx++;
  }
  for (const e of empDefs) {
    const emp = emps[e.no];
    await ins(db, 'employee_assignments', {
      tenant_id: tenantId, employee_id: emp.id, org_unit_id: emp.current_org_unit_id, position_id: emp.current_position_id,
      manager_id: emp.current_manager_id, job_title: positions[e.pos].name, grade: e.grade, employment_type: 'full_time',
      effective_from: e.hire, effective_to: null, change_type: 'hire', change_reason: '入职', created_by: users.hr.id,
    });
    await ins(db, 'employee_events', {
      tenant_id: tenantId, employee_id: emp.id, event_type: 'hire', title: '入职北辰科技', description: `加入${orgs[e.org].name}，担任${positions[e.pos].name}`,
      effective_date: e.hire, actor_id: users.hr.id, created_at: `${e.hire}T09:00:00.000Z`,
    });
  }
  // 王磊：晋升历史
  await db.query(`UPDATE employee_assignments SET effective_to='2024-06-30', job_title='后端开发工程师', grade='P6', org_unit_id=$2, position_id=$3 WHERE tenant_id=$1 AND employee_id=$4`, [tenantId, orgs.rd_be.id, positions.P001.id, emps['EMP-0004'].id]);
  await ins(db, 'employee_assignments', { tenant_id: tenantId, employee_id: emps['EMP-0004'].id, org_unit_id: orgs.rd.id, position_id: positions.P004.id, manager_id: emps['EMP-0001'].id, job_title: '研发总监', grade: 'M2', employment_type: 'full_time', effective_from: '2024-07-01', change_type: 'promotion', change_reason: '晋升为研发总监，全面负责研发中心', created_by: users.hr.id });
  await ins(db, 'employee_events', { tenant_id: tenantId, employee_id: emps['EMP-0004'].id, event_type: 'promotion', title: '晋升为研发总监', description: '由后端开发工程师晋升为研发总监，负责研发中心整体管理', effective_date: '2024-07-01', actor_id: users.hr.id, created_at: '2024-07-01T09:00:00.000Z' });
  // 陈晨：调岗历史
  await db.query(`UPDATE employee_assignments SET effective_to='2024-03-31', job_title='后端开发工程师', grade='P5', org_unit_id=$2, position_id=$3 WHERE tenant_id=$1 AND employee_id=$4`, [tenantId, orgs.rd_be.id, positions.P001.id, emps['EMP-0005'].id]);
  await ins(db, 'employee_assignments', { tenant_id: tenantId, employee_id: emps['EMP-0005'].id, org_unit_id: orgs.rd_pd.id, position_id: positions.P003.id, manager_id: emps['EMP-0004'].id, job_title: '产品经理', grade: 'P6', employment_type: 'full_time', effective_from: '2024-04-01', change_type: 'transfer', change_reason: '内部转岗至产品设计部', created_by: users.hr.id });
  await ins(db, 'employee_events', { tenant_id: tenantId, employee_id: emps['EMP-0005'].id, event_type: 'transfer', title: '内部转岗至产品设计部', description: '由后端开发工程师转岗为产品经理', effective_date: '2024-04-01', actor_id: users.hr.id, created_at: '2024-04-01T09:00:00.000Z' });
  // 郭涛：离职
  await db.query(`UPDATE employee_assignments SET effective_to='2026-11-30' WHERE tenant_id=$1 AND employee_id=$2`, [tenantId, emps['EMP-0024'].id]);
  await ins(db, 'employee_events', { tenant_id: tenantId, employee_id: emps['EMP-0024'].id, event_type: 'termination', title: '办理离职', description: '个人发展原因，双方协商一致解除劳动合同', effective_date: '2026-11-30', actor_id: users.hr.id, created_at: '2026-11-30T09:00:00.000Z' });

  // 组织负责人
  const leaders: Record<string, string> = { root: 'EMP-0001', rd: 'EMP-0004', rd_plat: 'EMP-0004', rd_fe: 'EMP-0004', rd_be: 'EMP-0004', rd_pd: 'EMP-0005', rd_qa: 'EMP-0008', mkt: 'EMP-0009', mkt_brand: 'EMP-0009', mkt_bd: 'EMP-0010', ga: 'EMP-0002', ga_hr: 'EMP-0002', ga_fin: 'EMP-0011', ga_adm: 'EMP-0012' };
  for (const [k, no] of Object.entries(leaders)) {
    await db.query(`UPDATE org_units SET leader_id=$2 WHERE id=$1`, [orgs[k].id, emps[no].id]);
  }

  // ---------- 自定义字段 ----------
  const cfDefs = [
    { entity_type: 'employee', key: 'cost_center', label: '成本中心', field_type: 'select', options: ['研发中心', '市场中心', '职能中心'], required: false, sort_order: 1 },
    { entity_type: 'employee', key: 'seat_no', label: '工位号', field_type: 'text', options: [], required: false, sort_order: 2 },
    { entity_type: 'employee', key: 'is_key_talent', label: '是否关键人才', field_type: 'boolean', options: [], required: false, sort_order: 3 },
    { entity_type: 'candidate', key: 'portfolio_url', label: '作品集 / 个人主页', field_type: 'text', options: [], required: false, sort_order: 1 },
    { entity_type: 'candidate', key: 'notice_period', label: '到岗周期（天）', field_type: 'number', options: [], required: false, sort_order: 2 },
    { entity_type: 'job_requisition', key: 'budget_code', label: '预算编号', field_type: 'text', options: [], required: false, sort_order: 1 },
  ];
  for (const c of cfDefs) await ins(db, 'custom_fields', { tenant_id: tenantId, ...c });

  // ---------- 审批流定义 ----------
  await ins(db, 'workflow_definitions', {
    tenant_id: tenantId, code: 'requisition_approval', name: '招聘需求审批', entity_type: 'requisition', description: '招聘需求提交后，依次由用人部门负责人、人力资源负责人审批；紧急需求增加总经理审批。',
    steps: [
      { key: 'hiring_manager', name: '用人部门负责人审批', approver: { type: 'manager' } },
      { key: 'hr_director', name: '人力资源负责人审批', approver: { type: 'role', value: 'hr_admin' } },
      { key: 'gm', name: '总经理审批（紧急需求）', approver: { type: 'role', value: 'super_admin' }, when: { field: 'priority', op: 'eq', value: 'urgent' } },
    ],
  });
  await ins(db, 'workflow_definitions', {
    tenant_id: tenantId, code: 'offer_approval', name: 'Offer 审批', entity_type: 'offer', description: 'Offer 发出前需经用人部门负责人与人力资源负责人审批；年薪达到 60 万元及以上时，增加总经理审批。',
    steps: [
      { key: 'hiring_manager', name: '用人部门负责人审批', approver: { type: 'manager' } },
      { key: 'hr_director', name: '人力资源负责人审批', approver: { type: 'role', value: 'hr_admin' } },
      { key: 'gm', name: '总经理审批（年薪 ≥ 60 万）', approver: { type: 'role', value: 'super_admin' }, when: { field: 'annual_salary', op: 'gte', value: 600000 } },
    ],
  });

  // ---------- 招聘需求 ----------
  const reqDefs = [
    { no: 'REQ-2026-0001', title: '高级后端开发工程师', org: 'rd_plat', pos: 'P001', grade: 'P6-P7', headcount: 3, filled: 0, location: '上海', smin: 30000, smax: 45000, priority: 'high', status: 'open', manager: 'EMP-0004', reason: 'expansion', expected: '2027-02-01', jd: '负责北辰 HR 核心人力平台的后端架构设计与研发，参与招聘、入职、组织人事等域服务的建模与实现；负责高并发、高可用架构演进，保障薪酬与人事数据的准确性与安全性。', req: '本科及以上学历，计算机相关专业，6 年以上后端开发经验；精通 Java / Go 或 Node.js，熟悉 PostgreSQL、Redis、消息队列；有大型 SaaS 或 HR 系统经验者优先；具备良好的抽象能力与跨团队协作能力。', created: 6 },
    { no: 'REQ-2026-0002', title: '产品经理（AI 方向）', org: 'rd_pd', pos: 'P003', grade: 'P6', headcount: 2, filled: 0, location: '上海', smin: 28000, smax: 42000, priority: 'normal', status: 'open', manager: 'EMP-0005', reason: 'new_headcount', expected: '2027-02-15', jd: '负责 AI 原生 HR 产品的规划与设计，围绕招聘筛选、面试评估、员工服务等场景定义智能体能力与交互体验；与算法、研发、设计紧密协作，推动产品从 0 到 1 落地并持续迭代。', req: '本科及以上学历，5 年以上 B 端产品经验；对 LLM 应用、Agent、RAG 有深入理解与实践；有 HR SaaS、招聘或企业服务产品经验优先；优秀的用户洞察与数据分析能力。', created: 5 },
    { no: 'REQ-2026-0003', title: '前端开发工程师', org: 'rd_fe', pos: 'P002', grade: 'P5-P6', headcount: 2, filled: 0, location: '上海', smin: 22000, smax: 32000, priority: 'normal', status: 'open', manager: 'EMP-0004', reason: 'expansion', expected: '2027-01-20', jd: '负责北辰 HR 管理后台与员工自助端的前端研发，打造高质量、高一致性的企业级交互体验；参与组件库与设计体系建设，持续优化性能与工程效率。', req: '本科及以上学历，4 年以上前端开发经验；精通 TypeScript、React 或 Vue，熟悉工程化与性能优化；对设计系统、复杂表单与数据可视化有经验者优先。', created: 4 },
    { no: 'REQ-2026-0004', title: '商务拓展经理', org: 'mkt_bd', pos: 'P008', grade: 'P6', headcount: 1, filled: 0, location: '上海', smin: 25000, smax: 35000, priority: 'urgent', status: 'draft', manager: 'EMP-0010', reason: 'new_headcount', expected: '2027-02-01', jd: '负责华东区中大型企业客户的开拓与商务合作，建立渠道生态，完成年度签约与回款目标。', req: '本科及以上学历，5 年以上 ToB SaaS 销售或商务拓展经验；拥有企业 HR 或数字化客户资源者优先；结果导向，具备优秀的商务谈判能力。', created: 2 },
    { no: 'REQ-2026-0005', title: '财务专员', org: 'ga_fin', pos: 'P013', grade: 'P4', headcount: 1, filled: 1, location: '上海', smin: 12000, smax: 18000, priority: 'normal', status: 'closed', manager: 'EMP-0011', reason: 'new_headcount', expected: '2025-04-07', jd: '负责日常费用审核、凭证录入、发票管理与月度结账支持。', req: '本科及以上学历，2 年以上财务相关工作经验；熟悉企业会计准则与税务申报流程；细致认真，有初级会计职称优先。', created: 30 },
    { no: 'REQ-2026-0006', title: '测试工程师', org: 'rd_qa', pos: 'P011', grade: 'P5', headcount: 1, filled: 0, location: '上海', smin: 18000, smax: 26000, priority: 'normal', status: 'paused', manager: 'EMP-0008', reason: 'backfill', expected: '2027-03-01', jd: '负责核心业务系统的功能测试、接口自动化与质量度量，参与质量体系建设。', req: '本科及以上学历，3 年以上测试经验；熟悉自动化测试框架与持续集成；具备较强的质量意识与问题定位能力。', created: 8 },
  ];
  const reqs: Record<string, any> = {};
  for (const r of reqDefs) {
    reqs[r.no] = await ins(db, 'job_requisitions', {
      tenant_id: tenantId, req_no: r.no, title: r.title, org_unit_id: orgs[r.org].id, position_id: positions[r.pos].id, grade: r.grade,
      headcount: r.headcount, filled_count: r.filled, employment_type: 'full_time', location: r.location, salary_min: r.smin, salary_max: r.smax,
      priority: r.priority, reason: r.reason, job_description: r.jd, requirements: r.req, status: r.status,
      owner_id: users.recruiter.id, hiring_manager_id: emps[r.manager].id, expected_onboard_date: r.expected,
      custom: r.no === 'REQ-2026-0001' ? { budget_code: 'RD-2027-001' } : {},
      created_by: users.recruiter.id, created_at: daysAgo(r.created), updated_at: daysAgo(r.created),
      published_at: ['open', 'paused'].includes(r.status) ? daysAgo(r.created - 0.2) : null,
    });
  }

  // ---------- 候选人 & 申请 ----------
  type CandDef = { key: string; name: string; gender: string; email: string; phone: string; company: string; title: string; years: number; edu: string; school: string; major: string; source: string; skills: string[]; expected: number; current?: number; location: string; summary: string; tags?: string[]; custom?: any };
  const candDefs: CandDef[] = [
    { key: 'lxd', name: '林晓东', gender: 'male', email: 'lxd@mail.example', phone: '13610000001', company: '字节跳动', title: '高级后端工程师', years: 7, edu: '本科', school: '哈尔滨工业大学', major: '计算机科学', source: 'boss', skills: ['Java', 'Go', '分布式系统', 'Kafka'], expected: 42000, current: 36000, location: '上海', summary: '7 年后端研发经验，负责过亿级日活产品的交易链路与高可用架构，擅长服务治理与性能优化。', tags: ['大厂背景'] },
    { key: 'csy', name: '陈思远', gender: 'male', email: 'csy@mail.example', phone: '13610000002', company: '阿里巴巴', title: '后端开发工程师', years: 6, edu: '硕士', school: '南京大学', major: '软件工程', source: 'liepin', skills: ['Java', 'Spring Cloud', 'MySQL', 'Redis'], expected: 40000, current: 33000, location: '杭州', summary: '6 年电商中台研发经验，熟悉复杂业务建模与高并发场景，正在考虑来沪发展。', tags: ['大厂背景', '硕士'] },
    { key: 'hjw', name: '黄嘉伟', gender: 'male', email: 'hjw@mail.example', phone: '13610000003', company: '腾讯', title: '高级后端工程师', years: 8, edu: '硕士', school: '上海交通大学', major: '计算机技术', source: 'referral', skills: ['Go', '微服务', '云原生', 'Kubernetes'], expected: 45000, current: 39000, location: '深圳', summary: '8 年云原生与微服务经验，主导过 PaaS 平台建设，技术视野开阔，沟通表达清晰。', tags: ['内推', '大厂背景'], custom: { portfolio_url: 'https://github.com/huangjiawei-demo', notice_period: 30 } },
    { key: 'lzh', name: '刘子豪', gender: 'male', email: 'lzh@mail.example', phone: '13610000004', company: '美团', title: '后端技术专家', years: 7, edu: '本科', school: '北京航空航天大学', major: '软件工程', source: 'headhunter', skills: ['Java', 'DDD', '高可用架构', 'PostgreSQL'], expected: 43000, current: 37000, location: '北京', summary: '7 年本地生活核心系统经验，擅长领域驱动设计与复杂系统重构，已确认接受 Offer。', tags: ['猎头推荐', '大厂背景'] },
    { key: 'zzx', name: '张子轩', gender: 'male', email: 'zzx@mail.example', phone: '13610000005', company: '某创业公司', title: '后端工程师', years: 3, edu: '本科', school: '上海电力大学', major: '计算机科学', source: 'boss', skills: ['PHP', 'Laravel'], expected: 28000, location: '上海', summary: '3 年 PHP 后端经验，技术栈与岗位要求匹配度较低。', tags: [] },
    { key: 'swt', name: '苏婉婷', gender: 'female', email: 'swt@mail.example', phone: '13610000006', company: '商汤科技', title: 'AI 产品经理', years: 5, edu: '硕士', school: '同济大学', major: '管理科学与工程', source: 'official', skills: ['AI 产品', 'Agent', '需求分析', '数据分析'], expected: 38000, current: 32000, location: '上海', summary: '5 年 AI 产品经验，主导过大模型客服与智能体产品从 0 到 1，对招聘场景有深入思考。', tags: ['AI 背景', '硕士'], custom: { portfolio_url: 'https://wanwan.example', notice_period: 20 } },
    { key: 'zyt', name: '周雨桐', gender: 'female', email: 'zyt@mail.example', phone: '13610000007', company: '小红书', title: '产品经理', years: 4, edu: '本科', school: '华东师范大学', major: '信息管理', source: 'boss', skills: ['B 端产品', '增长', '用户研究'], expected: 35000, current: 29000, location: '上海', summary: '4 年内容社区 B 端产品经验，用户洞察敏锐，正在关注 AI 方向机会。', tags: ['大厂背景'] },
    { key: 'zhr', name: '郑浩然', gender: 'male', email: 'zhr@mail.example', phone: '13610000008', company: '百度', title: '高级产品经理', years: 6, edu: '硕士', school: '北京邮电大学', major: '计算机科学', source: 'official', skills: ['企业服务', 'SaaS', '商业化'], expected: 40000, current: 34000, location: '北京', summary: '6 年企业服务产品经验，负责过协同办公与 HR 相关模块。', tags: ['大厂背景'] },
    { key: 'xjy', name: '许静怡', gender: 'female', email: 'xjy@mail.example', phone: '13610000009', company: '哔哩哔哩', title: '产品经理', years: 5, edu: '本科', school: '复旦大学', major: '社会学', source: 'referral', skills: ['内容产品', 'AI 应用', '项目推进'], expected: 36000, current: 31000, location: '上海', summary: '5 年内容与社区产品经验，近期深入参与 AI 创作工具设计，已收到 Offer。', tags: ['内推'] },
    { key: 'wjy', name: '吴佳怡', gender: 'female', email: 'wjy@mail.example', phone: '13610000010', company: '哔哩哔哩', title: '前端开发工程师', years: 4, edu: '本科', school: '东华大学', major: '软件工程', source: 'boss', skills: ['React', 'TypeScript', 'Vite', 'Node.js'], expected: 30000, current: 25000, location: '上海', summary: '4 年前端经验，负责过大型内容管理后台，关注工程化与性能。', tags: [] },
    { key: 'wzh', name: '王梓涵', gender: 'male', email: 'wzh@mail.example', phone: '13610000011', company: '携程', title: '高级前端工程师', years: 5, edu: '本科', school: '华东理工大学', major: '计算机科学', source: 'referral', skills: ['React', '微前端', '可视化', '工程化'], expected: 32000, current: 27000, location: '上海', summary: '5 年前端经验，主导过微前端架构升级与数据可视化平台建设。', tags: ['内推'] },
    { key: 'sy', name: '孙悦', gender: 'female', email: 'sy@mail.example', phone: '13610000012', company: '某创业公司', title: '前端工程师', years: 2, edu: '大专', school: '上海电子信息职业技术学院', major: '计算机应用', source: 'boss', skills: ['Vue', 'JavaScript'], expected: 20000, location: '上海', summary: '2 年 Vue 前端经验，项目复杂度与岗位要求存在差距。', tags: [] },
    { key: 'ly', name: '李雨', gender: 'female', email: 'ly@mail.example', phone: '13610000013', company: '某互联网公司', title: '测试工程师', years: 3, edu: '本科', school: '上海海事大学', major: '软件工程', source: 'liepin', skills: ['接口自动化', 'Pytest', 'CI/CD'], expected: 22000, current: 19000, location: '上海', summary: '3 年测试经验，熟悉接口自动化与持续集成。', tags: [] },
  ];
  const cands: Record<string, any> = {};
  for (let i = 0; i < candDefs.length; i++) {
    const c = candDefs[i];
    cands[c.key] = await ins(db, 'candidates', {
      tenant_id: tenantId, name: c.name, gender: c.gender, email: c.email, phone: c.phone, current_company: c.company,
      current_title: c.title, years_experience: c.years, education: c.edu, school: c.school, major: c.major, source: c.source,
      resume_summary: c.summary, skills: c.skills, expected_salary: c.expected, current_salary: c.current ?? null, location: c.location,
      avatar_color: colors[(i + 3) % colors.length], tags: c.tags ?? [], custom: c.custom ?? {}, created_at: daysAgo(10 - i * 0.4), updated_at: daysAgo(1),
    });
  }
  type AppDef = { cand: string; req: string; stage: string; source: string; days: number; reason?: string; rejStage?: string };
  const appDefs: AppDef[] = [
    { cand: 'lxd', req: 'REQ-2026-0001', stage: 'applied', source: 'boss', days: 1 },
    { cand: 'csy', req: 'REQ-2026-0001', stage: 'screening', source: 'liepin', days: 2.5 },
    { cand: 'hjw', req: 'REQ-2026-0001', stage: 'offer', source: 'referral', days: 9 },
    { cand: 'lzh', req: 'REQ-2026-0001', stage: 'offer', source: 'headhunter', days: 10 },
    { cand: 'zzx', req: 'REQ-2026-0001', stage: 'rejected', source: 'boss', days: 4, reason: '技术栈与岗位要求匹配度不足', rejStage: 'screening' },
    { cand: 'swt', req: 'REQ-2026-0002', stage: 'interview', source: 'official', days: 6 },
    { cand: 'zyt', req: 'REQ-2026-0002', stage: 'screening', source: 'boss', days: 2 },
    { cand: 'zhr', req: 'REQ-2026-0002', stage: 'applied', source: 'official', days: 0.8 },
    { cand: 'xjy', req: 'REQ-2026-0002', stage: 'offer', source: 'referral', days: 8 },
    { cand: 'wjy', req: 'REQ-2026-0003', stage: 'applied', source: 'boss', days: 1.2 },
    { cand: 'wzh', req: 'REQ-2026-0003', stage: 'interview', source: 'referral', days: 5 },
    { cand: 'sy', req: 'REQ-2026-0003', stage: 'rejected', source: 'boss', days: 3.5, reason: '项目复杂度与经验年限不匹配', rejStage: 'screening' },
    { cand: 'ly', req: 'REQ-2026-0006', stage: 'applied', source: 'liepin', days: 1.5 },
  ];
  const apps: Record<string, any> = {};
  for (const a of appDefs) {
    const status = a.stage === 'rejected' ? 'rejected' : a.stage === 'hired' ? 'hired' : 'active';
    const row = await ins(db, 'applications', {
      tenant_id: tenantId, candidate_id: cands[a.cand].id, requisition_id: reqs[a.req].id, stage: a.stage, status,
      source: a.source, owner_id: users.recruiter.id, rejection_reason: a.reason ?? null, rejection_stage: a.rejStage ?? null,
      applied_at: daysAgo(a.days), stage_changed_at: daysAgo(Math.max(0.2, a.days - 1.5)), created_at: daysAgo(a.days), updated_at: daysAgo(0.3),
    });
    apps[a.cand] = row;
    await ins(db, 'application_events', { tenant_id: tenantId, application_id: row.id, type: 'applied', to_stage: 'applied', note: `通过「${a.source}」渠道投递简历`, actor_id: users.recruiter.id, created_at: daysAgo(a.days) });
    if (a.stage !== 'applied') {
      const path = a.stage === 'rejected' ? ['applied', 'screening', 'rejected'] : ['applied', 'screening', 'interview', 'offer', 'hired'].slice(0, ['applied', 'screening', 'interview', 'offer', 'hired'].indexOf(a.stage) + 1);
      let prev = path[0];
      for (let i = 1; i < path.length; i++) {
        await ins(db, 'application_events', { tenant_id: tenantId, application_id: row.id, type: path[i] === 'rejected' ? 'rejected' : 'stage_change', from_stage: prev, to_stage: path[i], note: path[i] === 'rejected' ? a.reason : path[i] === 'screening' ? '简历初筛通过' : path[i] === 'interview' ? '面试评估通过，进入下一阶段' : path[i] === 'offer' ? '面试通过，进入 Offer 环节' : '完成入职', actor_id: users.recruiter.id, created_at: daysAgo(Math.max(0.2, a.days - i)) });
        prev = path[i];
      }
    }
  }

  // ---------- 面试 & 评估 ----------
  async function addInterview(app: any, round: number, title: string, mode: string, whenIso: string, minutes: number, location: string, interviewers: any[], status: string, evals: any[] = []) {
    const iv = await ins(db, 'interviews', { tenant_id: tenantId, application_id: app.id, round, title, mode, scheduled_at: whenIso, duration_min: minutes, location, interviewer_ids: interviewers.map((u) => u.id), status, notes: null, created_by: users.recruiter.id, created_at: daysAgo(6) });
    for (const ev of evals) {
      await ins(db, 'interview_evaluations', { tenant_id: tenantId, interview_id: iv.id, application_id: app.id, interviewer_id: ev.user.id, overall_score: ev.score, recommendation: ev.rec, strengths: ev.strengths, concerns: ev.concerns ?? null, notes: ev.notes ?? null, submitted_at: ev.at });
    }
    return iv;
  }
  await addInterview(apps.hjw, 1, '技术一面 · 分布式与高可用', 'video', daysAgo(6), 60, '飞书会议', [users.manager, users.recruiter], 'completed', [
    { user: users.manager, score: 5, rec: 'strong_yes', strengths: '基础扎实，对分布式事务与高可用架构有深入实践；问题拆解清晰。', concerns: '对 HR 业务域了解较少，需要 1-2 个月熟悉。', at: daysAgo(6) },
    { user: users.recruiter, score: 4, rec: 'yes', strengths: '沟通表达清晰，求职动机明确，对团队方向认可。', at: daysAgo(6) },
  ]);
  await addInterview(apps.hjw, 2, '技术二面 · 架构设计', 'onsite', daysAgo(3), 75, '上海·张江中心 A 座 12F 昆仑会议室', [users.manager], 'completed', [
    { user: users.manager, score: 4, rec: 'yes', strengths: '架构方案完整，能结合业务权衡一致性与性能；有团队协作意识。', concerns: '希望在稳定性治理上再加强。', at: daysAgo(3) },
  ]);
  await addInterview(apps.lzh, 1, '技术一面 · 领域建模', 'video', daysAgo(7), 60, '飞书会议', [users.manager], 'completed', [
    { user: users.manager, score: 5, rec: 'strong_yes', strengths: 'DDD 实战经验丰富，复杂系统重构思路清晰。', at: daysAgo(7) },
  ]);
  await addInterview(apps.lzh, 2, '技术二面 · 综合评估', 'onsite', daysAgo(5), 60, '上海·张江中心 A 座 12F 昆仑会议室', [users.manager, users.recruiter], 'completed', [
    { user: users.manager, score: 5, rec: 'strong_yes', strengths: '技术深度与业务理解兼具，能独当一面。', at: daysAgo(5) },
    { user: users.recruiter, score: 4, rec: 'yes', strengths: '稳定性好，文化匹配度高。', at: daysAgo(5) },
  ]);
  await addInterview(apps.swt, 1, '业务一面 · AI 产品思维', 'onsite', daysAhead(1), 60, '上海·张江中心 A 座 12F 产品会议室', [users.manager, users.employee], 'scheduled');
  await addInterview(apps.wzh, 1, '技术一面 · 前端工程化', 'video', daysAgo(2), 60, '飞书会议', [users.manager], 'completed', [
    { user: users.manager, score: 4, rec: 'yes', strengths: '工程化与性能优化经验扎实，微前端实践有深度。', concerns: '可视化经验偏少。', at: daysAgo(2) },
  ]);

  // ---------- Offer ----------
  const offer1 = await ins(db, 'offers', {
    tenant_id: tenantId, offer_no: 'OFFER-2026-0001', application_id: apps.lzh.id, candidate_id: cands.lzh.id, requisition_id: reqs['REQ-2026-0001'].id,
    position_id: positions.P001.id, org_unit_id: orgs.rd_plat.id, job_title: '高级后端开发工程师', grade: 'P6', salary_monthly: 43000, salary_months: 16,
    bonus_target: 0, annual_salary: 688000, employment_type: 'full_time', probation_months: 3, planned_hire_date: '2027-01-05', location: '上海',
    status: 'accepted', offer_letter: '刘子豪先生：\n\n我们非常高兴地邀请您加入北辰科技，担任平台研发部「高级后端开发工程师」一职。\n\n您的年度现金薪酬为人民币 688,000 元（月薪 43,000 元 × 16 个月），试用期 3 个月，入职日期为 2027 年 1 月 5 日。\n\n期待与您一起，让每一位奋斗者被看见。', expires_at: daysAhead(3), sent_at: daysAgo(5), responded_at: daysAgo(2), created_by: users.recruiter.id, created_at: daysAgo(6), updated_at: daysAgo(2),
  });
  const offer2 = await ins(db, 'offers', {
    tenant_id: tenantId, offer_no: 'OFFER-2026-0002', application_id: apps.hjw.id, candidate_id: cands.hjw.id, requisition_id: reqs['REQ-2026-0001'].id,
    position_id: positions.P001.id, org_unit_id: orgs.rd_plat.id, job_title: '高级后端开发工程师', grade: 'P6', salary_monthly: 45000, salary_months: 16,
    bonus_target: 0, annual_salary: 720000, employment_type: 'full_time', probation_months: 3, planned_hire_date: '2027-01-12', location: '上海',
    status: 'pending_approval', offer_letter: '黄嘉伟先生：\n\n我们非常高兴地邀请您加入北辰科技，担任平台研发部「高级后端开发工程师」一职。\n\n您的年度现金薪酬为人民币 720,000 元（月薪 45,000 元 × 16 个月），试用期 3 个月，入职日期为 2027 年 1 月 12 日。', expires_at: daysAhead(7), created_by: users.recruiter.id, created_at: hoursAgo(5), updated_at: hoursAgo(5),
  });
  const offer3 = await ins(db, 'offers', {
    tenant_id: tenantId, offer_no: 'OFFER-2026-0003', application_id: apps.xjy.id, candidate_id: cands.xjy.id, requisition_id: reqs['REQ-2026-0002'].id,
    position_id: positions.P003.id, org_unit_id: orgs.rd_pd.id, job_title: '产品经理（AI 方向）', grade: 'P6', salary_monthly: 36000, salary_months: 15,
    bonus_target: 0, annual_salary: 540000, employment_type: 'full_time', probation_months: 3, planned_hire_date: '2027-01-19', location: '上海',
    status: 'sent', offer_letter: '许静怡女士：\n\n我们非常高兴地邀请您加入北辰科技，担任产品设计部「产品经理（AI 方向）」一职。\n\n您的年度现金薪酬为人民币 540,000 元（月薪 36,000 元 × 15 个月），试用期 3 个月，入职日期为 2027 年 1 月 19 日。\n\n期待与你一起定义 AI 时代的 HR 产品。', expires_at: daysAhead(6), sent_at: daysAgo(1), created_by: users.recruiter.id, created_at: daysAgo(3), updated_at: daysAgo(1),
  });

  // ---------- P1 打磨演示数据：标签字典 / Offer 模板 / 消息投递 / 简历附件 ----------
  try {
    // 标签字典
    const tagDefs = [
      { name: '高潜人才', color: '#4f46e5', category: 'skill', description: '面试评估 5 分及以上，需重点跟进' },
      { name: '大厂背景', color: '#0891b2', category: 'source', description: '一线大厂背景' },
      { name: '内推', color: '#059669', category: 'source', description: '由公司员工内推进入流程' },
      { name: '猎头推荐', color: '#d97706', category: 'source', description: '猎头渠道推荐' },
      { name: 'AI 背景', color: '#7c3aed', category: 'skill', description: '有大模型 / Agent 相关经历' },
      { name: '可立即到岗', color: '#dc2626', category: 'level', description: '离职周期 2 周以内' },
      { name: '重点跟进', color: '#db2777', category: 'custom', description: '本周需要推进下一步动作' },
      { name: '硕士', color: '#2563eb', category: 'level', description: '硕士及以上学历' },
    ];
    for (const t of tagDefs) {
      await ins(db, 'candidate_tags', {
        tenant_id: tenantId, name: t.name, color: t.color, category: t.category, description: t.description,
        created_by: users.recruiter.id, created_at: daysAgo(6), updated_at: daysAgo(6),
      });
    }
    // 给部分候选人补充标签（演示批量打标签与按标签检索）
    const extraTags: Record<string, string[]> = {
      lzh: ['高潜人才', '可立即到岗'],
      hjw: ['高潜人才', '重点跟进'],
      swt: ['AI 背景', '重点跟进'],
      csy: ['可立即到岗'],
      wzh: ['高潜人才'],
      lxd: ['重点跟进'],
    };
    for (const [key, add] of Object.entries(extraTags)) {
      const merged = Array.from(new Set([...(cands[key].tags as string[] ?? []), ...add]));
      await db.query('UPDATE candidates SET tags=$2::jsonb WHERE id=$1', [cands[key].id, JSON.stringify(merged)]);
      cands[key].tags = merged;
    }

    // Offer 模板
    const offerTplDefs = [
      {
        name: '标准研发岗 Offer', job_title: '高级后端开发工程师', grade: 'P6', salary_monthly: 40000, salary_months: 16, bonus_target: 0,
        employment_type: 'full_time', probation_months: 3, location: '上海', validity_days: 7,
        body_template: '{{姓名}} 您好：\n\n我们非常高兴地邀请您加入北辰科技，担任{{职位}}一职。\n\n您的年度现金薪酬为人民币 {{年薪}} 元（月薪 {{月薪}} 元），预计入职日期 {{入职日期}}，本 Offer 自发出之日起 {{有效期}} 天内有效。\n\n期待与您一起，让每一位奋斗者被看见。',
      },
      {
        name: '产品岗 Offer', job_title: '产品经理（AI 方向）', grade: 'P6', salary_monthly: 35000, salary_months: 15, bonus_target: 0,
        employment_type: 'full_time', probation_months: 3, location: '上海', validity_days: 7,
        body_template: '{{姓名}} 您好：\n\n我们非常高兴地邀请您加入北辰科技，担任{{职位}}一职。\n\n您的年度现金薪酬为人民币 {{年薪}} 元（月薪 {{月薪}} 元），预计入职日期 {{入职日期}}，本 Offer 自发出之日起 {{有效期}} 天内有效。\n\n期待与你一起定义 AI 时代的 HR 产品。',
      },
      {
        name: '初级岗位 Offer', job_title: '前端开发工程师', grade: 'P5', salary_monthly: 25000, salary_months: 14, bonus_target: 20000,
        employment_type: 'full_time', probation_months: 3, location: '上海', validity_days: 5,
        body_template: '{{姓名}} 您好：\n\n我们非常高兴地邀请您加入北辰科技，担任{{职位}}一职。\n\n您的年度现金薪酬为人民币 {{年薪}} 元（月薪 {{月薪}} 元），预计入职日期 {{入职日期}}，本 Offer 自发出之日起 {{有效期}} 天内有效。\n\n期待与您一起成长。',
      },
    ];
    for (const t of offerTplDefs) {
      await ins(db, 'offer_templates', {
        tenant_id: tenantId, name: t.name, job_title: t.job_title, grade: t.grade, salary_monthly: t.salary_monthly,
        salary_months: t.salary_months, bonus_target: t.bonus_target, employment_type: t.employment_type,
        probation_months: t.probation_months, location: t.location, validity_days: t.validity_days, body_template: t.body_template,
        created_by: users.recruiter.id, created_at: daysAgo(5), updated_at: daysAgo(5),
      });
    }

    // 消息投递记录（覆盖站内 / 邮件 / 短信 / 企微 与 全部状态）
    const msgDefs: Array<Record<string, any>> = [
      { channel: 'email', category: 'offer', target_type: 'candidate', target_id: cands.lzh.id, target_name: '刘子豪', subject: 'Offer：高级后端开发工程师', body: '刘子豪先生：我们非常高兴地邀请您加入北辰科技……', status: 'sent', provider: 'local-sim', source: 'offer_batch', sent_at: daysAgo(5), read_at: daysAgo(4), created_at: daysAgo(5) },
      { channel: 'email', category: 'interview', target_type: 'candidate', target_id: cands.xjy.id, target_name: '许静怡', subject: '面试邀请：业务一面', body: '许静怡女士：恭喜通过简历初筛，请于明天 10:00 参加业务一面……', status: 'sent', provider: 'local-sim', source: 'manual', sent_at: daysAgo(1), created_at: daysAgo(1) },
      { channel: 'internal', category: 'interview', target_type: 'candidate', target_id: cands.hjw.id, target_name: '黄嘉伟', subject: '技术二面已通过', body: '技术二面 5 分通过，已进入 Offer 环节，请准备审批材料。', status: 'read', provider: 'internal', source: 'manual', sent_at: daysAgo(2), read_at: daysAgo(2), created_at: daysAgo(2) },
      { channel: 'internal', category: 'requisition', target_type: 'user', target_id: users.manager.id, target_name: '王磊', subject: '招聘需求待分配', body: 'REQ-2026-0003「前端开发工程师」已发布，等待用人部门确认候选人。', status: 'sent', provider: 'internal', source: 'manual', sent_at: daysAgo(3), created_at: daysAgo(3) },
      { channel: 'sms', category: 'interview', target_type: 'candidate', target_id: cands.swt.id, target_name: '苏婉婷', subject: '面试提醒', body: '【北辰科技】苏婉婷您好，明日 10:00 业务一面，地点 上海·张江中心 A 座 12F 产品会议室。', status: 'sent', provider: 'local-sim', source: 'manual', sent_at: hoursAgo(3), created_at: hoursAgo(3) },
      { channel: 'sms', category: 'other', target_type: 'candidate', target_id: cands.zzx.id, target_name: '张子轩', subject: '简历已收到', body: '【北辰科技】张子轩您好，我们已收到您的简历，评估后会与您联系。', status: 'failed', provider: 'local-sim', error: '短信网关返回 502，消息未送达', source: 'manual', created_at: daysAgo(4) },
      { channel: 'wecom', category: 'onboarding', target_type: 'candidate', target_id: cands.lzh.id, target_name: '刘子豪', subject: '入职材料提醒', body: '请在 2026-12-20 前提交身份证、学历证明与离职证明。', status: 'queued', provider: 'local-sim', source: 'manual', created_at: hoursAgo(6) },
      { channel: 'wecom', category: 'onboarding', target_type: 'employee', target_id: emps['EMP-0016'].id, target_name: '杨帆', subject: '入职引导安排', body: '欢迎加入北辰科技，入职引导与新人培训已排期。', status: 'sent', provider: 'local-sim', source: 'manual', sent_at: daysAgo(1), read_at: daysAgo(1), created_at: daysAgo(1) },
    ];
    for (const m of msgDefs) {
      await ins(db, 'message_deliveries', { tenant_id: tenantId, ...m, created_by: users.recruiter.id });
    }

    // 简历附件（写入真实文件，保证下载可用）
    const uploadDir = path.join(ROOT_DIR, 'data', 'uploads', tenantId);
    fs.mkdirSync(uploadDir, { recursive: true });
    const attachDefs = [
      {
        cand: 'lzh', kind: 'resume', file_name: '刘子豪-简历.txt',
        content: '刘子豪\n邮箱：lzh@mail.example\n电话：13610000004\n7 年后端研发经验，本科毕业于北京航空航天大学软件工程专业。\n技能：Java、DDD、PostgreSQL、高可用架构、分布式系统。\n现任美团后端技术专家，主导本地生活核心交易系统重构。\n期望职位：高级后端开发工程师。',
        parsed_summary: '刘子豪（13610000004 / lzh@mail.example）：本科，7 年经验；命中技能 Java、DDD、PostgreSQL、分布式系统。',
      },
      {
        cand: 'swt', kind: 'portfolio', file_name: '苏婉婷-作品集.md',
        content: '# 苏婉婷 · AI 产品作品集\n\n邮箱：swt@mail.example  电话：13610000006\n\n## 主导项目\n- 大模型客服平台：Agent 编排与效果评估体系\n- 招聘智能体：JD 生成与简历解析\n\n技能：AI 产品、Agent、需求分析、数据分析。5 年经验，硕士（同济大学）。',
        parsed_summary: '苏婉婷（13610000006 / swt@mail.example）：硕士，5 年经验；命中技能 AI 产品、Agent、需求分析、数据分析。',
      },
    ];
    for (const a of attachDefs) {
      const stored = `${cands[a.cand].id.slice(0, 8)}-${Date.now()}${path.extname(a.file_name)}`;
      const abs = path.join(uploadDir, stored);
      fs.writeFileSync(abs, a.content, 'utf8');
      await ins(db, 'candidate_attachments', {
        tenant_id: tenantId, candidate_id: cands[a.cand].id, kind: a.kind, file_name: a.file_name, stored_name: stored,
        mime_type: a.kind === 'portfolio' ? 'text/markdown' : 'text/plain', size_bytes: Buffer.byteLength(a.content, 'utf8'),
        storage_path: `data/uploads/${tenantId}/${stored}`, sha256: crypto.createHash('sha256').update(a.content).digest('hex'),
        parsed_summary: a.parsed_summary, uploaded_by: users.recruiter.id, created_at: daysAgo(3),
      });
    }
  } catch (err) {
    console.warn('[seed] P1 打磨演示数据写入失败（不影响其余演示数据）:', err);
  }

  // Offer 2 的审批流实例（停在用人部门负责人王磊）
  const wfOffer = await ins(db, 'workflow_instances', {
    tenant_id: tenantId, definition_id: (await db.one(`SELECT id FROM workflow_definitions WHERE tenant_id=$1 AND code='offer_approval'`, [tenantId])).id,
    definition_code: 'offer_approval', entity_type: 'offer', entity_id: offer2.id, title: 'Offer 审批：黄嘉伟 · 高级后端开发工程师',
    summary: '平台研发部 · 年薪 72.0 万 · 预计 2027-01-12 入职', status: 'running', current_step: 0, applicant_id: users.recruiter.id,
    payload: { annual_salary: 720000, hiring_manager_id: emps['EMP-0004'].id, offer_no: 'OFFER-2026-0002', candidate_name: '黄嘉伟' },
    created_at: hoursAgo(5), updated_at: hoursAgo(5),
  });
  await ins(db, 'workflow_events', { tenant_id: tenantId, instance_id: wfOffer.id, actor_id: users.recruiter.id, action: 'submit', step_name: null, comment: '平台研发部 · 年薪 72.0 万 · 预计 2027-01-12 入职', created_at: hoursAgo(5) });
  await ins(db, 'workflow_tasks', { tenant_id: tenantId, instance_id: wfOffer.id, step_index: 0, step_key: 'hiring_manager', step_name: '用人部门负责人审批', assignee_user_id: users.manager.id, status: 'pending', created_at: hoursAgo(5) });

  // ---------- 入职 ----------
  const onb = await ins(db, 'onboarding_cases', {
    tenant_id: tenantId, case_no: 'ONB-2026-0001', candidate_id: cands.lzh.id, application_id: apps.lzh.id, offer_id: offer1.id,
    name: '刘子豪', email: cands.lzh.email, phone: cands.lzh.phone, position_id: positions.P001.id, org_unit_id: orgs.rd_plat.id,
    manager_id: emps['EMP-0004'].id, job_title: '高级后端开发工程师', planned_hire_date: '2027-01-05', status: 'in_progress', created_at: daysAgo(2), updated_at: daysAgo(0.5),
  });
  const onbTasks = [
    ['提交入职材料（身份证、学历证明、离职证明）', 'docs', 'candidate', '2026-12-20', 'done'],
    ['完成背景调查', 'docs', 'hr', '2026-12-22', 'done'],
    ['签订劳动合同与保密协议', 'admin', 'hr', '2027-01-05', 'todo'],
    ['开通邮箱与系统账号', 'it', 'it', '2027-01-04', 'todo'],
    ['配置办公设备与工位', 'it', 'admin', '2027-01-04', 'todo'],
    ['入职引导与新人培训', 'training', 'manager', '2027-01-05', 'todo'],
  ];
  let order = 0;
  for (const [title, category, role, due, status] of onbTasks) {
    await ins(db, 'onboarding_tasks', { tenant_id: tenantId, case_id: onb.id, title, category, assignee_role: role, due_date: due, status, sort_order: order++, completed_at: status === 'done' ? daysAgo(1) : null });
  }

  // ---------- 通知 ----------
  await ins(db, 'notifications', { tenant_id: tenantId, user_id: users.manager.id, type: 'approval', title: '待你审批：Offer 审批：黄嘉伟 · 高级后端开发工程师', body: '苏明 提交的 Offer 审批等待你处理 · 用人部门负责人审批', link: `/recruiting/offers?focus=${offer2.id}`, created_at: hoursAgo(5) });
  await ins(db, 'notifications', { tenant_id: tenantId, user_id: users.recruiter.id, type: 'success', title: '刘子豪已接受 Offer', body: 'Offer OFFER-2026-0001 已被候选人接受，入职流程已自动创建。', link: `/onboarding?focus=${onb.id}`, created_at: daysAgo(2) });
  await ins(db, 'notifications', { tenant_id: tenantId, user_id: users.recruiter.id, type: 'info', title: '面试提醒：苏婉婷 · 业务一面', body: '明天 10:00 · 上海·张江中心 A 座 12F 产品会议室', link: `/recruiting/pipeline?requisition=${reqs['REQ-2026-0002'].id}`, created_at: hoursAgo(3) });
  await ins(db, 'notifications', { tenant_id: tenantId, user_id: users.hr.id, type: 'info', title: '王芳的试用期即将到期', body: '王芳（前端组）将于 2027-02-15 试用期满，请及时安排转正评估。', link: '/employees', created_at: hoursAgo(8) });
  await ins(db, 'notifications', { tenant_id: tenantId, user_id: users.employee.id, type: 'info', title: '欢迎使用北辰 HR', body: '你可以在「员工档案」中查看个人任职信息，在「组织架构」中了解团队。', link: '/dashboard', created_at: daysAgo(1) });

  // ---------- 审计日志（近期动态） ----------
  const audits = [
    ['workflow.submit', 'offer', offer2.id, '苏明 提交 Offer 审批：黄嘉伟 · 高级后端开发工程师', { annual_salary: 720000 }, hoursAgo(5)],
    ['offer.accepted', 'offer', offer1.id, '候选人刘子豪已接受 Offer OFFER-2026-0001', { offer_no: 'OFFER-2026-0001' }, daysAgo(2)],
    ['onboarding.task_done', 'onboarding_case', onb.id, '完成入职任务「完成背景调查」', { case_no: 'ONB-2026-0001' }, daysAgo(0.8)],
    ['interview.evaluated', 'application', apps.hjw.id, '王磊 提交面试评估：黄嘉伟 · 技术二面（4 分 / 通过）', { score: 4 }, daysAgo(3)],
    ['employee.hired', 'employee', emps['EMP-0016'].id, '杨帆 完成入职，加入商务拓展部', { employee_no: 'EMP-0016' }, daysAgo(16)],
    ['employee.hired', 'employee', emps['EMP-0013'].id, '王芳 完成入职，加入前端组', { employee_no: 'EMP-0013' }, daysAgo(32)],
    ['requisition.published', 'requisition', reqs['REQ-2026-0003'].id, '招聘需求 REQ-2026-0003「前端开发工程师」审批通过并发布', {}, daysAgo(4)],
  ];
  for (const [action, entityType, entityId, summary, detail, createdAt] of audits as any[]) {
    await ins(db, 'audit_logs', { tenant_id: tenantId, actor_id: users.recruiter.id, actor_name: '苏明', action, entity_type: entityType, entity_id: entityId, summary, detail, created_at: createdAt });
  }

  // ---------- P2：考勤 / 薪酬 / 绩效 / 培训 演示数据 ----------
  await seedP2(db, tenantId);

  return { tenantId, users };
}

async function main() {
  const db = await createDb();
  await dropAll(db);
  await migrate(db);
  const { tenantId } = await seedDemo(db);
  console.log('✓ demo data seeded for tenant', tenantId);
  console.log('  accounts: admin@beichen.demo / hr@beichen.demo / recruiter@beichen.demo / manager@beichen.demo / employee@beichen.demo');
  console.log('  password: demo1234');
  await db.close();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
