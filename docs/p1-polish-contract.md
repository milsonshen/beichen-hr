# 北辰 HR · P1 打磨契约（简历附件 / 标签批量 / Offer 模板 / 消息触达）

> 本文件是本轮 P1 打磨四条并行工作流共同遵守的接口与前端约定。任何一方都**不要**修改他人负责的接口签名；如需变更，先回报 lead。

## 0. 公共约定

- 后端：Fastify 5 + Zod 4 + PGlite/PostgreSQL 双驱动。SQL 一律用 `$1` 占位符，`jsonb` 用 `$n::jsonb`。
- 鉴权：`req.ctx` 为 `AuthContext`；写操作用 `requirePerm(ctx, 'recruiting:write' | 'offer:write' | 'message:write')`，读操作 `recruiting:read` / `message:read`。
- 错误：`badRequest()` 400、`notFound()` 404、`conflict()` 409；统一错误结构由 `server/src/app.ts` 的 `setErrorHandler` 输出 `{ error: { code, message } }`。
- 审计：所有写操作调用 `audit(db, ctx, { action, entityType, entityId, summary })`。
- 入参校验：`parse(schema, req.body)`（`server/src/lib/validation.ts`），查询用 `paging(q)`。
- 前端：React + `web/src/api.ts` 的 `api<T>(path, { method, body, query })`；UI 组件用 `web/src/ui.tsx`（`PageHeader` / `Card` / `Button` / `Field` / `Input` / `Select` / `Modal` / `Drawer` / `Badge` / `Toast` 等）；所有文案中文；错误提示走 `toast`（`useToast`）。
- 权限位新增（仅 W4 负责）：`message:read`、`message:write`，写入 `server/src/lib/permissions.ts` 的 `ALL_PERMISSIONS` 与 `ROLE_SEEDS`（hr_admin、recruiter 拥有；super_admin 走 `*`；manager/employee 不加）。`server/src/lib/p2.ts` 的 `syncRolePermissions` 会按 `ROLE_SEEDS` 幂等把新权限并入已存在的系统角色，无需额外改动。

## 1. 数据表（已由 lead 建好，见 `server/src/db/schema.sql`）

- `candidate_attachments`：候选人简历/作品附件（含 `storage_path` 相对路径、`sha256`、`parsed_summary`）。
- `candidate_tags`：标签字典（`name` 租户内唯一，`color`、`category`）。
- `offer_templates`：Offer 模板（薪资、试用期、有效期、正文模板）。
- `message_deliveries`：消息投递记录（渠道、分类、目标、状态 queued/sent/failed/read）。

## 2. 简历附件（W1）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/candidates/:id/attachments` | JSON `{ file_name, mime_type?, data_base64, kind? }`；≤5MB；白名单 .pdf/.doc/.docx/.txt/.md/.png/.jpg/.jpeg；落盘 `data/uploads/<tenantId>/<uuid><ext>`；返回附件行 |
| GET | `/api/candidates/:id/attachments` | `{ items: [...] }` |
| GET | `/api/attachments/:id/download` | `recruiting:read`；二进制流 + `Content-Disposition` |
| DELETE | `/api/attachments/:id` | 删磁盘文件与记录 |
| POST | `/api/candidates/:id/attachments/:attachmentId/parse` | 仅文本类（.txt/.md/.json）可解析，抽取邮箱/电话/关键词并回填 `candidates.resume_summary` 与 `candidates.skills` |

候选人列表 `/api/candidates` 与详情 `/api/candidates/:id` 需返回 `attachment_count`。

## 3. 标签与批量（W2）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/candidate-tags` | `{ items: [{ id, name, color, category, description, candidate_count }] }` |
| POST | `/api/candidate-tags` | `{ name, color?, category?, description? }`；重名 409 |
| PATCH | `/api/candidate-tags/:id` | 改名/改色/改分类/改描述 |
| DELETE | `/api/candidate-tags/:id` | 删除并从所有 `candidates.tags` 中摘除 |
| GET | `/api/candidate-tags/:id/candidates` | `?page&pageSize&q`；`{ items, total, page, pageSize }` |
| POST | `/api/candidates/bulk` | `{ candidate_ids: string[], action, tag?, stage?, requisition_id?, reason? }` → `{ total, succeeded, failed: [{ candidate_id, name, message }] }`；`action` ∈ `tag` / `untag` / `stage` / `reject` / `assign_requisition` |

前端页面：`web/src/pages/CandidateTags.tsx`（默认导出），路由 `/recruiting/tags`（由 W4 在 `App.tsx` 注册）。

## 4. Offer 模板与批量发放（W3）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/offer-templates` | `{ items: [...] }` |
| POST | `/api/offer-templates` | 创建模板（`name` 租户内唯一） |
| PATCH | `/api/offer-templates/:id` | 更新模板 |
| DELETE | `/api/offer-templates/:id` | 删除模板 |
| POST | `/api/offers/batch` | `{ template_id?, requisition_id, candidate_ids[], overrides?, send? }` → `{ total, created: [offer], failed: [{ candidate_id, message }] }`；`send=true` 时状态置 `sent` 并写 `message_deliveries`（`source='offer_batch'`，`channel='email'`） |

前端：`web/src/pages/Offers.tsx` 内新增「Offer 模板」与「批量发放」两个弹窗，工具栏放按钮。

## 5. 消息触达（W4）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/messages` | `?page&pageSize&channel&status&category&q`；`{ items, total, page, pageSize, counts, channels }` |
| POST | `/api/messages` | `{ channel, category, subject, body, target_type, target_ids[], target_name? }` → 群发，返回 `{ total, sent, failed }` |
| POST | `/api/messages/:id/read` | 标记已读 |
| GET | `/api/messages/stats` | 按渠道/分类统计 |

渠道语义：`internal` 站内通知（写 `notifications` 表，候选人/员工/用户三类目标各自映射）；`email` / `sms` / `wecom` 在配置了 `HR_MESSAGE_WEBHOOK_URL` 时以 webhook 形式外发并记录 `provider`，未配置时走本地模拟（`provider='local-sim'`，状态 `sent`），演示环境不依赖任何第三方凭据。

前端页面：`web/src/pages/Messages.tsx`（默认导出），路由 `/messages`（由 W4 在 `App.tsx` 注册）；`App.tsx` 同时注册 `/recruiting/tags` → `CandidateTags`。
