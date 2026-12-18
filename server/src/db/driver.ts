/**
 * 数据库访问层：同一套 Db 接口支持两种驱动
 *  - 生产：DATABASE_URL → node-postgres 连接真实 PostgreSQL
 *  - 本地开发/演示/测试：未配置 DATABASE_URL 时使用 PGlite（PostgreSQL 19 WASM 内核，SQL 方言一致）
 */
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface QueryResult<T = any> {
  rows: T[];
  rowCount: number;
}
export interface Db {
  kind: 'postgres' | 'pglite';
  query<T = any>(text: string, params?: any[]): Promise<QueryResult<T>>;
  /** 执行多语句 SQL 脚本（无参数） */
  exec(text: string): Promise<void>;
  one<T = any>(text: string, params?: any[]): Promise<T | null>;
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(here, '../../..');

function wrapPgClient(client: pg.Pool | pg.PoolClient, close: () => Promise<void>): Db {
  const db: Db = {
    kind: 'postgres',
    async query<T>(text: string, params: any[] = []) {
      const r = params.length ? await client.query(text, params) : await client.query(text);
      return { rows: r.rows as T[], rowCount: r.rowCount ?? 0 };
    },
    async exec(text: string) {
      await client.query(text);
    },
    async one<T>(text: string, params: any[] = []) {
      const r = params.length ? await client.query(text, params) : await client.query(text);
      return (r.rows[0] as T) ?? null;
    },
    async tx<T>(fn: (d: Db) => Promise<T>) {
      if (!(client instanceof pg.Pool)) {
        // 已在事务中：使用 SAVEPOINT 支持嵌套
        const sp = 'sp_' + Math.random().toString(36).slice(2);
        await client.query(`SAVEPOINT ${sp}`);
        try {
          const out = await fn(db);
          await client.query(`RELEASE SAVEPOINT ${sp}`);
          return out;
        } catch (e) {
          await client.query(`ROLLBACK TO SAVEPOINT ${sp}`);
          throw e;
        }
      }
      const c = await client.connect();
      await c.query('BEGIN');
      try {
        const out = await fn(wrapPgClient(c, async () => {}));
        await c.query('COMMIT');
        return out;
      } catch (e) {
        await c.query('ROLLBACK');
        throw e;
      } finally {
        c.release();
      }
    },
    close,
  };
  return db;
}

export interface CreateDbOptions {
  /** 测试用：内存数据库 */
  memory?: boolean;
  /** 覆盖数据目录 */
  dataDir?: string;
}

export async function createDb(opts: CreateDbOptions = {}): Promise<Db> {
  const url = process.env.DATABASE_URL;
  if (url && !opts.memory) {
    const pool = new pg.Pool({ connectionString: url, max: 10 });
    // 统一 timestamptz / date 的解析为 JS Date；数值类型 int8 仍由 SQL 显式 ::int 转换
    return wrapPgClient(pool, async () => {
      await pool.end();
    });
  }

  const dataDir = opts.memory || process.env.NODE_ENV === 'test'
    ? undefined
    : (opts.dataDir || process.env.PGLITE_DATA_DIR || path.join(ROOT_DIR, 'data', 'pglite'));
  const lite = dataDir ? new PGlite(dataDir) : new PGlite();
  await lite.waitReady;

  const wrapLite = (q: any): Db => ({
    kind: 'pglite',
    async query<T>(text: string, params: any[] = []) {
      const r = params.length ? await q.query(text, params) : await q.query(text);
      const rows = (r.rows ?? []) as T[];
      return { rows, rowCount: rows.length || (r as any).affectedRows || 0 };
    },
    async exec(text: string) {
      await q.exec(text);
    },
    async one<T>(text: string, params: any[] = []) {
      const r = params.length ? await q.query(text, params) : await q.query(text);
      return ((r.rows ?? [])[0] as T) ?? null;
    },
    async tx<T>(fn: (d: Db) => Promise<T>) {
      return q.transaction(async (tx: any) => fn(wrapLite(tx)));
    },
    close: async () => {},
  });

  const db = wrapLite(lite);
  db.close = async () => {
    await lite.close();
  };
  return db;
}

/** 把数据库行中的 Date 转成稳定可序列化的形式，并移除内部字段 */
export function normalizeValue(v: any): any {
  if (v === null || v === undefined) return v;
  if (v instanceof Date) {
    // date-only 类型在 PGlite/pg 中会被解析为 UTC 零点
    if (v.getUTCHours() === 0 && v.getUTCMinutes() === 0 && v.getUTCSeconds() === 0 && v.getUTCMilliseconds() === 0) {
      return v.toISOString().slice(0, 10);
    }
    return v.toISOString();
  }
  if (Array.isArray(v)) return v.map(normalizeValue);
  if (typeof v === 'object') {
    const out: Record<string, any> = {};
    for (const [k, val] of Object.entries(v)) out[k] = normalizeValue(val);
    return out;
  }
  return v;
}

export function normalizeRow<T = any>(row: any): T {
  return normalizeValue(row) as T;
}
