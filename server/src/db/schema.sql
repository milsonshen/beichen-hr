-- =====================================================================
-- 北辰 HR · 数据库 Schema（PostgreSQL 19 方言，兼容 PGlite / 标准 PostgreSQL）
-- 约定：所有业务表带 tenant_id；所有写操作在应用层记录审计；组织人事变更带生效日期与历史。
-- =====================================================================

-- ---------- 租户 / 账号 / 权限 ----------
CREATE TABLE IF NOT EXISTS tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  code text NOT NULL UNIQUE,
  plan text NOT NULL DEFAULT 'enterprise',
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  description text,
  is_system boolean NOT NULL DEFAULT false,
  data_scope text NOT NULL DEFAULT 'self' CHECK (data_scope IN ('all', 'org', 'self')),
  permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code)
);

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email text NOT NULL,
  name text NOT NULL,
  password_hash text NOT NULL,
  title text,
  phone text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, email)
);
CREATE INDEX IF NOT EXISTS users_email_idx ON users (lower(email));

CREATE TABLE IF NOT EXISTS user_roles (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id uuid NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, role_id)
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- 组织 / 职位 ----------
CREATE TABLE IF NOT EXISTS org_units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  type text NOT NULL DEFAULT 'department' CHECK (type IN ('company', 'division', 'department', 'team')),
  parent_id uuid REFERENCES org_units(id) ON DELETE RESTRICT,
  path text NOT NULL DEFAULT '',
  depth int NOT NULL DEFAULT 0,
  leader_id uuid,
  sort_order int NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  effective_from date NOT NULL DEFAULT current_date,
  description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code)
);
CREATE INDEX IF NOT EXISTS org_units_parent_idx ON org_units (tenant_id, parent_id);
CREATE INDEX IF NOT EXISTS org_units_path_idx ON org_units (tenant_id, path);

-- 组织单元历史版本：每次变更关闭旧版本并写入新版本
CREATE TABLE IF NOT EXISTS org_unit_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  org_unit_id uuid NOT NULL REFERENCES org_units(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  type text NOT NULL,
  parent_id uuid,
  path text,
  leader_id uuid,
  sort_order int,
  status text,
  effective_from date,
  description text,
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_to timestamptz,
  changed_by uuid
);
CREATE INDEX IF NOT EXISTS org_unit_history_idx ON org_unit_history (org_unit_id, valid_from DESC);

CREATE TABLE IF NOT EXISTS positions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  family text NOT NULL DEFAULT 'general',
  grade text,
  rank int,
  description text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code)
);

-- ---------- 员工主数据（带生效日期的任职历史） ----------
CREATE TABLE IF NOT EXISTS employees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_no text NOT NULL,
  name text NOT NULL,
  gender text CHECK (gender IN ('male', 'female', 'other')),
  phone text,
  email text,
  id_type text,
  id_number text,
  birth_date date,
  education text,
  school text,
  major text,
  hire_date date NOT NULL,
  employment_type text NOT NULL DEFAULT 'full_time' CHECK (employment_type IN ('full_time', 'part_time', 'intern', 'dispatch')),
  status text NOT NULL DEFAULT 'probation' CHECK (status IN ('probation', 'active', 'leave', 'terminated')),
  work_location text,
  avatar_color text,
  emergency_contact text,
  emergency_phone text,
  current_org_unit_id uuid REFERENCES org_units(id),
  current_position_id uuid REFERENCES positions(id),
  current_manager_id uuid REFERENCES employees(id),
  grade text,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  custom jsonb NOT NULL DEFAULT '{}'::jsonb,
  terminated_at date,
  termination_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, employee_no)
);
CREATE INDEX IF NOT EXISTS employees_org_idx ON employees (tenant_id, current_org_unit_id);
CREATE INDEX IF NOT EXISTS employees_status_idx ON employees (tenant_id, status);

CREATE TABLE IF NOT EXISTS employee_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  org_unit_id uuid REFERENCES org_units(id),
  position_id uuid REFERENCES positions(id),
  manager_id uuid REFERENCES employees(id),
  job_title text,
  grade text,
  employment_type text,
  effective_from date NOT NULL,
  effective_to date,
  change_type text NOT NULL DEFAULT 'hire' CHECK (change_type IN ('hire', 'transfer', 'promotion', 'demotion', 'regularization', 'termination', 'adjustment')),
  change_reason text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS employee_assignments_idx ON employee_assignments (employee_id, effective_from DESC);

