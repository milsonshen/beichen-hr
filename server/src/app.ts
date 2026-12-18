import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Db } from './db/driver.js';
import { AppError, badRequest } from './lib/util.js';
import { authenticate, authRoutes } from './modules/auth.js';
import { platformRoutes } from './modules/platform.js';
import { orgRoutes } from './modules/org.js';
import { employeeRoutes } from './modules/employees.js';
import { recruitingRoutes } from './modules/recruiting.js';
import { candidateTagsRoutes } from './modules/candidateTags.js';
import { offerRoutes } from './modules/offers.js';
import { messagingRoutes } from './modules/messaging.js';
import { onboardingRoutes } from './modules/onboarding.js';
import { aiRoutes } from './modules/ai.js';
import { workflowRoutes } from './modules/workflowRoutes.js';
import { attendanceRoutes } from './modules/attendance.js';
import { payrollRoutes } from './modules/payroll.js';
import { performanceRoutes } from './modules/performance.js';
import { trainingRoutes } from './modules/training.js';
import { selfRoutes } from './modules/self.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const webDist = path.resolve(here, '../../web/dist');

export async function buildApp(db: Db, opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 2 * 1024 * 1024 });

  await app.register(cors, { origin: true, methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'], allowedHeaders: ['Content-Type', 'Authorization'] });

  // 统一错误结构：{ error: { code, message, details? } }
  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof AppError) return reply.code(err.status).send({ error: { code: err.code, message: err.message, details: err.details } });
    if (err?.validation) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: err.message } });
    if (err?.statusCode === 400 && err?.code === 'FST_ERR_CTP_INVALID_JSON_BODY') return reply.code(400).send({ error: { code: 'BAD_JSON', message: '请求体不是合法的 JSON' } });
    if (err?.code === 'FST_ERR_CTP_EMPTY_JSON_BODY') return reply.code(400).send({ error: { code: 'EMPTY_BODY', message: '请求体为空，请勿为无内容请求设置 application/json' } });
    // 其余 Fastify 自身的 4xx（如请求体过大、URL 非法）保留其状态码，不要一律吞成 500
    if (typeof err?.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 500 && String(err?.code || '').startsWith('FST_ERR_')) {
      return reply.code(err.statusCode).send({ error: { code: 'BAD_REQUEST', message: err.message || '请求无法处理' } });
    }
    const pgCode = err?.code;
    if (pgCode === '23505') return reply.code(409).send({ error: { code: 'CONFLICT', message: '数据已存在，请检查唯一字段' } });
    if (pgCode === '23503') return reply.code(409).send({ error: { code: 'REFERENCE_ERROR', message: '存在关联数据，无法完成该操作' } });
    if (pgCode === '22P02') return reply.code(400).send({ error: { code: 'BAD_REQUEST', message: '参数格式不正确' } });
    if (pgCode === '23514') return reply.code(400).send({ error: { code: 'BAD_REQUEST', message: '数据不满足约束条件' } });
    req.log.error(err);
    console.error('[error]', req.method, req.url, err?.message || err);
    return reply.code(500).send({ error: { code: 'INTERNAL_ERROR', message: '服务器内部错误，请稍后重试' } });
  });

  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/')) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: '接口不存在' } });
    const pathname = req.url.split('?')[0];
    // 浏览器默认会探测 /favicon.ico：没有就返回 204，不要制造 404 控制台噪音
    if (pathname === '/favicon.ico') return reply.code(204).send();
    // 静态资源（带扩展名）缺失时直接 404，绝不回退成 index.html：
    // 否则浏览器会把 HTML 当作 JS 模块执行，报 “Failed to load module script”。
    if (/\.[a-z0-9]+$/i.test(pathname)) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: '资源不存在' } });
    if (req.method === 'GET' && fs.existsSync(path.join(webDist, 'index.html')) && (reply as any).sendFile) {
      return (reply as any).sendFile('index.html');
    }
    return reply.code(404).send({ error: { code: 'NOT_FOUND', message: '页面不存在' } });
  });

  // 认证：除公开接口与静态资源外，全部要求 Bearer Token
  app.addHook('onRequest', async (req) => {
    const url = req.url.split('?')[0];
    if (req.method === 'OPTIONS') return;
    if (!url.startsWith('/api/')) return;
    if (url === '/api/health' || url === '/api/auth/login') return;
    await authenticate(db, req);
  });

  app.get('/api/health', async () => ({ ok: true, db: db.kind, time: new Date().toISOString() }));

  await app.register(async (a) => { await authRoutes(a, db); });
  await app.register(async (a) => { await platformRoutes(a, db); });
  await app.register(async (a) => { await orgRoutes(a, db); });
  await app.register(async (a) => { await employeeRoutes(a, db); });
  await app.register(async (a) => { await recruitingRoutes(a, db); });
  await app.register(async (a) => { await candidateTagsRoutes(a, db); });
  await app.register(async (a) => { await offerRoutes(a, db); });
  await app.register(async (a) => { await messagingRoutes(a, db); });
  await app.register(async (a) => { await onboardingRoutes(a, db); });
  await app.register(async (a) => { await aiRoutes(a, db); });
  await app.register(async (a) => { await workflowRoutes(a, db); });
  await app.register(async (a) => { await attendanceRoutes(a, db); });
  await app.register(async (a) => { await payrollRoutes(a, db); });
  await app.register(async (a) => { await performanceRoutes(a, db); });
  await app.register(async (a) => { await trainingRoutes(a, db); });
  await app.register(async (a) => { await selfRoutes(a, db); });

  if (fs.existsSync(webDist)) {
    // wildcard:true —— 静态资源在“请求时”按路径读盘，前端重新构建（bundle hash 变化）
    // 后无需重启后端即可生效；否则新 hash 会被 SPA 回退成 index.html 导致白屏。
    await app.register(fastifyStatic, { root: webDist, prefix: '/', wildcard: true, index: ['index.html'], cacheControl: false });
  }

  return app;
}

export { badRequest };
