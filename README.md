# 北辰 HR · Beichen People OS

一体化人力资源系统（HR SaaS）的可运行 MVP：**P0 多租户平台地基 + P1「招聘 → 面试 → Offer → 入职」全链路 + P2「考勤排班 / 薪酬核算发放 / 绩效 OKR / 培训管理 / 员工自助」**。前端借鉴 Puter「桌面操作系统」的视觉语言（深色侧栏 + 浅色工作区 + 卡片化模块 + 全局 AI 助手），业务与品牌为北辰科技原创。

> **项目共 3 个阶段，没有 P3**：P0 平台地基（多租户 / 组织员工 / 账号角色权限 / 自定义字段 / 审批引擎 / 通知 / 审计 / AI 助手）→ P1 招聘到入职主链路（需求 → 候选人 → 面试 → Offer → 入职）→ P2 员工全生命周期（考勤 / 薪酬 / 绩效 / 培训 / 员工自助）。三个阶段在当前仓库均已实现为可运行、可回归的演示系统；P1 的二次打磨见 §5「P1 打磨回归（2026-12）」。

> 当前版本已在本地完成构建与真实验证：后端 7 项单元测试通过、38 项主链路端到端断言通过、30 项 API 契约检查通过、10 个页面浏览器巡检 0 报错、10 项真实浏览器写操作回归通过；P2 新增 5 个页面全部通过真实浏览器交互巡检（0 控制台错误）+ 8 项培训域 API 回归通过，生产构建（后端 tsc + 前端 vite）0 错误。截图见 [artifacts/screens](artifacts/screens) 与 [qa](qa)。

代码仓库：<https://github.com/milsonshen/beichen-hr> ｜ CI：每次 push 自动执行 `npm ci` → `npm run build` → `npm test`（见 [.github/workflows/ci.yml](.github/workflows/ci.yml)）。

---

## 1. 快速开始

环境要求：Node.js ≥ 20（本次验证使用 v24.14.0）、npm ≥ 10。**无需 Docker、无需单独安装 PostgreSQL**。

```bash
cd D:\workspace\beichen-hr
npm install                 # 首次安装依赖
npm run build               # 构建后端（tsc）与前端（vite）
npm start                   # 启动生产服务，默认 http://127.0.0.1:3000
```

打开 <http://127.0.0.1:3000>，登录页已预填管理员账号，点击「登 录」即可进入演示环境。

> **当前运行中的交付环境就是生产模式**：后端 `node dist/index.js` 单端口同时托管 API 与 `web/dist` 前端，`/training`、`/my` 等前端路由走 SPA 回落；生产构建的浏览器回归已在该环境跑通（见 §5 验证记录）。

### 演示账号（密码统一 `demo1234`）

| 账号 | 姓名 / 角色 | 数据范围 | 用途 |
| --- | --- | --- | --- |
| `admin@beichen.demo` | 赵北辰 · 系统管理员（总经理） | 全部 | 全功能；高薪 Offer 终审、系统设置 |
| `hr@beichen.demo` | 林婉清 · 人力资源负责人 | 全部 | 需求/Offer 第二级审批、入职办理 |
| `recruiter@beichen.demo` | 苏明 · 招聘专员 | 全部 | 需求、候选人、面试安排与评估推进 |
| `manager@beichen.demo` | 王磊 · 研发总监 | 本部门及下级 | 用人经理审批、面试官评价 |
| `employee@beichen.demo` | 陈晨 · 产品经理 | 仅本人 | 权限隔离验证（无法访问招聘/审批/设置） |

### 开发模式

```bash
npm run dev      # 同时启动后端 tsx watch（:3000）与前端 Vite（:5173，/api 代理到 :3000）
```

访问 <http://127.0.0.1:5173>。修改后端代码会自动重启；修改前端热更新。

### 数据库与重置

- 默认使用 **PGlite**（PostgreSQL 19 的 WASM 发行版，SQL 方言与 PostgreSQL 一致），数据持久化在 `data/pglite/`，进程内零依赖运行。
- 配置 `DATABASE_URL` 后自动切换为真实 PostgreSQL（node-postgres 连接池，同一套 `Db` 接口与事务语义）。本次交付只在 PGlite 上做了完整验证，外部 PostgreSQL 连接未纳入本轮实测。
- 首次启动空库会自动建表并写入演示数据（一家 24 人的虚构公司，含组织架构、员工、需求、候选人、面试、Offer、入职流程与审批实例）。

```bash
npm run db:seed    # 清空并重建演示数据（会覆盖现有数据；请先停止正在运行的服务）
npm run db:reset   # 仅清空全部表结构，下次启动自动重新种子
npm run db:migrate # 仅执行建表迁移
```

环境变量见 [.env.example](.env.example)：`PORT`、`HOST`、`NODE_ENV`、`DATABASE_URL`、`PGLITE_DATA_DIR`，均有默认值，本地演示无需配置。

`PGLITE_DATA_DIR` 可指向独立目录，用来起一套隔离测试实例（与交付库互不干扰，测完可直接删目录）：

