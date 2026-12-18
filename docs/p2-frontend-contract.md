# 北辰 HR · P2 前端契约（考勤 / 薪酬 / 绩效 / 培训 / 我的工作台）

> 本文件是 P2 前端页面的统一约定，供各页面开发者（人或 agent）直接照此实现，避免风格与接口不一致。

## 0. 工程约定

- 前端目录：`D:\workspace\beichen-hr\web`，源码在 `web/src`。
- 技术栈：React 19 + TypeScript + Vite 7 + React Router 7 + lucide-react 图标（与现有工程一致）。
- 样式：**只用 `web/src/styles.css` 里已有的 class**，不要新增 CSS 文件、不要写 `<style>` 标签。布局用 `style={{ display:'grid', gridTemplateColumns:'repeat(3,minmax(0,1fr))' }}` 这类内联样式（现有页面已经这么用）。
- 已有 class（可直接用）：
  `page, page-head, page-eyebrow, page-actions, card, card-head, card-body, card-pad, card-panel, panel-title, section, section-head, stat-grid, stat-card, stat-top, stat-icon, stat-label, stat-value, stat-sub, emp-stat-grid, filters, search-box, input-icon-wrap, list-card, table-wrap, table, table-compact, user-cell, cell-main, cell-sub, mono, badge(+badge-gray/blue/green/amber/red/purple/indigo/teal/pink/dark), badge-dot, tag, tag-skill, chips, chip, desc, desc-item, desc-label, desc-value, desc-full, progress, progress-bar, progress-indigo/green/amber/red, empty, empty-icon, pagination, pager, pager-num, drawer*, modal*, tabs, tab, tab-count, segmented, form-grid, form-grid-3, kv-row, kv-label, kv-value, text-xs, text-sm, strong, semibold, muted, faint, row, row-between, wrap, grow, gap-4, gap-8, mt-4, mb-4, mb-8, ml-4, mono, note-box, todo-mini*, timeline, tl-*, bars/bar-col/bar-fill/bar-val/bar-label, dept-*, kanban*`。
- 工具函数在 `web/src/api.ts`：`api<T>(path, {method, body, query, signal})`、`fmtDate`、`fmtDateTime`、`timeAgo`、`fmtMoney(n, withUnit=true)`、`fmtSalaryRange`、`toDateInput`、`toDateTimeLocal`、`avatarText`、`cn(...)、`fmtPercent`、`fmtFileSize`、`downloadFile(path, filename)`。
- 组件在 `web/src/ui.tsx`：`Button({variant:'primary|secondary|ghost|danger|dark|success|link', size:'sm|md|lg', loading, icon})`、`IconButton`、`Field({label,required,hint,error})`、`Input`、`Textarea`、`Select`、`Avatar({name,color,size,square})`、`Badge({tone,dot})`、`Modal({open,onClose,title,subtitle,width,footer})`、`Drawer({open,onClose,title,subtitle,width,headerExtra,footer})`、`Spinner`、`EmptyState({title,desc,action,icon})`、`ErrorState({message,onRetry})`、`PageHeader({title,desc,actions,eyebrow})`、`Card`、`Tabs({tabs:[{key,label,count,icon}],value,onChange})`、`Pagination({page,pageSize,total,onChange})`、`Progress({value,tone,height})`、`Desc({items:[{label,value,full}],cols})`、`Section({title,extra})`、`Segmented({options:[{value,label}]})`、`useToast()` → `{success,error,info}`。
- 权限：`const { can, user } = useAuth()`，`can('attendance:read')` 等；`can` 为 true 表示该账号拥有权限。
- 权限码（`server/src/lib/permissions.ts`）：
  - `attendance:read`（打卡/我的考勤/请假申请/查看课程等自助接口）、`attendance:manage`（排班、团队考勤、请假审批）、`attendance:approve`（请假审批、团队目标）
  - `payroll:view`（查看工资条与批次）、`payroll:manage`（核算/确认/发放）
  - `performance:read`（查看 OKR）、`performance:manage`（新建/编辑目标与 KR）、`performance:approve`（查看团队目标）
  - `training:read`（课程、报名）、`training:manage`（建课/课时/指派）
  - super_admin 拥有 `*`。
- 角色权限分布：super_admin=*；hr_admin=全部 P2 权限；recruiter/manager/employee 只有 `attendance:read`（manager 另有 `attendance:approve`）、`payroll:view`、`performance:read`、`training:read`。
  → **除 super_admin / hr_admin 外，团队视图接口会返回 403**，页面必须按 `can('attendance:manage') || can('attendance:approve')` 这类条件隐藏团队数据入口，且不要因为普通员工访问就报错白屏（用 try/catch + ErrorState 或提示）。

## 1. 后端已就绪的接口（全部已联调，200 OK）

服务地址 `http://127.0.0.1:3000`；演示账号 `admin@beichen.demo / demo1234`（另有 hr@ / recruiter@ / manager@ / employee@ 同密码 `demo1234`）。
请求体统一 JSON；`api()` 会自动带 `Authorization: Bearer <token>`。
**请求体字段与校验以服务端 zod schema 为准**：写页面前请直接读 `server/src/modules/<对应模块>.ts` 里的 `parse(z.object({...}))` 段落（字段名、枚举、必填项以那里为准；本文档若与之冲突，以代码为准）。

