/**
 * 简历附件的落盘 / 读取 / 校验逻辑（路由编排见 modules/recruiting.ts）。
 *
 * 约定：
 *  - 所有附件落在仓库根目录下的 data/uploads/<tenantId>/ 下，文件名用 uuid，避免原始文件名带来的路径穿越与覆盖问题；
 *  - 数据库里保存的 storage_path 是相对 ROOT_DIR 的 POSIX 风格路径（例：data/uploads/<tenant>/<uuid>.txt）；
 *  - 读取时必须再次校验解析后的绝对路径仍位于 data/uploads 目录内。
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOT_DIR } from '../db/driver.js';
import { badRequest, notFound } from './util.js';

/** 单个附件大小上限：5MB */
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
/** 上传路由的 body 上限：base64 约为原文件的 4/3，再留 2MB 余量（Fastify 全局 bodyLimit 为 2MB，故此处按路由放宽；超出 5MB 的文件由业务代码返回 400） */
export const UPLOAD_BODY_LIMIT = Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 2 * 1024 * 1024;

/** 允许的扩展名白名单 */
export const ALLOWED_EXTENSIONS = ['.pdf', '.doc', '.docx', '.txt', '.md', '.png', '.jpg', '.jpeg'] as const;
/** 支持文本解析的扩展名 */
export const PARSEABLE_EXTENSIONS = ['.txt', '.md', '.json'] as const;
/** 附件用途 */
export const UPLOAD_KINDS = ['resume', 'portfolio', 'other'] as const;

export type UploadKind = (typeof UPLOAD_KINDS)[number];

const MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

/** 附件根目录（绝对路径） */
export const UPLOAD_ROOT = path.join(ROOT_DIR, 'data', 'uploads');

export function extensionOf(fileName: string): string {
  const base = path.basename(String(fileName ?? '')).trim();
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot).toLowerCase();
}

export function isParseableName(fileName: string): boolean {
  return (PARSEABLE_EXTENSIONS as readonly string[]).includes(extensionOf(fileName));
}

export function mimeOf(fileName: string): string {
  return MIME_BY_EXT[extensionOf(fileName)] || 'application/octet-stream';
}

/**
 * 解码 base64 内容，兼容 `data:...;base64,` 前缀。
 * 非法内容抛 400。
 */
export function decodeBase64(input: unknown): Buffer {
  if (typeof input !== 'string' || !input.trim()) throw badRequest('附件内容为空');
  let raw = input.trim();
  if (/^data:/i.test(raw)) {
    const idx = raw.indexOf(',');
    if (idx < 0) throw badRequest('附件内容不是合法的 Base64 编码');
    if (!/;base64/i.test(raw.slice(0, idx))) throw badRequest('附件内容不是合法的 Base64 编码');
    raw = raw.slice(idx + 1);
  }
  raw = raw.replace(/\s+/g, '');
  if (!raw || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw) || raw.length % 4 === 1) {
    throw badRequest('附件内容不是合法的 Base64 编码');
  }
  const buf = Buffer.from(raw, 'base64');
  if (!buf.length) throw badRequest('附件内容不是合法的 Base64 编码');
  // 重新编码比对，避免 Buffer.from 静默丢弃非法字符导致内容被悄悄截断
  if (buf.toString('base64').replace(/=+$/, '') !== raw.replace(/=+$/, '')) {
    throw badRequest('附件内容不是合法的 Base64 编码');
  }
  return buf;
}

/** 租户附件目录 */
export function uploadDir(tenantId: string): string {
  const safe = String(tenantId ?? '').replace(/[^A-Za-z0-9_-]/g, '');
  if (!safe) throw badRequest('租户标识非法');
  return path.join(UPLOAD_ROOT, safe);
}

/**
 * 把数据库里的 storage_path 解析为绝对路径，并确保结果仍在 data/uploads 目录内（防路径穿越）。
 */
export function resolveUploadPath(storagePath: string): string {
  if (!storagePath || typeof storagePath !== 'string') throw badRequest('附件存储路径非法');
  const normalized = storagePath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized) throw badRequest('附件存储路径非法');
  const abs = path.resolve(ROOT_DIR, normalized);
  const rel = path.relative(UPLOAD_ROOT, abs);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw badRequest('附件存储路径非法');
  return abs;
}

export interface SaveUploadInput {
  tenantId: string;
  fileName: string;
  mimeType?: string | null;
  dataBase64: string;
  kind?: string | null;
}

export interface SavedUpload {
  /** 清洗后的原始文件名（仅用于展示/下载） */
  fileName: string;
  /** 磁盘上的实际文件名 */
  storedName: string;
  mimeType: string;
  sizeBytes: number;
  /** 相对 ROOT_DIR 的 POSIX 风格路径 */
  storagePath: string;
  sha256: string;
  ext: string;
  kind: UploadKind;
}

/**
 * 落盘一个附件。顺序：解码 → 大小上限 → 扩展名白名单 → 写文件。
 */