```bash
# PowerShell
$env:PORT=3100; $env:PGLITE_DATA_DIR='D:\workspace\beichen-hr\data\qa-isolated'; npm start
```

---

## 2. 功能地图

### 工作台 `/dashboard`
实时统计（在招职位、招聘中需求、待入职、在职员工等）、待办审批、我的面试、最近动态与快捷入口；按角色权限与数据范围动态呈现。

### 组织与人才
- **组织架构 `/org`**：公司 → 事业群/中心 → 部门 → 团队的多级树形管理，新建/编辑/停用/排序/拖拽调整上级、查看组织历史、负责人与编制信息。
- **员工档案 `/employees`**：统计卡、关键词/部门/状态筛选、分页花名册；员工详情抽屉含基本信息、任职记录、异动事件、自定义字段；新增/编辑员工、调整任职（调岗/晋升/降级/转正/离职）、CSV 批量导入（逐行校验 + 预览 + 结果反馈）。
- **数据权限**：`all` 全部、`org` 本部门及下级、`self` 仅本人；员工敏感信息（薪资等）独立权限 `employee:sensitive`。

### 招聘与入职（P1 主链路）
1. **招聘需求 `/recruiting/requisitions`**：草稿 → 提交审批 → 招聘中 → 暂停/恢复/关闭/重启；支持编制数、薪资带宽、职级、用人经理、预计到岗日、自定义字段；详情含需求信息、审批流程可视化、候选人进展。
2. **候选人库 `/recruiting/candidates`**：档案、简历摘要、技能标签、来源渠道、期望薪资、动态自定义字段；从候选人直接投递到招聘需求；**简历附件**（上传/下载/删除，≤5MB，`.txt/.md/.json` 可自动解析出姓名、邮箱、电话、工作年限、学历与技能关键词并回填候选人档案）。
3. **招聘看板 `/recruiting/pipeline`**：按「已投递 / 筛选中 / 面试中 / Offer 中 / 已录用」分栏，支持筛选、推进阶段、淘汰/放弃（需原因）、安排面试；申请详情抽屉包含候选人信息、面试记录、面评、时间线、Offer 列表。
4. **面试与评估**：多轮面试（现场/视频/电话）、面试官多选、提交面评（1–5 分 + 推荐结论 + 优势/顾虑）；提交后面试自动完成；仅面试官本人或超管可评。
5. **Offer 管理 `/recruiting/offers`**：从申请创建 Offer，自动核算年薪 = 月薪 × 薪月数 + 目标奖金；草稿 → 审批 → 发出 → 候选人接受/拒绝 → 撤回；接受后**自动创建入职流程**；**Offer 模板库**（薪资结构 + 正文模板 + 有效期）与**批量发放**（选需求 + 多选候选人 + 统一覆盖项，一次生成并发出多份 Offer，单批 ≤ 200 人，失败逐条给出原因）。
6. **入职管理 `/onboarding`**：Offer 接受自动生成 8 项默认任务（入职材料、背调、合同、IT 账号/设备、培训、社保、试用期目标），也可手动发起、增删任务、勾选完成、取消；进度条实时汇总；**全部完成后一键完成入职** → 自动生成员工档案 + 首条任职记录 + 入职异动事件，并回写招聘需求到岗人数。
7. **审批中心 `/approvals`**：待我审批 / 我已处理 / 全部审批实例；通过、驳回（必填意见）、转交、加签、撤回；审批流定义可视化配置（节点顺序、审批人类型：用人经理 / 角色 / 指定用户、条件分支）；实例详情展示业务摘要、步骤、任务、流转事件。
8. **系统设置 `/settings`**：角色与权限（内置 5 个系统角色 + 自定义角色）、账号管理（新增/编辑/启停/重置密码/分配角色）、业务自定义字段（员工/候选人/招聘需求，支持文本、多行、数字、日期、下拉、布尔）、操作审计日志（筛选、搜索、分页）；审批流定义入口。
9. **标签与批量 `/recruiting/tags`**：候选人标签体系（标签组、颜色、类型：技能 / 来源 / 层级 / 自定义），标签的批量打标与批量摘标，支持按标签筛选候选人；标签与候选人档案、候选人库筛选联动。
10. **消息中心 `/messages`**：站内 / 邮件 / 短信 / 企业微信四通道的统一投递台账，可按渠道、类别、状态（待发送 / 已发送 / 失败 / 已读）筛选，支持单条与批量发送（候选人不自动建账号，投递记录可查）、失败原因可见、发送统计（渠道分布、类别分布、近 7 日趋势）。

### 员工服务（P2 业务域）

1. **考勤中心 `/attendance`**：四个页签——「我的考勤」（月度考勤记录、上下班打卡、迟到/早退/加班/事假状态、假期余额与剩余）、「排班日历」（按月查看班次排布、调整/批量指派班次）、「请假与审批」（提交年假/病假/事假/婚假/产假申请、审批通过或驳回、取消申请）、「团队考勤」（当日团队出勤看板、部门维度统计、近 7 日出勤率趋势、待补卡提醒）。
   - 打卡按班次上下班时间与宽限期自动判定 `normal / late / early_leave / overtime / remote`；请假审批通过后自动写入 `leave` 考勤记录并扣减对应假期余额。
