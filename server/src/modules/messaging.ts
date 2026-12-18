import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/driver.js';
import { audit, notify, requirePerm, notFound } from '../lib/util.js';
import { parse, paging } from '../lib/validation.js';

/* ------------------------------------------------------------------ *
 * 消息触达中心：四渠道（站内/邮件/短信/企微）投递记录 + 群发
 * ------------------------------------------------------------------ */

/** 支持的触达渠道 */
export const MESSAGE_CHANNELS = ['internal', 'email', 'sms', 'wecom'] as const;
/** 预置消息分类（允许自定义文本，限长 40） */
export const MESSAGE_CATEGORIES = ['interview', 'offer', 'onboarding', 'requisition', 'other'] as const;
/** 支持的目标类型 */
export const MESSAGE_TARGET_TYPES = ['candidate', 'employee', 'user'] as const;

const CHANNEL_LABEL: Record<string, string> = {
  internal: '站内消息',
  email: '邮件',
  sms: '短信',
  wecom: '企微',
};
const CATEGORY_LABEL: Record<string, string> = {
  interview: '面试邀约',
  offer: 'Offer 通知',
  onboarding: '入职跟进',
  requisition: '需求同步',
  other: '其他',
};

/** 群发消息请求体校验 */
export const messageSendSchema = z.object({
  channel: z.enum(['internal', 'email', 'sms', 'wecom']),
  category: z.string().trim().min(1, '消息分类不能为空').max(40, '消息分类长度不能超过 40 个字符'),
  subject: z.string().trim().min(1, '主题不能为空').max(120, '主题长度不能超过 120 个字符'),
  body: z.string().trim().min(1, '正文不能为空').max(2000, '正文长度不能超过 2000 个字符'),
  target_type: z.enum(['candidate', 'employee', 'user']),
  target_ids: z.array(z.string().uuid('目标 ID 必须是合法 UUID')).min(1, '至少选择一个收件目标').max(200, '单次群发最多 200 个目标'),
  target_name: z.string().trim().max(80, '目标名称长度不能超过 80 个字符').optional(),
});
export type MessageSendInput = z.infer<typeof messageSendSchema>;

/** 空串视为未传 */
const norm = (v: unknown) => (v === '' || v === null ? undefined : v);

/** 列表查询参数校验 */
export const messageListQuerySchema = z.object({
  page: z.preprocess(norm, z.coerce.number().int().min(1).optional()),
  pageSize: z.preprocess(norm, z.coerce.number().int().min(1).max(200).optional()),
  channel: z.preprocess(norm, z.enum(['internal', 'email', 'sms', 'wecom']).optional()),
  status: z.preprocess(norm, z.enum(['queued', 'sent', 'failed', 'read']).optional()),
  category: z.preprocess(norm, z.string().trim().max(40).optional()),
  q: z.preprocess(norm, z.string().trim().max(120).optional()),
});

interface ResolvedTarget {
  id: string;
  name: string;
  /** 可映射到系统账号时为 users.id（候选人不是系统账号，恒为 null） */
  userId: string | null;
  /** 目标在当前租户内不存在 */
  missing: boolean;
}

/** 把目标 ID 解析为「显示名 + 可选系统账号」 */
async function resolveTarget(db: Db, tenantId: string, targetType: string, id: string): Promise<ResolvedTarget> {
  if (targetType === 'candidate') {
    const r = await db.one<any>(`SELECT id, name FROM candidates WHERE tenant_id=$1 AND id=$2`, [tenantId, id]);
    return { id, name: r?.name ?? id, userId: null, missing: !r };
  }
  if (targetType === 'employee') {
    const r = await db.one<any>(`SELECT id, name, user_id FROM employees WHERE tenant_id=$1 AND id=$2`, [tenantId, id]);
    return { id, name: r?.name ?? id, userId: r?.user_id ?? null, missing: !r };
  }
  const r = await db.one<any>(`SELECT id, name FROM users WHERE tenant_id=$1 AND id=$2`, [tenantId, id]);
  return { id, name: r?.name ?? id, userId: r?.id ?? null, missing: !r };
}

/** 通过 webhook 投递（5 秒超时） */
async function deliverViaWebhook(url: string, payload: any): Promise<{ ok: boolean; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok) {
      let detail = '';
      try {
        detail = (await res.text()).slice(0, 200);
      } catch {
        /* 忽略读取响应体失败 */
      }
      return { ok: false, error: `投递网关返回 HTTP ${res.status}${detail ? `：${detail}` : ''}` };
    }
    return { ok: true };
  } catch (e: any) {
    if (e?.name === 'AbortError') return { ok: false, error: '投递网关请求超时（5 秒）' };
    return { ok: false, error: e?.message ? String(e.message) : '投递网关请求失败' };
  } finally {
    clearTimeout(timer);
  }
}

