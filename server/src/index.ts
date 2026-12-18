import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb } from './db/driver.js';
import { migrate } from './db/migrate.js';
import { seedDemo } from './db/seed.js';
import { buildApp } from './app.js';
import { syncRolePermissions } from './lib/p2.js';
import { seedP2 } from './db/p2seed.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// 加载 server/.env（若存在）：简单 KEY=VALUE 解析，不引入额外依赖
for (const envPath of [path.resolve(here, '../.env'), path.resolve(here, '../../.env')]) {
  if (!fs.existsSync(envPath)) continue;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
  break;
}

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';

const db = await createDb();
await migrate(db);
await syncRolePermissions(db);

// 首次启动且库为空时自动写入演示数据，保证开箱即用
const tenantCount = (await db.one<{ c: number }>(`SELECT count(*)::int AS c FROM tenants`))?.c ?? 0;
if (tenantCount === 0) {
  const { tenantId } = await seedDemo(db);
  console.log(`[beichen-hr] 已初始化演示数据 tenant=${tenantId}`);
} else {
  // 已有 P1 演示库升级到 P2：增量写入 P2 演示数据，不破坏既有业务数据
  const tenant = await db.one<any>(`SELECT id FROM tenants ORDER BY created_at ASC LIMIT 1`);
  if (tenant) {
    const p2Count = Number((await db.one<any>(`SELECT count(*)::int AS c FROM training_courses WHERE tenant_id=$1`, [tenant.id]))?.c ?? 0);
    if (p2Count === 0 && process.env.SKIP_P2_SEED !== '1') {
      await seedP2(db, tenant.id);
      console.log(`[beichen-hr] 已补充 P2 演示数据 tenant=${tenant.id}`);
    }
  }
}

const app = await buildApp(db, { logger: process.env.NODE_ENV !== 'test' });
try {
  await app.listen({ port: PORT, host: HOST });
  console.log(`[beichen-hr] 服务已启动：http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}  (db=${db.kind})`);
} catch (e) {
  console.error(e);
  process.exit(1);
}

let closing = false;
async function shutdown(sig: string) {
  if (closing) return; closing = true;
  console.log(`\n[beichen-hr] 收到 ${sig}，正在关闭…`);
  try { await app.close(); await db.close(); } catch (e) { console.error(e); }
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