CREATE TABLE IF NOT EXISTS employee_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  title text NOT NULL,
  description text,
  effective_date date,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS employee_events_idx ON employee_events (employee_id, created_at DESC);

-- ---------- 平台：自定义字段 / 审批流 / 审计 / 通知 / 序列 ----------
CREATE TABLE IF NOT EXISTS custom_fields (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  entity_type text NOT NULL CHECK (entity_type IN ('employee', 'candidate', 'job_requisition')),
  key text NOT NULL,
  label text NOT NULL,
  field_type text NOT NULL DEFAULT 'text' CHECK (field_type IN ('text', 'textarea', 'number', 'date', 'select', 'boolean')),
  options jsonb NOT NULL DEFAULT '[]'::jsonb,
  required boolean NOT NULL DEFAULT false,
  sort_order int NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, entity_type, key)
);

CREATE TABLE IF NOT EXISTS workflow_definitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  entity_type text NOT NULL,
  description text,
  steps jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code)
);

CREATE TABLE IF NOT EXISTS workflow_instances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  definition_id uuid REFERENCES workflow_definitions(id),
  definition_code text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  title text NOT NULL,
  summary text,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'approved', 'rejected', 'withdrawn')),
  current_step int NOT NULL DEFAULT 0,
  applicant_id uuid REFERENCES users(id),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS workflow_instances_entity_idx ON workflow_instances (tenant_id, entity_type, entity_id);
CREATE INDEX IF NOT EXISTS workflow_instances_applicant_idx ON workflow_instances (tenant_id, applicant_id, status);

CREATE TABLE IF NOT EXISTS workflow_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  instance_id uuid NOT NULL REFERENCES workflow_instances(id) ON DELETE CASCADE,
  step_index int NOT NULL,
  step_key text,
  step_name text NOT NULL,
  assignee_user_id uuid NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled', 'skipped')),
  comment text,
  acted_at timestamptz,
  is_add_sign boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS workflow_tasks_assignee_idx ON workflow_tasks (tenant_id, assignee_user_id, status);
CREATE INDEX IF NOT EXISTS workflow_tasks_instance_idx ON workflow_tasks (instance_id, step_index);

CREATE TABLE IF NOT EXISTS workflow_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  instance_id uuid NOT NULL REFERENCES workflow_instances(id) ON DELETE CASCADE,
  actor_id uuid,
  action text NOT NULL,
  step_name text,
  comment text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  actor_id uuid,
  actor_name text,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  summary text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_logs_tenant_idx ON audit_logs (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_entity_idx ON audit_logs (tenant_id, entity_type, entity_id);

CREATE TABLE IF NOT EXISTS notifications (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type text NOT NULL DEFAULT 'info',
  title text NOT NULL,
  body text,
  link text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications (tenant_id, user_id, read_at);

CREATE TABLE IF NOT EXISTS sequences (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  value int NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, name)
);

-- ---------- 招聘：需求 / 候选人 / 申请 / 面试 / Offer ----------
CREATE TABLE IF NOT EXISTS job_requisitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  req_no text NOT NULL,
  title text NOT NULL,
  org_unit_id uuid REFERENCES org_units(id),
  position_id uuid REFERENCES positions(id),
  grade text,
  headcount int NOT NULL DEFAULT 1 CHECK (headcount > 0),
  filled_count int NOT NULL DEFAULT 0,
  employment_type text NOT NULL DEFAULT 'full_time' CHECK (employment_type IN ('full_time', 'part_time', 'intern', 'dispatch')),
  location text,
  salary_min int,
  salary_max int,
  salary_currency text NOT NULL DEFAULT 'CNY',
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal', 'high', 'urgent')),
  reason text NOT NULL DEFAULT 'new_headcount',
  job_description text,
  requirements text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'open', 'paused', 'closed', 'rejected', 'cancelled')),
  owner_id uuid REFERENCES users(id),
  hiring_manager_id uuid REFERENCES employees(id),
  expected_onboard_date date,
  custom jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  UNIQUE (tenant_id, req_no)
);
CREATE INDEX IF NOT EXISTS job_requisitions_status_idx ON job_requisitions (tenant_id, status);