2. **薪酬管理 `/payroll`**：两个页签——「薪资批次」（核算 → 确认 → 发放三段流转、批次合计、工资单明细抽屉）与「我的工资条」（个人历史工资单与明细）。
   - 核算口径：应发 = 基本工资 + 岗位津贴 + 绩效奖金 + 加班费 + 奖金；扣款 = 社保（10.5%）+ 公积金（7%）+ 个税（7 级累进、5000 起征点、扣专项附加扣除）+ 考勤扣款（迟到/缺勤/请假天数）+ 其他扣款；实发 = 应发 − 扣款；企业成本 = 实发口径应发 + 单位承担社保（26.5%）+ 单位公积金。
   - 批次确认后向全员推送站内通知，标记发放后状态置为「已发放」。
3. **绩效管理 `/performance`**：考核周期（季度/年度）+ 目标 + 关键结果（KR）三层结构；目标支持按周期/分类/关键词筛选，进度由各 KR 当前值与目标值加权回算；更新 KR 进展（当前值 + 信心状态 on_track/at_risk/off_track + 备注）会写入进展时间线。
   - 数据范围按角色自动收敛：管理员看全部，`performance:approve` 看团队，其余仅本人。
4. **培训中心 `/training`**：课程（分类、形式、讲师、必修标记、封面色）、课时（大纲内容与时长）、线下场次、报名与指派、学员名单与学习进度。
   - 指派必修可设置**截止日期与备注**（显式传 `null` 可清空）；普通员工在课程详情只能看到自己的报名记录与课时内容；完成课时自动回写进度，必修课程完成后通知其直属上级。
5. **我的工作台 `/my`**：员工个人聚合页——今日班次与打卡状态、假期余额、我的目标、学习任务（含必修待办）、我的工资条、待处理请假；未绑定员工档案的账号会明确提示，不会白屏。

### 全局能力
- **AI 助手（右下角悬浮）**：对话式助手，按当前页面提供快捷问题；本地规则引擎 v1，确定性、可离线，无需外部 API Key。已实现 JD 生成、简历筛选评分、面试题生成、候选人对比、招聘漏斗/团队数据问答与页面导航建议；协议与前端解耦，后续可替换为真实大模型。
- **全局搜索**：顶部搜索框回车跳转候选人/员工列表并带关键词。
- **通知中心**：审批待办、审批结果、Offer 回应等站内通知，未读角标、全部已读。
- **操作审计**：关键写操作（需求、候选人、面试、Offer、入职、审批、账号、角色、自定义字段、员工异动、导入）全量留痕。

---

## 3. 内置审批规则

| 审批流 | 节点 | 说明 |
| --- | --- | --- |
| `requisition_approval` 招聘需求审批 | 用人部门负责人 → 人力资源负责人 → 总经理（仅紧急需求） | 用人经理取需求单 `hiring_manager_id` 对应员工绑定的登录账号；`priority = urgent` 时追加总经理节点 |
| `offer_approval` Offer 审批 | 用人部门负责人 → 人力资源负责人 → 总经理（年薪 ≥ 60 万） | `annual_salary >= 600000` 时追加总经理节点 |

审批引擎特性：
- 审批流定义存于数据库（`workflow_definitions.steps` JSON），可在「审批中心 → 流程配置」中增删节点、改审批人、改条件；
- 支持同一节点多审批人会签（全部通过才进入下一节点）、加签、转交、撤回、驳回；每次动作写 `workflow_events` 与审计日志并通知相关人；
- 发起人回避：同一节点存在其他可用审批人时自动排除发起人本人；**若唯一符合条件的审批人就是发起人（例如总经理本人发起的高薪 Offer），保留该待办让其显式审批**，不会静默跳过关键风控节点；
- 审批完成后自动回写业务单据状态（需求 → `open`/`rejected`/`draft`，Offer → `approved`/`rejected`/`draft`）。

---

## 4. 技术架构

