import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb, type Db } from './driver.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// 开发时位于 src/db，构建后位于 dist/db；schema.sql 始终复制到同级
export const SCHEMA_PATH = path.join(here, 'schema.sql');

export async function migrate(db: Db): Promise<void> {
  const sql = fs.readFileSync(SCHEMA_PATH, 'utf8');
  await db.exec(sql);
}

export async function dropAll(db: Db): Promise<void> {
  const tables = [
    'message_deliveries', 'offer_templates', 'candidate_tags', 'candidate_attachments',
    'training_lesson_progress', 'training_enrollments', 'training_sessions', 'training_lessons', 'training_courses',
    'okr_checkins', 'okr_key_results', 'okr_objectives', 'okr_cycles',
    'payroll_payslips', 'employee_salaries', 'payroll_runs',
    'attendance_leave_requests', 'employee_leave_balances', 'attendance_records', 'attendance_schedules', 'attendance_shifts',
    'onboarding_tasks', 'onboarding_cases', 'interview_evaluations', 'interviews', 'offers',
    'application_events', 'applications', 'candidates', 'job_requisitions',
    'notifications', 'audit_logs', 'workflow_events', 'workflow_tasks', 'workflow_instances', 'workflow_definitions',
    'custom_fields', 'sequences', 'employee_events', 'employee_assignments', 'employees', 'positions',
    'org_unit_history', 'org_units', 'sessions', 'user_roles', 'users', 'roles', 'tenants',
  ];
  await db.query(`DROP TABLE IF EXISTS ${tables.join(', ')} CASCADE`);
}

async function main() {
  const db = await createDb();
  const cmd = process.argv[2] || 'migrate';
  if (cmd === 'reset') {
    await dropAll(db);
    console.log('· dropped all tables');
  }
  await migrate(db);
  console.log(`✓ schema applied (${db.kind})`);
  await db.close();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