CREATE TABLE IF NOT EXISTS candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  gender text CHECK (gender IN ('male', 'female', 'other')),
  email text,
  phone text,
  current_company text,
  current_title text,
  years_experience real,
  education text,
  school text,
  major text,
  source text NOT NULL DEFAULT 'other',
  resume_summary text,
  skills jsonb NOT NULL DEFAULT '[]'::jsonb,
  expected_salary int,
  current_salary int,
  location text,
  avatar_color text,
  tags jsonb NOT NULL DEFAULT '[]'::jsonb,
  custom jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS candidates_tenant_idx ON candidates (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  requisition_id uuid NOT NULL REFERENCES job_requisitions(id) ON DELETE CASCADE,
  stage text NOT NULL DEFAULT 'applied' CHECK (stage IN ('applied', 'screening', 'interview', 'offer', 'hired', 'rejected', 'withdrawn')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'rejected', 'withdrawn', 'hired')),
  source text,
  owner_id uuid REFERENCES users(id),
  rejection_reason text,
  rejection_stage text,
  applied_at timestamptz NOT NULL DEFAULT now(),
  stage_changed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (candidate_id, requisition_id)
);
CREATE INDEX IF NOT EXISTS applications_req_idx ON applications (tenant_id, requisition_id, stage);

CREATE TABLE IF NOT EXISTS application_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  type text NOT NULL,
  from_stage text,
  to_stage text,
  note text,
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS application_events_idx ON application_events (application_id, created_at DESC);

CREATE TABLE IF NOT EXISTS interviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  round int NOT NULL DEFAULT 1,
  title text NOT NULL,
  mode text NOT NULL DEFAULT 'onsite' CHECK (mode IN ('onsite', 'video', 'phone')),
  scheduled_at timestamptz NOT NULL,
  duration_min int NOT NULL DEFAULT 60,
  location text,
  interviewer_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed', 'cancelled', 'no_show')),
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS interviews_app_idx ON interviews (application_id, scheduled_at);

CREATE TABLE IF NOT EXISTS interview_evaluations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  interview_id uuid NOT NULL REFERENCES interviews(id) ON DELETE CASCADE,
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  interviewer_id uuid NOT NULL REFERENCES users(id),
  overall_score int NOT NULL CHECK (overall_score BETWEEN 1 AND 5),
  recommendation text NOT NULL CHECK (recommendation IN ('strong_yes', 'yes', 'neutral', 'no', 'strong_no')),
  strengths text,
  concerns text,
  notes text,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (interview_id, interviewer_id)
);

CREATE TABLE IF NOT EXISTS offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  offer_no text NOT NULL,
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  candidate_id uuid NOT NULL REFERENCES candidates(id),
  requisition_id uuid REFERENCES job_requisitions(id),
  position_id uuid REFERENCES positions(id),
  org_unit_id uuid REFERENCES org_units(id),
  job_title text NOT NULL,
  grade text,
  salary_monthly int NOT NULL,
  salary_months int NOT NULL DEFAULT 12,
  bonus_target int NOT NULL DEFAULT 0,
  annual_salary int NOT NULL DEFAULT 0,
  employment_type text NOT NULL DEFAULT 'full_time',
  probation_months int NOT NULL DEFAULT 3,
  planned_hire_date date NOT NULL,
  location text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'approved', 'rejected', 'sent', 'accepted', 'declined', 'withdrawn')),
  offer_letter text,
  expires_at timestamptz,
  sent_at timestamptz,
  responded_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, offer_no)
);
CREATE INDEX IF NOT EXISTS offers_status_idx ON offers (tenant_id, status);

-- ---------- P1 打磨：候选人附件 / 候选人标签 / Offer 模板 / 消息投递 ----------
CREATE TABLE IF NOT EXISTS candidate_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'resume' CHECK (kind IN ('resume', 'portfolio', 'other')),
  file_name text NOT NULL,
  stored_name text NOT NULL,
  mime_type text NOT NULL DEFAULT 'application/octet-stream',
  size_bytes int NOT NULL DEFAULT 0,
  storage_path text NOT NULL,
  sha256 text,
  parsed_summary text,
  uploaded_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS candidate_attachments_cand_idx ON candidate_attachments (tenant_id, candidate_id, created_at DESC);

CREATE TABLE IF NOT EXISTS candidate_tags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  color text NOT NULL DEFAULT '#4f46e5',
  category text NOT NULL DEFAULT 'custom' CHECK (category IN ('skill', 'source', 'level', 'custom')),
  description text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);