```
beichen-hr/
├─ server/                       # Node.js + TypeScript + Fastify 5 模块化单体
│  ├─ src/
│  │  ├─ index.ts                # 启动：加载 .env → 连接 DB → 迁移 → 空库种子 → listen → 优雅退出
│  │  ├─ app.ts                  # 组装 Fastify：CORS、统一错误处理、/api/health、注册各模块、静态资源 + SPA 回退
│  │  ├─ db/
│  │  │  ├─ driver.ts            # Db 接口：PGlite / node-postgres 双驱动；query / exec / one / tx / close
│  │  │  ├─ schema.sql           # 45 张表：租户、账号角色、组织员工、招聘、Offer、入职、审批、自定义字段、通知、审计、会话、序列号 + P2 考勤/薪酬/绩效/培训
│  │  │  ├─ migrate.ts           # 幂等建表 / reset
│  │  │  └─ seed.ts              # 演示数据（确定性、可直接重置）
│  │  ├─ lib/
│  │  │  ├─ util.ts              # AuthContext、权限校验、数据范围 SQL、审计、通知、编号生成、日期工具
│  │  │  ├─ errors.ts            # AppError / badRequest / forbidden / notFound / conflict
│  │  │  ├─ validation.ts        # Zod parse 助手
│  │  │  ├─ password.ts          # scrypt 加盐哈希 + 随机令牌 + SHA-256 令牌摘要
│  │  │  ├─ permissions.ts       # 权限点全集、5 个内置角色、数据范围等级
│  │  │  ├─ uploads.ts           # 附件存储：大小/类型校验、落盘路径防越界、SHA-256、简历文本解析
│  │  │  ├─ workflow.ts          # 审批引擎：启动、条件节点、解析审批人、会签、通过/驳回/转交/加签/撤回
│  │  │  ├─ p2.ts                # P2 公共计算：北京时间口径、班次时间、工作日、薪资核算（社保/公积金/个税）与角色权限增量同步
│  │  │  └─ onboarding.ts        # 默认入职任务模板、自动生成 case、进度计算
│  │  └─ modules/                # 路由模块（每个文件一个业务域）
│  │     ├─ auth.ts              # 登录/登出/当前用户/修改密码；会话表 + Bearer Token
│  │     ├─ platform.ts          # 角色、账号、自定义字段、审计、通知
│  │     ├─ org.ts               # 组织单元树/CRUD/历史、职位 CRUD
│  │     ├─ employees.ts         # 花名册、详情、增改、任职调整、离职、异动、CSV 导入、元数据
│  │     ├─ recruiting.ts        # 招聘需求、候选人、应聘申请、面试、面评、时间线、简历附件上传/下载/解析
│  │     ├─ candidateTags.ts    # 候选人标签组、标签 CRUD、批量打标/摘标、按标签筛选
│  │     ├─ offers.ts            # Offer CRUD、提交审批、发出、候选人回应、撤回、Offer 模板、批量发放
│  │     ├─ messaging.ts         # 多通道消息投递台账（站内/邮件/短信/企业微信）、发送、已读、统计
│  │     ├─ onboarding.ts        # 入职流程、任务、完成入职（生成员工）
│  │     ├─ workflowRoutes.ts    # 待办/已办/实例、审批动作、审批流定义 CRUD
│  │     ├─ attendance.ts        # 打卡、我的考勤、排班与班次、请假申请与审批、团队出勤看板
│  │     ├─ payroll.ts           # 薪资批次核算/确认/发放、工资单、我的工资条
│  │     ├─ performance.ts       # 考核周期、目标（OKR）、关键结果与进展回算
│  │     ├─ training.ts          # 课程/课时/线下场次、报名与指派、学习进度与结课通知
│  │     ├─ self.ts              # 员工自助聚合：我的工作台 summary
│  │     ├─ dashboard.ts         # 工作台聚合统计
│  │     └─ ai.ts                # AI 助手（本地规则引擎）与技能接口
│  ├─ test/                      # node:test 单元测试（core + P1 打磨四个域的用例）
│  └─ dist/                      # 构建产物（含拷贝的 schema.sql）
├─ web/                          # React 19 + TypeScript + Vite 7 + React Router 7 + lucide-react
│  ├─ src/
│  │  ├─ main.tsx / App.tsx      # 入口、路由与侧栏布局、权限路由守卫、顶部栏、AI 助手与通知
│  │  ├─ api.ts                  # fetch 封装：Bearer token、统一错误抽取、401 自动登出
│  │  ├─ auth.tsx                # AuthContext：登录态、权限判断 can()、刷新当前用户
│  │  ├─ constants.ts            # 枚举中文标签、状态色板、头像色板
│  │  ├─ ui.tsx                  # 设计系统：Button/Input/Select/Textarea/Modal/Drawer/Badge/Card/Tabs/Table/Toast/Empty/Avatar/Field…
│  │  ├─ styles.css              # 全部设计令牌与样式（Puter 风格深色侧栏 + 浅色工作区，响应式）
│  │  ├─ components/CandidateAttachments.tsx  # 简历附件上传/下载/删除组件（前端校验 + 体积限制提示）
│  │  └─ pages/                  # Login、Dashboard、Org、Employees、Requisitions、Candidates、Pipeline、Offers、Onboarding、Approvals、Settings + Attendance、Payroll、Performance、Training、MyWork + CandidateTags、Messages
│  ├─ dist/                      # 构建产物，由后端静态托管（同源，无需额外 Web 服务器）
│  ├─ qa_flows.py                # Playwright 真实浏览器交互巡检（P2 五个页面的弹窗与写操作）
│  └─ qa_training_detail.py      # 培训课程详情抽屉回归（学员名册列、0 console error）
├─ scripts/
│  ├─ dev.mjs                    # 开发模式双进程启动器
│  ├─ e2e.mjs                    # 招聘→入职主链路 API 端到端验证（38 项断言）
│  ├─ ui-probe.py                # Playwright 真实浏览器巡检（10 个页面 + 截图）
│  ├─ qa-training-api.mjs        # P2 培训域 API 回归（课程详情名册/权限可见性/课时内容/指派 due_date+note+清空）
│  ├─ qa-cleanup-training.mjs    # 清理 QA 脚本写入的演示库残留
│  ├─ qa-delivery-audit.mjs      # 交付库巡检（QA 残留 / 未终态薪资批次 / 关键表行数）
│  ├─ qa-p1-attachments.mjs / qa_p1_attachments.py   # P1 附件域 API + 浏览器回归
│  ├─ qa-p1-tags.mjs / qa_p1_tags.py                 # P1 标签域 API + 浏览器回归
│  ├─ qa-p1-offer-batch.mjs / qa_p1_offer_batch.py   # P1 Offer 模板与批量发放 API + 浏览器回归
│  └─ qa-p1-messages.mjs / qa_p1_messages.py         # P1 消息触达 API + 浏览器回归
├─ docs/p2-frontend-contract.md  # P2 五个页面的统一前端契约（接口、字段、权限、样式约定）
├─ docs/p1-polish-contract.md    # P1 打磨四域（附件/标签/Offer 批量/消息触达）的接口契约
├─ artifacts/screens/            # 各页面截图与巡检报告
├─ qa/                          # P1 打磨的浏览器回归截图证据
├─ data/pglite/                  # 本地演示数据库（运行时生成，已在 .gitignore 中忽略）
├─ .github/workflows/ci.yml      # GitHub Actions：安装 → 构建 → 单元测试
├─ .env.example / .gitignore / package.json
```