### 考勤 `server/src/modules/attendance.ts`
| 方法 | 路径 | 权限 | 返回 |
|---|---|---|---|
| POST | `/api/attendance/clock` | attendance:read | body `{action:'in'|'out'}` → `{record, message}`；重复打卡报 409 |
| GET | `/api/attendance/me?month=YYYY-MM` | attendance:read | `{month, today, records[], leaves[], schedules[], shifts[], balances[], stats{}, today_shift, today_explicit, now}` |
| GET | `/api/attendance/overview?date=YYYY-MM-DD` | attendance:manage/approve | `{date, items[], summary{}, by_org[], trend[]}` |
| GET | `/api/attendance/schedule?start=&end=` | attendance:read | `{start, end, days[{date,weekday,is_today}], employees[], shifts[], assignments[], can_manage}` |
| POST | `/api/attendance/schedule/bulk` | attendance:manage | body `{assignments:[{employee_id, work_date, shift_id, note?}]}` |
| GET | `/api/attendance/leaves?status=&employeeId=` | attendance:read（团队列表需 manage/approve） | `{items[], counts{pending,approved,rejected,cancelled}}` |
| POST | `/api/attendance/leaves` | attendance:read | body `{leave_type:'annual'|'sick'|'personal'|'marriage'|'maternity'|'other', start_date, end_date, reason?}` |
| PATCH | `/api/attendance/leaves/:id/decision` | attendance:approve/manage | body `{decision:'approved'|'rejected', comment?}` |
| PATCH | `/api/attendance/leaves/:id/cancel` | attendance:read | 取消自己的申请 |

`records[]` 元素字段：`id, employee_id, work_date, clock_in, clock_out, status, source, note`。
`status` 取值：`normal`（正常）/ `late`（迟到）/ `early_leave`（早退）/ `absent`（缺勤）/ `leave`（休假）/ `rest`（休息）/ `overtime`（加班）/ `remote`（远程）。
`stats`：`{attendance_days, normal_days, late_count, early_leave_count, absent_count, overtime_days, leave_days}`。
`balances[]`：`{type, label, total, used, pending, remaining}`（type: annual/sick/personal）。
`overview.items[]`：`{employee_id, employee_no, name, avatar_color, org_name, position_name, status, leave_label, clock_in, clock_out, shift_name, shift_color, shift_start, shift_end, note}`。
`overview.summary`：`{total, present, late, early_leave, leave, absent, rest, overtime, pending_clockout, attendance_rate}`（attendance_rate 为百分比数字）。
`overview.by_org[]`：`{name, total, present, late, leave, absent}`；`overview.trend[]`：`{date, label, present, rate}`。
`overview` 的 `items[].status` 是 **当日状态**（含 `leave` 等），`clock_in/clock_out` 为 ISO 时间戳。
`leaves[]`（我的申请）：`{id, request_no, leave_type, status, start_date, end_date, days, reason, comment, decided_by_name, decided_at, created_at}`。
`shifts[]`：`{id, code, name, start_time, end_time, break_minutes, grace_minutes, color, is_default, is_rest}`。
`assignments[]`：`{employee_id, work_date, shift_id, shift_code, explicit, note}`。
`attendance/me` 的 `schedules[]`：`{work_date, shift_id, shift_name, shift_color, explicit}`。