CREATE INDEX IF NOT EXISTS candidate_tags_tenant_idx ON candidate_tags (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS offer_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  job_title text NOT NULL,
  grade text,
  salary_monthly int NOT NULL DEFAULT 0,
  salary_months int NOT NULL DEFAULT 12,
  bonus_target int NOT NULL DEFAULT 0,
  employment_type text NOT NULL DEFAULT 'full_time',
  probation_months int NOT NULL DEFAULT 3,
  location text,
  validity_days int NOT NULL DEFAULT 7,
  body_template text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);
CREATE INDEX IF NOT EXISTS offer_templates_tenant_idx ON offer_templates (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS message_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  channel text NOT NULL DEFAULT 'internal' CHECK (channel IN ('internal', 'email', 'sms', 'wecom')),
  category text NOT NULL DEFAULT 'other',
  target_type text NOT NULL DEFAULT 'candidate' CHECK (target_type IN ('candidate', 'employee', 'user', 'requisition')),
  target_id uuid,
  target_name text,
  subject text,
  body text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'read')),
  provider text,
  error text,
  source text NOT NULL DEFAULT 'manual',
  sent_at timestamptz,
  read_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS message_deliveries_idx ON message_deliveries (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS message_deliveries_status_idx ON message_deliveries (tenant_id, status);

-- ---------- 入职 ----------
CREATE TABLE IF NOT EXISTS onboarding_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  case_no text NOT NULL,
  candidate_id uuid REFERENCES candidates(id),
  application_id uuid REFERENCES applications(id),
  offer_id uuid REFERENCES offers(id),
  employee_id uuid REFERENCES employees(id),
  name text NOT NULL,
  email text,
  phone text,
  position_id uuid REFERENCES positions(id),
  org_unit_id uuid REFERENCES org_units(id),
  manager_id uuid REFERENCES employees(id),
  job_title text,
  planned_hire_date date NOT NULL,
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('pending', 'in_progress', 'completed', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (tenant_id, case_no)
);

CREATE TABLE IF NOT EXISTS onboarding_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  case_id uuid NOT NULL REFERENCES onboarding_cases(id) ON DELETE CASCADE,
  title text NOT NULL,
  category text NOT NULL DEFAULT 'admin',
  assignee_role text,
  due_date date,
  status text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'done')),
  sort_order int NOT NULL DEFAULT 0,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS onboarding_tasks_case_idx ON onboarding_tasks (case_id, sort_order);

-- =====================================================================
-- P2 · 员工全生命周期：考勤排班、薪酬福利、绩效 OKR、培训学习、员工自助
-- =====================================================================

-- ---------- 考勤与排班 ----------
CREATE TABLE IF NOT EXISTS attendance_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  start_time text NOT NULL DEFAULT '09:00',
  end_time text NOT NULL DEFAULT '18:00',
  break_minutes int NOT NULL DEFAULT 60,
  grace_minutes int NOT NULL DEFAULT 10,
  color text NOT NULL DEFAULT '#4f46e5',
  is_default boolean NOT NULL DEFAULT false,
  is_rest boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code)
);

CREATE TABLE IF NOT EXISTS attendance_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  work_date date NOT NULL,
  shift_id uuid NOT NULL REFERENCES attendance_shifts(id),
  note text,
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, work_date)
);
CREATE INDEX IF NOT EXISTS attendance_schedules_date_idx ON attendance_schedules (tenant_id, work_date);

CREATE TABLE IF NOT EXISTS attendance_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  work_date date NOT NULL,
  clock_in timestamptz,
  clock_out timestamptz,
  status text NOT NULL DEFAULT 'normal' CHECK (status IN ('normal', 'late', 'early_leave', 'absent', 'leave', 'rest', 'overtime', 'remote')),
  source text NOT NULL DEFAULT 'clock',
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, work_date)
);
CREATE INDEX IF NOT EXISTS attendance_records_date_idx ON attendance_records (tenant_id, work_date);

CREATE TABLE IF NOT EXISTS employee_leave_balances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  year int NOT NULL,
  annual_total numeric(5,1) NOT NULL DEFAULT 10,
  comp_total numeric(5,1) NOT NULL DEFAULT 2,
  sick_total numeric(5,1) NOT NULL DEFAULT 6,
  UNIQUE (employee_id, year)
);