export async function saveUpload(input: SaveUploadInput): Promise<SavedUpload> {
  const rawName = String(input.fileName ?? '').trim();
  if (!rawName) throw badRequest('文件名不能为空');
  const buf = decodeBase64(input.dataBase64);
  if (buf.length > MAX_UPLOAD_BYTES) throw badRequest('附件大小不能超过 5MB');
  const ext = extensionOf(rawName);
  if (!(ALLOWED_EXTENSIONS as readonly string[]).includes(ext)) {
    throw badRequest(`不支持该附件格式：${ext || '未知格式'}`);
  }
  const dir = uploadDir(input.tenantId);
  await fs.mkdir(dir, { recursive: true });
  const storedName = `${crypto.randomUUID()}${ext}`;
  const abs = path.join(dir, storedName);
  await fs.writeFile(abs, buf);
  const storagePath = path.relative(ROOT_DIR, abs).split(path.sep).join('/');
  const kind = (UPLOAD_KINDS as readonly string[]).includes(String(input.kind ?? '')) ? (input.kind as UploadKind) : 'resume';
  return {
    fileName: path.basename(rawName).slice(0, 200) || '附件',
    storedName,
    mimeType: (input.mimeType && String(input.mimeType).trim()) || mimeOf(rawName),
    sizeBytes: buf.length,
    storagePath,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    ext,
    kind,
  };
}

/** 读取附件内容；文件缺失抛 404 */
export async function readUpload(storagePath: string): Promise<Buffer> {
  const abs = resolveUploadPath(storagePath);
  let buf: Buffer;
  try {
    buf = await fs.readFile(abs);
  } catch {
    throw notFound('附件文件');
  }
  return buf;
}

/** 读取附件文本内容（UTF-8） */
export async function readUploadText(storagePath: string): Promise<string> {
  const buf = await readUpload(storagePath);
  return buf.toString('utf8');
}

/** 删除磁盘上的附件文件；返回是否真的删掉了文件（文件本来就不存在时返回 false） */
export async function deleteUpload(storagePath: string): Promise<boolean> {
  try {
    const abs = resolveUploadPath(storagePath);
    await fs.rm(abs, { force: true });
    return true;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ 简历文本解析 */

/** 技能关键词（大小写不敏感；中文关键词直接匹配，英文关键词按单词边界匹配） */
export const SKILL_KEYWORDS = [
  'Java', 'Go', 'Node.js', 'React', 'Vue', 'TypeScript', 'Python', 'JavaScript', 'SQL',
  'Spring Boot', 'Spring', 'MySQL', 'PostgreSQL', 'Redis', 'MongoDB', 'Kafka', 'RabbitMQ',
  'Docker', 'Kubernetes', 'Linux', 'Git', 'Nginx', 'CI/CD', 'DevOps', 'Elasticsearch',
  'Flutter', 'Android', 'iOS', 'Kotlin', 'Rust', 'C++', 'C#', 'PHP', 'Ruby', 'Scala',
  'Spark', 'Hadoop', '机器学习', '深度学习', '数据分析', '数据挖掘', '算法', '微服务',
  '分布式', '高并发', '架构设计', '性能优化', '用户增长', '产品设计', '前端', '后端',
  '全栈', '小程序', '运维',
];

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE_RE = /(?<!\d)(1[3-9]\d{9})(?!\d)/;
const YEARS_RE = /(\d{1,2})\s*年\s*(?:以上\s*)?(?:的\s*)?(?:工作|从业|研发|开发)?\s*经[验历]/;
const EDU_RULES: Array<[string, RegExp]> = [
  ['博士', /博士/],
  ['研究生', /研究生/],
  ['硕士', /硕士/],
  ['本科', /本科/],
  ['大专', /大专/],
  ['大专', /专科/],
  ['本科', /学士/],
];

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 英文/符号型技能要求左右边界，避免 "Go" 命中 "Google" */
function skillPattern(keyword: string): RegExp {
  const escaped = escapeRegExp(keyword);
  if (/^[\x20-\x7E]+$/.test(keyword)) {
    return new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, 'i');
  }
  return new RegExp(escaped, 'i');
}

export interface ParsedResume {
  email: string | null;
  phone: string | null;
  yearsExperience: number | null;
  education: string | null;
  skills: string[];
  summary: string;
}

/**
 * 从简历纯文本中抽取邮箱、手机号、工作年限、学历与技能关键词，并生成中文摘要。
 */
export function parseResumeText(text: string, candidateName?: string | null): ParsedResume {
  const src = String(text ?? '');
  const email = src.match(EMAIL_RE)?.[0] ?? null;
  const phone = src.match(PHONE_RE)?.[1] ?? null;
  const yearsRaw = src.match(YEARS_RE)?.[1];
  const yearsExperience = yearsRaw ? Number(yearsRaw) : null;
  let education: string | null = null;
  for (const [label, re] of EDU_RULES) {
    if (re.test(src)) { education = label; break; }
  }
  const hit = new Set<string>();
  for (const kw of SKILL_KEYWORDS) {
    if (skillPattern(kw).test(src)) hit.add(kw);
  }
  // 去掉被更长技能包含的短技能（React Native 命中时不再单列 React）
  const all = Array.from(hit);
  const skills = all.filter((k) => !all.some((other) => other !== k && other.toLowerCase().includes(k.toLowerCase())));

  const name = (candidateName || '').trim() || '候选人';
  const parts: string[] = [];
  if (email) parts.push(`邮箱 ${email}`);
  if (phone) parts.push(`手机 ${phone}`);
  if (yearsExperience !== null && !Number.isNaN(yearsExperience)) parts.push(`工作年限约 ${yearsExperience} 年`);
  if (education) parts.push(`学历 ${education}`);
  if (skills.length) parts.push(`技能关键词 ${skills.join('、')}`);
  const summary = parts.length
    ? `${name} 的简历解析结果：${parts.join('；')}。`
    : `${name} 的简历解析结果：未识别到邮箱、手机号、工作年限、学历或技能关键词，建议人工补充简历摘要。`;

  return { email, phone, yearsExperience, education, skills, summary };
}