### 关键设计决策
- **模块化单体**：按业务域拆模块文件、共享一个数据库与事务；当前规模下部署最简单，后续可按模块边界拆服务。
- **PostgreSQL 方言 + 双驱动**：PGlite 让演示/开发零安装开箱即用，同时保留真实 PostgreSQL 的生产路径；SQL 全部手写参数化，无 ORM 黑盒。
- **金额用整数（元）存储**：避免浮点误差；年薪由服务端统一计算。
- **自定义字段 JSONB**：`custom_fields` 定义元数据，业务表 `custom` JSONB 存值，前端按字段类型动态渲染表单与详情，无需改表。
- **软删除/历史留痕**：组织调整写 `org_unit_history`，员工任职变动写 `employee_assignments` 与 `employee_events`，审批动作写 `workflow_events`，关键写操作写 `audit_logs`。
- **鉴权**：登录签发随机 Token，数据库仅存 SHA-256 摘要，会话有过期时间；密码使用 scrypt 随机盐哈希；接口按 `permission` 与 `data_scope` 双重校验。
- **同源部署**：生产模式后端同时托管前端静态文件并做 SPA 回退，单端口即完整系统；开发模式 Vite 代理 `/api`。

---

## 5. 验证记录（本次交付实测）

| 验证项 | 命令 | 结果 |
| --- | --- | --- |
| 后端单元测试 | `npm test` | **52 / 52 通过**（日期计算含 PGlite Date 对象、密码哈希、令牌、权限矩阵、审批流定义校验 + P1 打磨四域共 45 条新用例） |
| 全量构建 | `npm run build` | 后端 tsc + 前端 tsc -b & vite build 成功（1610 模块，CSS 46.82 kB / JS 748.32 kB） |
| 主链路端到端 | `npm run test:e2e` | **38 项断言全部通过**：4 个角色登录 → 需求创建/提交 → 经理+HR 审批 → 发布 → 候选人建档/投递/筛选/面试/面评 → Offer 创建（年薪 26000×14+60000=424000）/审批/发出/接受 → 入职 8 项任务完成 → 生成员工 EMP-xxxx、任职记录、需求到岗数 +1 → 通知与审计 |
| 高薪条件分支 | （已并入流程验证） | 年薪 700000 的 Offer 提交后实际任务为「王磊 → 林婉清 → 赵北辰」，三级全部显式通过后 Offer 变为 approved |
| 浏览器巡检 | `python scripts/test-ui-smoke.py` | 登录后访问 10 个页面：**0 页面异常、0 失败请求、0 控制台错误** |
| API 契约回归 | `python scripts/test-api-contracts.py` | **30 / 30 通过**：使用前端真实 payload 形状覆盖组织/职位、账号、审批定义、入职流程、候选人、招聘需求、员工的新增与编辑，含空选填项与清空操作 |
| 浏览器写操作回归 | `python scripts/test-ui-writes.py` | **10 / 10 通过**：Playwright 真实填写并提交组织、职位、候选人、入职流程、招聘需求表单，刷新前后校验持久化，全程 0 JS 错误、0 失败请求；关键截图见 [artifacts/qa](artifacts/qa) |
| P2 浏览器交互巡检 | `python web/qa_flows.py` | **全绿**：考勤四页签（我的考勤/排班日历/请假与审批/团队考勤）+ 排班格子弹窗调整排班、绩效「新建目标」「更新进度」弹窗、培训详情、薪酬「我的工资条」「核算本月薪资」弹窗、员工账号导航与 /my、/attendance 全通；**0 console error**，截图见 [qa](qa) |
| P2 员工权限隔离 | （同上，employee 账号） | 侧边栏只剩概览 + 组织与人才 + 员工服务（考勤/绩效/培训/薪酬），无招聘与入职；`/my` 仅显示本人（陈晨 EMP-0005，年假 9/10，实发 ¥2.2 万）；培训课程详情名册对普通员工只返回本人一条 |
| P2 培训域 API 回归 | `node scripts/qa-training-api.mjs` | **8 / 8 通过**：课程详情返回 22 人名册、普通员工名册仅本人、课时 content 落库、指派 due_date/note 落库、非法 session_id 被拒（400）、显式传 `null` 可清空 due_date/note、QA 课时清理成功 |
| P2 培训详情回归 | `python web/qa_training_detail.py` | 课程详情抽屉正常渲染（我的学习/课时清单/线下场次/学员名单，学员名册含「截止日期、备注」两列），**0 console error**；截图见 [qa](qa) |
| P2 生产构建 | `npm run build` | 后端 `tsc -p tsconfig.json` 0 错误；前端 `tsc -b` + `vite build` 成功（1607 模块，CSS 46.82 kB / JS 691.46 kB，gzip 10.24 kB / 195.80 kB） |
| 生产模式浏览器回归 | `QA_BASE=http://127.0.0.1:3000 python web/qa_flows.py`（构建后 `npm start` 单源同端口托管） | **全绿**：`/training` 等前端路由由后端静态托管回落到 index.html，P2 五页交互与弹窗全部通过，**0 console error** |
| 生产模式培训详情回归 | `QA_BASE=http://127.0.0.1:3000 python web/qa_training_detail.py` | 抽屉与学员名册（含截止日期、备注两列）正常，**0 console error** |
| 隔离库全量回归 | `PORT=3100 PGLITE_DATA_DIR=... npm start` 后跑 `test-api-contracts.py` / `test-ui-writes.py` / `e2e.mjs` | API 契约 **30 / 30**、浏览器写操作 **10 / 10**、主链路 e2e **38 项全通过**（独立数据目录，不污染交付库） |
| 交付库巡检 | `node scripts/qa-delivery-audit.mjs` | 演示库无 QA 残留：薪资批次无未终态、绩效/考勤/培训标题无 QA 文本、8 门课程课时数与名册一致 |
| 数据重置 | `npm run db:seed` | 成功恢复为干净演示数据（24 名员工 + 示例需求/候选人/Offer/入职/审批） |
| P1 二次打磨 API 契约回归 | `powershell -File scripts/run-p1-qa.ps1` | **138 条断言全部通过**（简历附件 20、标签与批量 49、Offer 模板与批量发放 36、消息触达 33），每个域跑在独立端口 + 独立 `PGLITE_DATA_DIR`，不污染交付库 |
| P1 二次打磨浏览器回归 | `python scripts/qa_p1_attachments.py` / `qa_p1_tags.py` / `qa_p1_offer_batch.py` / `qa_p1_messages.py`（`BASE=http://127.0.0.1:3000`） | 四域全绿：附件 **12 / 12**、标签与批量 **26 / 26**、Offer 模板与批量发放 PASS、消息触达 PASS；**0 console error、0 pageerror、0 个 `/api/` 4xx-5xx**、无横向溢出 |