CREATE TABLE IF NOT EXISTS attendance_leave_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  request_no text NOT NULL,
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  leave_type text NOT NULL CHECK (leave_type IN ('annual', 'sick', 'personal', 'marriage', 'maternity', 'compensatory', 'other')),
  start_date date NOT NULL,
  end_date date NOT NULL,
  days numeric(5,1) NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  approver_id uuid REFERENCES users(id),
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, request_no)
);
CREATE INDEX IF NOT EXISTS attendance_leave_emp_idx ON attendance_leave_requests (tenant_id, employee_id, start_date);

-- ---------- 薪酬核算 ----------
CREATE TABLE IF NOT EXISTS employee_salaries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  base_salary numeric(12,2) NOT NULL DEFAULT 0,
  post_allowance numeric(12,2) NOT NULL DEFAULT 0,
  performance_bonus numeric(12,2) NOT NULL DEFAULT 0,
  social_base numeric(12,2) NOT NULL DEFAULT 0,
  housing_base numeric(12,2) NOT NULL DEFAULT 0,
  special_deduction numeric(12,2) NOT NULL DEFAULT 0,
  bank_name text,
  bank_last4 text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id)
);

CREATE TABLE IF NOT EXISTS payroll_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  period text NOT NULL CHECK (period ~ '^[0-9]{4}-[0-9]{2}$'),
  name text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'calculated', 'confirmed', 'paid')),
  employee_count int NOT NULL DEFAULT 0,
  gross_total numeric(14,2) NOT NULL DEFAULT 0,
  deduction_total numeric(14,2) NOT NULL DEFAULT 0,
  net_total numeric(14,2) NOT NULL DEFAULT 0,
  company_cost numeric(14,2) NOT NULL DEFAULT 0,
  tax_total numeric(14,2) NOT NULL DEFAULT 0,
  note text,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  calculated_at timestamptz,
  confirmed_at timestamptz,
  paid_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, period)
);

CREATE TABLE IF NOT EXISTS payroll_payslips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  run_id uuid NOT NULL REFERENCES payroll_runs(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  employee_no text NOT NULL,
  employee_name text NOT NULL,
  org_name text,
  position_title text,
  base_salary numeric(12,2) NOT NULL DEFAULT 0,
  post_allowance numeric(12,2) NOT NULL DEFAULT 0,
  performance_bonus numeric(12,2) NOT NULL DEFAULT 0,
  overtime_pay numeric(12,2) NOT NULL DEFAULT 0,
  bonus numeric(12,2) NOT NULL DEFAULT 0,
  gross_total numeric(12,2) NOT NULL DEFAULT 0,
  social_insurance numeric(12,2) NOT NULL DEFAULT 0,
  housing_fund numeric(12,2) NOT NULL DEFAULT 0,
  personal_tax numeric(12,2) NOT NULL DEFAULT 0,
  attendance_deduction numeric(12,2) NOT NULL DEFAULT 0,
  other_deduction numeric(12,2) NOT NULL DEFAULT 0,
  total_deduction numeric(12,2) NOT NULL DEFAULT 0,
  net_pay numeric(12,2) NOT NULL DEFAULT 0,
  employer_social numeric(12,2) NOT NULL DEFAULT 0,
  employer_housing numeric(12,2) NOT NULL DEFAULT 0,
  company_cost numeric(12,2) NOT NULL DEFAULT 0,
  late_count int NOT NULL DEFAULT 0,
  absent_days numeric(5,1) NOT NULL DEFAULT 0,
  leave_days numeric(5,1) NOT NULL DEFAULT 0,
  bank_name text,
  bank_last4 text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, employee_id)
);
CREATE INDEX IF NOT EXISTS payroll_payslips_emp_idx ON payroll_payslips (tenant_id, employee_id);

-- ---------- 绩效 OKR ----------
CREATE TABLE IF NOT EXISTS okr_cycles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  period_type text NOT NULL DEFAULT 'quarter' CHECK (period_type IN ('quarter', 'half', 'year')),
  start_date date NOT NULL,
  end_date date NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('draft', 'active', 'closed')),
  description text,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);

