#!/usr/bin/env node
/**
 * 开发模式一键启动：同时拉起后端（tsx watch，默认 :3000）与前端（Vite，:5173，/api 代理到 :3000）。
 * 用法：npm run dev   → 浏览器打开 http://127.0.0.1:5173
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWin = process.platform === 'win32';
const npm = isWin ? 'npm.cmd' : 'npm';

const children = [
  { name: 'server', args: ['run', 'dev', '-w', 'server'] },
  { name: 'web', args: ['run', 'dev', '-w', 'web'] },
].map(({ name, args }) => {
  const child = spawn(npm, args, { cwd: root, stdio: 'inherit', shell: isWin, env: { ...process.env, FORCE_COLOR: '1' } });
  child.on('error', (e) => console.error(`[dev] 启动 ${name} 失败：${e.message}`));
  return { name, child };
});

let exiting = false;
function shutdown(code = 0) {
  if (exiting) return;
  exiting = true;
  for (const { child } of children) {
    if (!child.pid || child.exitCode !== null) continue;
    try {
      if (isWin) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else child.kill('SIGTERM');
    } catch { /* 进程可能已退出 */ }
  }
  setTimeout(() => process.exit(code), 500);
}

for (const { name, child } of children) {
  child.on('exit', (code) => {
    if (exiting) return;
    console.log(`\n[dev] ${name} 已退出（code=${code}），正在停止其余进程…`);
    shutdown(code ?? 1);
  });
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