### 薪酬 `server/src/modules/payroll.ts`
| 方法 | 路径 | 权限 | 返回 |
|---|---|---|---|
| GET | `/api/payroll/runs` | **payroll:manage**（批次列表含全员金额，普通员工无权查看） | `{items[], current_period, has_current_run, eligible_count}` |
| POST | `/api/payroll/runs` | payroll:manage | body `{period:'YYYY-MM', note?}` → 核算当月薪资并生成工资单 |
| GET | `/api/payroll/runs/:id` | **payroll:manage** | `{run, payslips[]}`（payslip 字段同下） |
| POST | `/api/payroll/runs/:id/confirm` | payroll:manage | 确认（draft/calculated→confirmed） |
| POST | `/api/payroll/runs/:id/pay` | payroll:manage | 发放（confirmed→paid） |
| GET | `/api/payroll/me` | payroll:view | `{items[], latest}` |

`runs[].items[]`：`{id, period, name, status:'draft'|'calculated'|'confirmed'|'paid', employee_count, gross_total, deduction_total, net_total, company_cost, tax_total, note, created_by_name, created_at, calculated_at, confirmed_at, paid_at, payslip_count}`。
批次状态流转：`draft`（刚建）→ `calculated`（核算生成工资单）→ `confirmed`（确认，通知全员）→ `paid`（标记发放）。
`payslip`：`{id, employee_no, employee_name, org_name, position_title, base_salary, post_allowance, performance_bonus, overtime_pay, bonus, gross_total, social_insurance, housing_fund, personal_tax, attendance_deduction, other_deduction, total_deduction, net_pay, employer_social, employer_housing, company_cost, late_count, absent_days, leave_days, bank_name, bank_last4, period, run_name, run_status, paid_at, confirmed_at}`。

### 绩效 `server/src/modules/performance.ts`
| 方法 | 路径 | 权限 | 返回 |
|---|---|---|---|
| GET | `/api/performance/cycles` | performance:read | `{items[], active_cycle}`；cycle：`{id,name,period_type:'quarter'|'year',start_date,end_date,status:'draft'|'active'|'closed',description,objective_count}` |
| POST | `/api/performance/cycles` | performance:manage | body `{name, period_type, start_date, end_date, description?}` |
| GET | `/api/performance/objectives?cycle_id=&employee_id=&status=&category=&q=&scope=` | performance:read | `{items[], summary{total,avg_progress,on_track,at_risk,completed}}`；`scope` 取 `mine`/`team`/`all`（不传则按权限自动：管理员 all、performance:approve 为 team、其余 mine） |
| POST | `/api/performance/objectives` | **performance:manage** | body `{cycle_id, title, description?, category, employee_id?, aligned_to?, key_results:[{title, metric_start?, metric_target, current_value?, unit?, weight?}]}`（key_results 至少 1 条、最多 8 条） |
| GET | `/api/performance/objectives/:id` | performance:read | 单个 objective（含 key_results） |
| PATCH | `/api/performance/objectives/:id` | performance:read + 负责人/管理员 | body 可含 `{title, description, category, status:'active'|'completed'|'archived', aligned_to}` |
| DELETE | `/api/performance/objectives/:id` | performance:read | 删除目标 |
| POST | `/api/performance/objectives/:id/key-results` | performance:read + 负责人/管理员 | body `{title, metric_start?, metric_target, current_value?, unit?, weight?}` |
| PATCH | `/api/performance/key-results/:id` | performance:read + 负责人/管理员 | body 可含 `{title, metric_start, metric_target, current_value, unit, weight}` |
| DELETE | `/api/performance/key-results/:id` | performance:read + 负责人/管理员 | 删除 KR |
| POST | `/api/performance/key-results/:id/progress` | performance:read + 负责人/管理员 | body `{new_value:number, confidence:'on_track'|'at_risk'|'off_track', note?}` → 更新 KR 进度并回算目标进度（**字段是 new_value，不是 current_value**） |

