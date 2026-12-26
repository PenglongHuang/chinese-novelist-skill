import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const serverFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'server.mjs');
const ORIGINAL = '他把账本翻到最后一页，上面只有一个名字。\n';

/** 建一个最小项目：正文/第001章-旧账.md */
async function project() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'patchwork-'));
  await fs.mkdir(path.join(root, '正文'), { recursive: true });
  await fs.writeFile(path.join(root, '正文', '第001章-旧账.md'), ORIGINAL, 'utf8');
  return root;
}

/** 启一个校补台实例（端口 0 由系统分配），返回调用器与关闭函数 */
async function start(root) {
  const child = spawn(process.execPath, [serverFile, '--project', root, '--port', '0'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const port = await new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error(`启动超时：${buffer}`)), 10000);
    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString();
      const hit = buffer.match(/127\.0\.0\.1:(\d+)/);
      if (hit) { clearTimeout(timer); resolve(Number(hit[1])); }
    });
    child.stderr.on('data', (chunk) => { buffer += chunk.toString(); });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`进程退出 ${code}：${buffer}`)); });
  });
  const call = async (route, body) => {
    const res = await fetch(`http://127.0.0.1:${port}${route}`, body === undefined
      ? {}
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  return { call, stop: () => child.kill() };
}

const body = (root) => fs.readFile(path.join(root, '正文', '第001章-旧账.md'), 'utf8');

/** 台账只在真正落盘后才有；没有文件时按空台账看待 */
async function readLedger(root) {
  try {
    return JSON.parse(await fs.readFile(path.join(root, '校补记录', '校补台账.json'), 'utf8'));
  } catch {
    return { version: 1, revisions: [], backups: [] };
  }
}

export const tests = [
  ['每章只在第一次校补前备份一次，替换写入台账', async () => {
    const root = await project();
    const server = await start(root);
    try {
      const first = await server.call('/api/begin', { n: 1 });
      const again = await server.call('/api/begin', { n: 1 });
      assert.equal(first.status, 200);
      assert.equal(first.data.created, true);
      assert.equal(again.data.created, false, '第二次不应再备份');

      const start0 = ORIGINAL.indexOf('只有一个名字');
      const replaced = await server.call('/api/replace', {
        n: 1, start: start0, end: start0 + '只有一个名字'.length, expected: '只有一个名字', replacement: '只剩半个名字',
      });
      assert.equal(replaced.status, 200);
      assert.equal(replaced.data.backupCreated, false, '已有备份就不再新增');
      assert((await body(root)).includes('只剩半个名字'));

      const ledger = JSON.parse(await fs.readFile(path.join(root, '校补记录', '校补台账.json'), 'utf8'));
      assert.equal(ledger.backups.length, 1);
      assert.equal(ledger.revisions.length, 1);
      assert.equal(ledger.revisions[0].old, '只有一个名字');
      assert.equal(ledger.revisions[0].new, '只剩半个名字');

      const files = await fs.readdir(path.join(root, '校补备份', '第001章-旧账'));
      assert.equal(files.filter((name) => name.endsWith('.md')).length, 1);
    } finally { server.stop(); }
  }],

  ['选区对不上原文时拒绝改稿，正文不动', async () => {
    const root = await project();
    const server = await start(root);
    try {
      const res = await server.call('/api/replace', { n: 1, start: 0, end: 3, expected: '他不该', replacement: '某某' });
      assert.equal(res.status, 409);
      assert.equal(await body(root), ORIGINAL);
      const ledger = await readLedger(root);
      assert.equal(ledger.revisions.length, 0);
    } finally { server.stop(); }
  }],

  ['单条回滚与撤销最近一次都能还原原句', async () => {
    const root = await project();
    const server = await start(root);
    try {
      const at = ORIGINAL.indexOf('账本');
      const one = await server.call('/api/replace', { n: 1, start: at, end: at + 2, expected: '账本', replacement: '名册' });
      assert.equal(one.status, 200);
      const rollback = await server.call('/api/rollback', { n: 1, id: one.data.revision.id });
      assert.equal(rollback.status, 200);
      assert.equal(await body(root), ORIGINAL);

      const again = await server.call('/api/replace', { n: 1, start: at, end: at + 2, expected: '账本', replacement: '册子' });
      const undo = await server.call('/api/undo', { n: 1 });
      assert.equal(undo.status, 200);
      assert.equal(await body(root), ORIGINAL);
      assert.equal(again.data.revision.rolledBackAt, null, '替换时记录尚未回滚');
    } finally { server.stop(); }
  }],

  ['整篇恢复回到原文备份，恢复前另存保护快照', async () => {
    const root = await project();
    const server = await start(root);
    try {
      const begin = await server.call('/api/begin', { n: 1 });
      await fs.writeFile(path.join(root, '正文', '第001章-旧账.md'), '整章被改乱了。\n', 'utf8');
      const restored = await server.call('/api/restore', { n: 1, id: begin.data.backup.id });
      assert.equal(restored.status, 200);
      assert.equal(await body(root), ORIGINAL);

      const safety = await fs.readdir(path.join(root, '校补备份', '第001章-旧账', '_恢复前'));
      assert.equal(safety.length, 1);
      const ledger = JSON.parse(await fs.readFile(path.join(root, '校补记录', '校补台账.json'), 'utf8'));
      assert.equal(ledger.backups.length, 1, '保护快照不计入原文备份');
    } finally { server.stop(); }
  }],
];