> 说明：`npm run test:e2e` 会向当前数据库写入一条完整的招聘到入职测试数据（含新员工档案），用于验收真实写链路；验收后可停服执行 `npm run db:seed` 恢复干净演示库。当前交付时数据库已重置为初始演示状态。
>
> 以上 Python 回归脚本默认访问 `http://127.0.0.1:3100` 的隔离测试库，运行前请单独启动该测试服务；如使用其他地址，通过环境变量 `BASE` 覆盖。写操作回归不会向 `:3000` 演示库写入临时数据。
>
> `web/` 下的 P2 浏览器脚本默认打 `http://127.0.0.1:5173`（Vite 开发服），用 `QA_BASE` 覆盖即可直接打生产构建：`QA_BASE=http://127.0.0.1:3000 python web/qa_flows.py`。`scripts/qa-*.mjs` 用 `BASE` 覆盖。
>
> 隔离测试实例推荐用独立数据目录，避免与交付库抢 PGlite 文件锁：`$env:PORT=3100; $env:PGLITE_DATA_DIR='D:\workspace\beichen-hr\data\qa-isolated'; npm start`（服务首次启动会自动建表并写入演示数据，测完可直接删除该目录）。

本轮回归中修复并验证的边界问题：

- 组织与职位的编辑表单清空「职责描述 / 职位说明」时改为提交 `null`，避免空值被省略导致旧说明残留。
- 新建职位时允许「职级、职等、职位说明」为空，修复空职级提交 `null` 返回 400 的问题。
- 组织编辑保存后立即重新拉取详情，修复右侧详情被清空后不自动恢复的问题；组织删除后也会正确回到默认节点。
- 员工任职调整只清空上级或职级时，不再被前端的“未检测到变更”校验误拦截。
- 培训指派支持**显式传 `null` 清空**截止日期与备注（此前只能覆盖、无法清空）；课程详情名册补齐 `note` 字段，普通员工只返回本人记录。
- 统一错误处理补齐 Fastify 自身的 4xx（如空 JSON 请求体、请求体过大）保留原状态码，不再一律吞成 500 `INTERNAL_ERROR`。
- 同步学习进度时保留 `dropped` 状态、无进度时保持 `enrolled`，避免删除课时把「已取消报名」复活或把未开始的学习标成「学习中」。