/** 本地日期键 YYYY-MM-DD */
function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export async function messagingRoutes(app: FastifyInstance, db: Db): Promise<void> {
  /* ------------------------------------------------------------------ *
   * GET /api/messages —— 投递记录列表（分页 + 筛选 + 全量计数）
   * ------------------------------------------------------------------ */
  app.get('/api/messages', async (req) => {
    const ctx = req.ctx;
    requirePerm(ctx, 'message:read');
    const raw = req.query as any;
    const q = parse(messageListQuerySchema, raw);
    const { page, pageSize, offset } = paging(raw);

    const params: any[] = [ctx.tenantId];
    const where: string[] = ['tenant_id=$1'];
    if (q.channel) {
      params.push(q.channel);
      where.push(`channel=$${params.length}`);
    }
    if (q.status) {
      params.push(q.status);
      where.push(`status=$${params.length}`);
    }
    if (q.category) {
      params.push(q.category);
      where.push(`category=$${params.length}`);
    }
    if (q.q) {
      params.push(`%${q.q}%`);
      where.push(`(subject ILIKE $${params.length} OR body ILIKE $${params.length} OR target_name ILIKE $${params.length})`);
    }
    const whereSql = where.join(' AND ');

    const totalRow = await db.one<any>(`SELECT count(*)::int AS c FROM message_deliveries WHERE ${whereSql}`, params);
    const itemParams = [...params, pageSize, offset];
    const items = (
      await db.query<any>(
        `SELECT id, channel, category, target_type, target_id, target_name, subject, body, status, provider, error, source,
                sent_at, read_at, created_at, created_by
           FROM message_deliveries
          WHERE ${whereSql}
          ORDER BY created_at DESC, id DESC
          LIMIT $${itemParams.length - 1} OFFSET $${itemParams.length}`,
        itemParams,
      )
    ).rows;

    // counts / channels 均为当前租户全量口径，不受本次筛选影响
    const statusRows = (await db.query<any>(`SELECT status, count(*)::int AS c FROM message_deliveries WHERE tenant_id=$1 GROUP BY status`, [ctx.tenantId])).rows;
    const counts: Record<string, number> = { queued: 0, sent: 0, failed: 0, read: 0 };
    for (const r of statusRows) {
      const key = String(r.status);
      if (key in counts) counts[key] = Number(r.c);
    }
    const channelRows = (await db.query<any>(`SELECT channel, count(*)::int AS c FROM message_deliveries WHERE tenant_id=$1 GROUP BY channel`, [ctx.tenantId])).rows;
    const channels: Record<string, number> = { internal: 0, email: 0, sms: 0, wecom: 0 };
    for (const r of channelRows) {
      const key = String(r.channel);
      if (key in channels) channels[key] = Number(r.c);
    }

    return { items, total: Number(totalRow?.c ?? 0), page, pageSize, counts, channels };
  });

  /* ------------------------------------------------------------------ *
   * GET /api/messages/stats —— 按渠道 / 分类 / 状态统计 + 近 7 天每日投递量
   * ------------------------------------------------------------------ */
  app.get('/api/messages/stats', async (req) => {
    const ctx = req.ctx;
    requirePerm(ctx, 'message:read');
    const tenantId = ctx.tenantId;

    const channelRows = (await db.query<any>(`SELECT channel, count(*)::int AS c FROM message_deliveries WHERE tenant_id=$1 GROUP BY channel`, [tenantId])).rows;
    const channels: Record<string, number> = { internal: 0, email: 0, sms: 0, wecom: 0 };
    for (const r of channelRows) {
      const key = String(r.channel);
      if (key in channels) channels[key] = Number(r.c);
    }

    const categoryRows = (await db.query<any>(`SELECT category, count(*)::int AS c FROM message_deliveries WHERE tenant_id=$1 GROUP BY category`, [tenantId])).rows;
    const categories: Record<string, number> = {};
    for (const c of MESSAGE_CATEGORIES) categories[c] = 0;
    for (const r of categoryRows) categories[String(r.category)] = Number(r.c);

    const statusRows = (await db.query<any>(`SELECT status, count(*)::int AS c FROM message_deliveries WHERE tenant_id=$1 GROUP BY status`, [tenantId])).rows;
    const statuses: Record<string, number> = { queued: 0, sent: 0, failed: 0, read: 0 };
    for (const r of statusRows) {
      const key = String(r.status);
      if (key in statuses) statuses[key] = Number(r.c);
    }

    // 近 7 天（含今天）每日投递量：边界在服务端按本地日切分，避免时区跨日错位
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6, 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
    const dailyRows = (
      await db.query<any>(
        `SELECT created_at FROM message_deliveries WHERE tenant_id=$1 AND created_at >= $2 AND created_at < $3`,
        [tenantId, start, end],
      )
    ).rows;
    const dailyMap = new Map<string, number>();
    for (let i = 0; i < 7; i++) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (6 - i), 0, 0, 0, 0);
      dailyMap.set(dayKey(d), 0);
    }
    for (const r of dailyRows) {
      const key = dayKey(new Date(r.created_at));
      if (dailyMap.has(key)) dailyMap.set(key, (dailyMap.get(key) ?? 0) + 1);
    }
    const daily = Array.from(dailyMap.entries()).map(([date, count]) => ({ date, count }));

    const total = Object.values(statuses).reduce((a, b) => a + b, 0);
    return { total, channels, categories, statuses, daily };
  });

  /* ------------------------------------------------------------------ *
   * POST /api/messages —— 群发消息
   * ------------------------------------------------------------------ */
  app.post('/api/messages', async (req) => {
    const ctx = req.ctx;
    requirePerm(ctx, 'message:write');
    const input = parse(messageSendSchema, req.body);

    const webhookUrl = process.env.HR_MESSAGE_WEBHOOK_URL;
    const failed: Array<{ target_id: string; target_name: string; message: string }> = [];
    const sentItems: Array<{ target_id: string; target_name: string }> = [];

    for (const rawId of input.target_ids) {
      const target = await resolveTarget(db, ctx.tenantId, input.target_type, rawId);
      const targetName = target.missing ? input.target_name || target.name : target.name;

      let status: 'sent' | 'failed' = 'sent';
      let provider = input.channel === 'internal' ? 'internal' : 'local-sim';
      let error: string | null = null;
      let sentAt: Date | null = null;

      if (target.missing) {
        status = 'failed';
        provider = input.channel === 'internal' ? 'internal' : provider;
        error = '收件目标不存在或不属于当前租户';
      } else if (input.channel === 'internal') {
        // 站内消息：目标可映射到系统账号时同步写入通知中心（候选人不是系统账号，只落投递记录）
        status = 'sent';
        provider = 'internal';
        sentAt = new Date();
      } else if (webhookUrl) {
        const result = await deliverViaWebhook(webhookUrl, {
          channel: input.channel,
          category: input.category,
          subject: input.subject,
          body: input.body,
          target: { id: target.id, type: input.target_type, name: targetName },
        });
        provider = 'webhook';
        if (result.ok) {
          status = 'sent';
          sentAt = new Date();
        } else {
          status = 'failed';
          error = result.error || '投递失败';
        }
      } else {
        // 未配置 webhook：本地模拟投递，演示环境不依赖任何第三方凭据
        status = 'sent';
        provider = 'local-sim';
        sentAt = new Date();
      }

      await db.query(
        `INSERT INTO message_deliveries
           (tenant_id, channel, category, target_type, target_id, target_name, subject, body, status, provider, error, source, sent_at, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [
          ctx.tenantId,
          input.channel,
          input.category || 'other',
          input.target_type,
          target.id,
          targetName,
          input.subject,
          input.body,
          status,
          provider,
          error,
          'manual',
          sentAt,
          ctx.userId,
        ],
      );

      if (status === 'sent') {
        sentItems.push({ target_id: target.id, target_name: targetName });
        // 站内消息同步写入通知中心
        if (input.channel === 'internal' && target.userId) {
          await notify(db, ctx.tenantId, target.userId, {
            type: 'message',
            title: input.subject,
            body: input.body,
            link: '/messages',
          });
        }
      } else {
        failed.push({ target_id: target.id, target_name: targetName, message: error || '投递失败' });
      }
    }

    const sent = sentItems.length;
    await audit(db, ctx, {
      action: 'message.send',
      entityType: 'message',
      entityId: null,
      summary: `通过${CHANNEL_LABEL[input.channel] || input.channel}渠道群发 ${input.target_ids.length} 条消息，成功 ${sent} 条，失败 ${failed.length} 条`,
      detail: {
        channel: input.channel,
        category: input.category,
        target_type: input.target_type,
        total: input.target_ids.length,
        sent,
        failed: failed.length,
      },
    });

    return {
      total: input.target_ids.length,
      sent,
      failed,
      // 兼容不同消费口径：sent 为成功条数，failed 为失败目标清单
      sent_count: sent,
      failed_count: failed.length,
      sent_items: sentItems,
    };
  });

  /* ------------------------------------------------------------------ *
   * POST /api/messages/:id/read —— 标记已读
   * ------------------------------------------------------------------ */
  app.post('/api/messages/:id/read', async (req) => {
    const ctx = req.ctx;
    requirePerm(ctx, 'message:write');
    const { id } = req.params as any;

    const row = await db.one<any>(`SELECT * FROM message_deliveries WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id]);
    if (!row) throw notFound('消息记录');

    await db.query(`UPDATE message_deliveries SET status='read', read_at=now() WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id]);

    // 站内消息同步把对应通知置为已读
    if (row.channel === 'internal' && row.target_type !== 'candidate' && row.target_id) {
      const target = await resolveTarget(db, ctx.tenantId, row.target_type, String(row.target_id));
      if (target.userId) {
        const since = new Date(new Date(row.created_at).getTime() - 5 * 60 * 1000);
        await db.query(
          `UPDATE notifications
              SET read_at=now()
            WHERE tenant_id=$1 AND user_id=$2 AND read_at IS NULL
              AND title IS NOT DISTINCT FROM $3
              AND body IS NOT DISTINCT FROM $4
              AND created_at >= $5`,
          [ctx.tenantId, target.userId, row.subject ?? null, row.body ?? null, since],
        );
      }
    }

    return { ok: true, id, status: 'read' };
  });
}