CREATE TABLE IF NOT EXISTS okr_objectives (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  cycle_id uuid NOT NULL REFERENCES okr_cycles(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  title text NOT NULL,
  description text,
  category text NOT NULL DEFAULT 'growth' CHECK (category IN ('growth', 'customer', 'efficiency', 'innovation', 'team')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('draft', 'active', 'completed', 'archived')),
  progress numeric(5,2) NOT NULL DEFAULT 0,
  aligned_to uuid REFERENCES okr_objectives(id) ON DELETE SET NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS okr_objectives_cycle_idx ON okr_objectives (tenant_id, cycle_id, employee_id);

CREATE TABLE IF NOT EXISTS okr_key_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  objective_id uuid NOT NULL REFERENCES okr_objectives(id) ON DELETE CASCADE,
  title text NOT NULL,
  metric_start numeric(14,2) NOT NULL DEFAULT 0,
  metric_target numeric(14,2) NOT NULL DEFAULT 100,
  current_value numeric(14,2) NOT NULL DEFAULT 0,
  unit text NOT NULL DEFAULT '%',
  weight numeric(6,2) NOT NULL DEFAULT 1,
  sort_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS okr_key_results_obj_idx ON okr_key_results (objective_id, sort_order);

CREATE TABLE IF NOT EXISTS okr_checkins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  key_result_id uuid NOT NULL REFERENCES okr_key_results(id) ON DELETE CASCADE,
  objective_id uuid NOT NULL REFERENCES okr_objectives(id) ON DELETE CASCADE,
  author_id uuid REFERENCES users(id),
  author_name text,
  previous_value numeric(14,2) NOT NULL DEFAULT 0,
  new_value numeric(14,2) NOT NULL DEFAULT 0,
  confidence text NOT NULL DEFAULT 'on_track' CHECK (confidence IN ('on_track', 'at_risk', 'off_track')),
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS okr_checkins_obj_idx ON okr_checkins (objective_id, created_at DESC);

-- ---------- 培训学习 ----------
CREATE TABLE IF NOT EXISTS training_courses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  title text NOT NULL,
  subtitle text,
  description text NOT NULL,
  category text NOT NULL DEFAULT 'general',
  instructor_name text NOT NULL,
  instructor_title text,
  format text NOT NULL DEFAULT 'online' CHECK (format IN ('online', 'offline', 'blended')),
  level text NOT NULL DEFAULT '通用',
  duration_minutes int NOT NULL DEFAULT 60,
  tags jsonb NOT NULL DEFAULT '[]'::jsonb,
  cover text NOT NULL DEFAULT 'indigo',
  is_required boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'archived')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code)
);

CREATE TABLE IF NOT EXISTS training_lessons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  course_id uuid NOT NULL REFERENCES training_courses(id) ON DELETE CASCADE,
  title text NOT NULL,
  content text,
  duration_minutes int NOT NULL DEFAULT 15,
  sort_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS training_lessons_course_idx ON training_lessons (course_id, sort_order);
-- 兼容旧库：补齐课时正文
ALTER TABLE training_lessons ADD COLUMN IF NOT EXISTS content text;

CREATE TABLE IF NOT EXISTS training_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  course_id uuid NOT NULL REFERENCES training_courses(id) ON DELETE CASCADE,
  title text NOT NULL,
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  location text NOT NULL,
  capacity int NOT NULL DEFAULT 30,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS training_sessions_course_idx ON training_sessions (course_id, start_at);

CREATE TABLE IF NOT EXISTS training_enrollments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  course_id uuid NOT NULL REFERENCES training_courses(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  session_id uuid REFERENCES training_sessions(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'enrolled' CHECK (status IN ('enrolled', 'in_progress', 'completed', 'dropped')),
  progress int NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  learning_minutes int NOT NULL DEFAULT 0,
  source text NOT NULL DEFAULT 'self' CHECK (source IN ('self', 'assigned')),
  due_date timestamptz,
  note text,
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  completed_at timestamptz,
  last_activity_at timestamptz,
  UNIQUE (course_id, employee_id)
);
CREATE INDEX IF NOT EXISTS training_enrollments_emp_idx ON training_enrollments (tenant_id, employee_id);
-- 兼容旧库：补齐指派截止日期与备注字段
ALTER TABLE training_enrollments ADD COLUMN IF NOT EXISTS due_date timestamptz;
ALTER TABLE training_enrollments ADD COLUMN IF NOT EXISTS note text;

CREATE TABLE IF NOT EXISTS training_lesson_progress (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  enrollment_id uuid NOT NULL REFERENCES training_enrollments(id) ON DELETE CASCADE,
  lesson_id uuid NOT NULL REFERENCES training_lessons(id) ON DELETE CASCADE,
  completed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (enrollment_id, lesson_id)
);