### P1 招聘主链路专项打磨（本次新增）

- 新增 `scripts/qa_p1_polish.py`：巡检 6 个 P1 页面（招聘需求、候选人库、招聘看板、Offer 管理、入职管理、审批中心），逐页采集标题、按钮、表格行、卡片与空态，收集控制台错误与 `/api/` 4xx/5xx，并逐个打开主弹窗留证——**6 页 0 JS 错误、0 HTTP 错误，4 / 4 主弹窗可正常打开**。
- 新增 `scripts/qa_p1_interview_flow.py`：在隔离实例上跑通「安排面试 → 提交面评」写链路——打开候选人详情抽屉 → 选面试官与时间 → 提交（提示「面试已安排，已通知面试官」）→ 切换「面试与评估」页签 → 4 星评分 + 录用建议 + 优势/顾虑 → 提交（提示「面试评估已提交」）→ 评估内容回显，**8 / 8 步骤全通过**。
- 确认一条产品规则：**提交面试安排会把应聘自动推进到「面试中」阶段**，看板列计数随之变化（筛选中 → 面试中），自动化脚本需按该规则选取目标列。

### P1 二次打磨专项回归（简历附件 / 标签与批量 / Offer 模板与批量发放 / 消息触达）

本轮在 P1 招聘主链路之上又补了四个域，接口契约写在 [`docs/p1-polish-contract.md`](docs/p1-polish-contract.md)：

| 域 | 新增能力 | 关键接口 |
| --- | --- | --- |
| 简历附件 | 候选人上传 / 下载 / 删除简历，服务器端解析（txt/md）回填简历摘要与技能标签 | `POST/GET /api/candidates/:id/attachments`、`GET /api/attachments/:id/download`、`POST /api/candidates/:id/attachments/:attachmentId/parse` |
| 标签与批量 | 标签字典（重名 409、删除同步摘除候选人标签）、按标签取候选人、批量打/移标签、批量推进阶段 / 淘汰 / 投递需求，失败项逐条给出原因 | `GET/POST/PATCH/DELETE /api/candidate-tags`、`GET /api/candidate-tags/:id/candidates`、`POST /api/candidates/bulk` |
| Offer 模板与批量发放 | Offer 模板 CRUD、`{{姓名}}` 一类占位符渲染、批量生成并发出 Offer，逐条报告成功 / 失败原因 | `GET/POST/PATCH/DELETE /api/offer-templates`、`POST /api/offers/batch` |
| 消息触达 | 站内消息发送、列表 / 状态筛选、标记已读、未读统计与顶栏角标（权限 `message:read` / `message:write`） | `GET/POST /api/messages`、`POST /api/messages/:id/read`、`GET /api/messages/stats` |

回归方式（全部可复跑）：

- **API 契约**：`scripts/run-p1-qa.ps1` 为四个域各起一个隔离实例（端口 3131-3134 + 独立 `PGLITE_DATA_DIR`），跑完即删数据目录；支持 `-Only attachments|tags|offers|messages` 只跑单域。合计 **138 条断言**（附件 20、标签 49、Offer 36、消息 33），全过。
- **浏览器**：`scripts/qa_p1_attachments.py`（12/12）、`scripts/qa_p1_tags.py`（26/26）、`scripts/qa_p1_offer_batch.py`、`scripts/qa_p1_messages.py`，均打生产构建 `:3000`，断言 **0 console error / 0 pageerror / 0 个 `/api/` 4xx-5xx / 无横向溢出**；脚本自带数据清理（巡检标签、临时 Offer、巡检消息均已删除）。
- **静态托管修复**（本轮发现的真实故障）：`@fastify/static` 原为 `wildcard: false`（启动时快照文件列表），前端重新构建后 bundle 文件名哈希变化，旧进程对新 `/assets/*.js` 返回 404 并被 SPA 回退成 `index.html`，浏览器报 `Failed to load module script` → 页面白屏。现改为 `wildcard: true`（请求时读盘），并把「带扩展名且缺失」的路径改为直接返回 404 JSON（不再回退 HTML），`/favicon.ico` 返回 204，另新增 `web/public/favicon.svg`。实测：服务运行中新增静态文件立即 200、`/assets/__nope__.js` → 404 JSON、`/recruiting/tags` → 200 HTML。
- **批量操作 UX**：批量执行成功后勾选会被清空（避免误操作），操作条上补充了提示文案「每次批量操作完成后会清空勾选，需重新选择」。