`objectives[].items[]`：`{id, cycle_id, employee_id, title, description, category, status, progress, aligned_to, owner_name, employee_no, avatar_color, org_name, position_title, cycle_name, cycle_status, employee_name, key_results[], can_edit}`。
`key_results[]`：`{id, title, metric_start, metric_target, current_value, unit, weight, sort_order, attainment}`（attainment = 完成百分比）。
`category`：`growth`（成长）/ `customer`（客户）/ `efficiency`（效率）/ `innovation`（创新）/ `team`（团队）；`status`：`active`/`completed`/`archived`。
`summary`：`{total, avg_progress, on_track, at_risk, completed}`。

### 培训 `server/src/modules/training.ts`
| 方法 | 路径 | 权限 | 返回 |
|---|---|---|---|
| GET | `/api/training/courses?category=&keyword=&onlyRequired=` | training:read | `{items[], stats{}, categories[]}` |
| GET | `/api/training/courses/:id` | training:read | 单个 course（含 lessons[]、sessions[]、enrollments[]、enrollment） |
| POST | `/api/training/courses` | training:manage | body `{title, subtitle?, description?, category:'onboarding'|'leadership'|'professional'|'compliance'|'product'|'general', instructor_name?, instructor_title?, format:'online'|'offline'|'blended', level?, duration_minutes, tags?[], cover?, is_required?}` |
| PATCH | `/api/training/courses/:id` | training:manage | 更新课程 |
| POST | `/api/training/courses/:id/lessons` | training:manage | body `{title, content?, duration_minutes, sort_order?}` |
| DELETE | `/api/training/lessons/:id` | training:manage | 删除课时 |
| POST | `/api/training/courses/:id/enroll` | training:read | 报名课程 |
| POST | `/api/training/sessions/:id/enroll` | training:read | 报名线下场次 |
| POST | `/api/training/courses/:id/assign` | training:manage | body `{employee_ids:[uuid] \| 'all', session_id?, due_date?, note?}` 指派必修；`due_date`/`note`/`session_id` **显式传 `null` 表示清空该字段，不传表示保持原值**；`session_id` 必须属于该课程，否则 400 |
| POST | `/api/training/enrollments/:id/lessons/:lessonId/complete` | training:read | 完成课时（幂等），自动回写进度 |

`courses[].items[]`：`{id, code, title, subtitle, description, category, instructor_name, instructor_title, format, level, duration_minutes, tags[], cover, is_required, status, lesson_count, enrolled_count, completed_count, enrollment, can_manage}`。
`enrollment`（当前登录人的报名记录，可为 null）：`{id, status:'enrolled'|'in_progress'|'completed', progress, learning_minutes, source, completed_lesson_ids[], completed_at, last_activity_at}`。
`stats`：`{total, required, enrolled, in_progress, completed, required_pending, completion_rate, learning_minutes}`。
`categories[]`：`{value}`（分类 value：onboarding/compliance/leadership/professional/general/…）。
课程分类枚举：`onboarding`（入职）/ `leadership`（管理力）/ `professional`（专业技能）/ `compliance`（合规必修）/ `product`（产品业务）/ `general`（通用）。
课程详情 `GET /api/training/courses/:id` 返回：`{id, code, title, subtitle, description, category, instructor_name, instructor_title, format, level, duration_minutes, tags[], cover, is_required, status, lesson_count, enrolled_count, completed_count, enrollment, can_manage, lessons[], sessions[], enrollments[]}`。
`lessons[]`：`{id, title, content, duration_minutes, sort_order}`；`sessions[]`：`{id, title, start_at, end_at, location, capacity, enrolled_count}`；
`enrollments[]`：`{id, employee_id, employee_name, employee_no, avatar_color, status, progress, source, due_date, note, enrolled_at, last_activity_at}`。
`enrollments[]` 的可见性：有 `training:manage` 权限返回全员名册，否则**只返回当前登录本人的一条记录**（普通员工不会看到他人数据）。