### 手工体验路径（管理员账号一条龙）
1. 用 `admin@beichen.demo` 登录 → 工作台查看待办与统计。
2. 招聘需求 → 新建需求（选择用人经理王磊、职位、部门、薪资带宽）→ 提交审批。
3. 退出，用 `manager@beichen.demo` 登录 → 审批中心 → 通过；再退出用 `hr@beichen.demo` → 通过 → 需求自动变为「招聘中」。
4. 用招聘专员或管理员进入候选人库 → 新建候选人 → 在招聘看板/候选人详情中投递到该需求 → 推进筛选 → 安排面试（选择面试官王磊）→ 用王磊账号提交面评 → 推进 Offer。
5. Offer 管理 → 新建 Offer（填写月薪、薪月数、目标奖金、预计入职日）→ 提交审批 → 王磊通过 → 林婉清通过（年薪 ≥ 60 万时还需赵北辰通过）→ 发出 → 标记候选人接受。
6. 入职管理出现新流程（8 项默认任务）→ 逐项完成 → 点击完成入职 → 员工档案新增一名试用期员工，任职记录与入职事件自动生成。

---

## 6. 已知边界与后续路线

- **范围**：P0 平台地基（组织、员工、账号角色权限、自定义字段、审批引擎、通知、审计、AI 助手）+ P1 招聘到入职 + P2 考勤排班/薪酬核算发放/绩效 OKR/培训/员工自助。P2 已实现的取舍：考勤按「班次 + 打卡记录」建模，未做 GPS/钉钉打卡与法定节假日表（工作日按周一至周五计）；薪酬为单月批次制，不做跨月补发与个税年度汇算；绩效只做目标与 KR 两层，不做 360 评估与强制分布；培训无视频托管与考试模块。
- **AI 助手**：当前为确定性本地规则引擎，不具备真实大模型的自由生成能力；接入 LLM 只需替换 `server/src/modules/ai.ts` 内的技能实现，接口协议保持不变。
- **外部 PostgreSQL**：驱动层已支持 `DATABASE_URL`，但本轮未在真实 PostgreSQL 实例上回归；首次切换建议先跑 `npm test` 与 `npm run test:e2e`。
- **演示账号密码**：`demo1234` 仅用于本地演示，正式部署前请修改全部默认密码并更换 `VITE_*` 以外无前端密钥；通知为站内信。
- **消息触达**：消息中心已打通站内 / 邮件 / 短信 / 企业微信四个通道的**统一投递台账**（发送、已读、失败原因、统计齐全），但未配置 `HR_MESSAGE_WEBHOOK_URL` 时走本地模拟通道，不会真实外发短信或邮件；候选人默认无系统账号，站内通道不会生成通知。
- **文件存储**：候选人简历已支持附件上传 / 下载 / 删除（本地磁盘 `data/uploads/<tenant_id>/`，单文件 ≤ 5MB，按 SHA-256 记指纹）；仅 `.txt/.md/.json` 能自动解析简历要点回填档案，PDF / Word 只存可下载，未接对象存储与病毒扫描。
- **批量能力**：Offer 批量发放与候选人批量打标均为**整批共用一组参数**（不支持逐人差异化薪资），单批上限 200 人且同步执行；批量创建的 Offer 仍需逐条走审批流，未实现批量审批。
- **多租户**：所有业务表带 `tenant_id` 并在查询中隔离，演示种子为单租户；尚未提供租户注册/切换的运营后台。

---

## 7. 常用命令速查

```bash
npm run dev          # 开发：后端 :3000 + 前端 :5173
npm run build        # 构建前后端
npm start            # 生产模式启动（先 build）
npm test             # 后端单元测试
npm run test:e2e     # 主链路端到端（需服务已启动；会写入测试数据）
npm run db:seed      # 重置演示数据（需先停服）
npm run db:reset     # 清空表结构（下次启动自动种子）
python scripts/ui-probe.py   # 可选：真实浏览器巡检（需要 Python + playwright + Chrome）
python web/qa_flows.py       # P2 五个页面的真实浏览器交互巡检（默认打 :5173，QA_BASE 可覆盖）
python web/qa_training_detail.py   # 培训课程详情抽屉回归（学员名册列 + 0 console error）
node scripts/qa-training-api.mjs    # P2 培训域 API 回归（会写入后自动清理）
node scripts/qa-cleanup-training.mjs    # 清理演示库里的 QA 残留
node scripts/qa-delivery-audit.mjs   # 交付库巡检：QA 残留 / 未终态薪资批次 / 关键表行数

# 打生产构建（后端单端口托管前端）
QA_BASE=http://127.0.0.1:3000 python web/qa_flows.py

# 隔离测试实例（独立数据目录，不污染交付库）
PORT=3100 PGLITE_DATA_DIR=./data/qa-isolated npm start
```

---

## 8. 版权与致谢

- 本仓库代码与业务设计版权归 **北辰科技** 所有，暂未开放开源许可证；如需二次开发或商用，请先取得授权。
- 仓库内的演示数据（24 名员工、组织架构、招聘需求、候选人、面试、Offer、薪酬与培训记录）均为**虚构**，与真实个人无关；演示账号密码 `demo1234` 仅用于本地体验。
- 前端交互与视觉语言参考了 [Puter](https://puter.com) 的「桌面操作系统」式布局思路（深色侧栏 + 浅色工作区 + 卡片化模块），产品命名、配色体系、业务模型与全部代码为原创实现，与 Puter 官方无隶属或授权关系。