### 我的工作台 `server/src/modules/self.ts`
GET `/api/self/summary` → `{linked, employee{}, today, attendance{shift, record, on_leave}, balances[], objectives[], learning[], learning_pending_count, payslip, pending_leaves[]}`。
- `employee`：`{id, employee_no, name, avatar_color, email, phone, hire_date, status, org_name, org_path, position_title, manager_name}`
- `attendance.record`：`{id, work_date, clock_in, clock_out, status, source, note}` 或 null；`attendance.shift`：`{name, start_time, end_time, break_minutes, grace_minutes}` 或 null
- `objectives[]`：`{id, title, category, progress, status, cycle_name, kr_count}`
- `learning[]`：`{enrollment_id, status, progress, source, last_activity_at, course_id, title, cover, duration_minutes, is_required, category, lesson_count, completed_lessons, session_title, session_start_at, session_location, upcoming}`
- `payslip`：`{id, period, run_name, run_status, gross_total, net_pay, personal_tax, social_insurance, housing_fund, paid_at, confirmed_at}` 或 null
- `pending_leaves[]`：待审批的请假（同 leaves 结构）
- `linked=false` 表示当前账号没有绑定员工档案（HR 管理员通常会是这样），页面要优雅降级提示「当前账号未绑定员工档案」。

## 2. 页面文件与路由约定

新页面放在 `web/src/pages/`，默认导出组件，文件名与路由一致：

| 文件 | 路由 | 说明 |
|---|---|---|
| `pages/Attendance.tsx` | `/attendance` | 考勤中心（今日考勤 / 我的考勤 / 排班 / 请假审批） |
| `pages/Payroll.tsx` | `/payroll` | 薪酬管理（薪资批次 / 我的工资条） |
| `pages/Performance.tsx` | `/performance` | 绩效管理（OKR 周期与目标） |
| `pages/Training.tsx` | `/training` | 培训中心（课程列表与详情） |
| `pages/MyWork.tsx` | `/my` | 我的工作台（员工自助聚合页） |

`App.tsx` 由**集成者**统一改：新增 import、路由 `<Route path="/attendance" element={<Attendance/>} />` 等、侧边栏分组与 CRUMBS。本契约里每个页面只需导出默认组件，不要自己改 App.tsx。

## 3. 通用实现要求

1. 页面首屏用 `PageHeader`（title/desc/actions）。desc 是中文业务说明，一句话讲清这个页面干什么。
2. 数据加载统一 `useCallback` + `useEffect`，`loading` 用 `<Spinner label="正在加载…" />`，出错用 `<ErrorState message={err} onRetry={load}/>`，空数据用 `<EmptyState>`。
3. 变更后 toast 提示：成功 `toast.success('…')`，失败 `toast.error(e?.message || '操作失败')`。
4. 表格用 `<div className="table-wrap"><table className="table">…`，数值右对齐加 `className="th-right"`（表头单元格）。
5. 金额一律 `fmtMoney()`（自动转「万」），日期 `fmtDate()`，时间 `fmtDateTime()`。
6. 状态色统一映射（自己写一个本地 `const STATUS_TONE: Record<string, Tone>`）：
   normal→green、late→amber、early_leave→amber、absent→red、leave→blue、rest→gray、overtime→purple、remote→teal。
7. 所有交互按钮都要按 `can(...)` 控制显隐；员工角色看到的是「我的」视角，不能出现 403 报错页。
8. 不要引入新的 npm 依赖（图标只用 lucide-react 已有图标）。
9. 组件内不要写 `any` 之外的高级类型体操；后端返回体可按 `any` 处理（与现有页面一致）。
10. 中文字符串统一用中文标点；不要出现英文界面文案。
11. 每个页面文件控制在 400–650 行之间，超过就拆分组件到同文件的子组件。
