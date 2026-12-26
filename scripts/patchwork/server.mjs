#!/usr/bin/env node
/**
 * 校补台 · 本地服务（chinese-novelist skill 的可写端）
 *
 * 书房（scripts/visual/workbench.mjs）只读观察；校补台只做一件事：
 * 把「选中 → 右键校补 → 行内改词 → 替换」落到 正文/*.md 上，并强制满足两条硬约束：
 *   1. 每章只在第一次校补前把原文整篇备份一次，之后改多少次都不再新增；
 *   2. 每一次替换都可回滚：单条回滚 / 撤销最近一次 / 整篇恢复到那份原文备份
 *      （恢复前另存 `_恢复前/` 保护快照，不计入备份）。
 *
 * 台账在 `校补记录/校补台账.json`，备份在 `校补备份/`，两者都是派生资料，
 * 正文 `正文/第NNN章-标题.md` 仍是唯一事实源。
 *
 * 用法：
 *   node server.mjs --project "<小说项目目录>"            # 默认端口 5113
 *   node server.mjs --project "<小说项目目录>" --port 5114
 *   node server.mjs                                       # 项目目录默认取当前工作目录
 *
 * 只监听 127.0.0.1，并校验 Host 头，局域网与外部页面都访问不到。
 */
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const argOf = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 && process.argv[at + 1] ? process.argv[at + 1] : fallback;
};

const PROJECT = path.resolve(argOf('project', process.cwd()));
const PORT = Number(argOf('port', process.env.PORT || 5113));
const CHAPTER_DIR = path.join(PROJECT, '正文');
const BACKUP_DIR = path.join(PROJECT, '校补备份');
const LEDGER_FILE = path.join(PROJECT, '校补记录', '校补台账.json');
const UI_FILE = path.join(here, 'index.html');
const MAX_BODY = 1024 * 1024;

const sha = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16);
const stamp = (date = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
};
const fail = (status, message) => Object.assign(new Error(message), { status });
const readText = (file) => fs.readFile(file, 'utf8');
async function writeAtomic(file, text) {
  const tmp = `${file}.tmp-${process.pid}`;
  await fs.writeFile(tmp, text, 'utf8');
  await fs.rename(tmp, file);
}

/* ---------------- 章节 ---------------- */
const CHAPTER_RE = /^第(\d+)章-(.+)\.md$/;

async function listChapters() {
  let names = [];
  try { names = await fs.readdir(CHAPTER_DIR); } catch { return []; }
  const items = [];
  for (const name of names) {
    const match = name.match(CHAPTER_RE);
    if (!match) continue;
    const text = await readText(path.join(CHAPTER_DIR, name));
    items.push({
      n: Number(match[1]),
      title: match[2],
      file: name,
      chars: (text.match(/[\u4e00-\u9fa5]/g) || []).length,
    });
  }
  items.sort((a, b) => a.n - b.n);
  const ledger = await loadLedger();
  for (const item of items) {
    item.revisions = ledger.revisions.filter((r) => r.chapter === item.n && !r.rolledBackAt).length;
  }
  return items;
}

async function findChapter(n) {
  const names = await fs.readdir(CHAPTER_DIR);
  const hit = names.find((name) => {
    const match = name.match(CHAPTER_RE);
    return match && Number(match[1]) === n;
  });
  if (!hit) throw fail(404, `没有第 ${n} 章的文件`);
  return { n, file: hit, title: hit.match(CHAPTER_RE)[2], full: path.join(CHAPTER_DIR, hit) };
}

/* ---------------- 台账（校补记录 + 备份索引） ---------------- */
const EMPTY_LEDGER = { version: 1, revisions: [], backups: [] };

async function loadLedger() {
  try {
    const raw = JSON.parse(await readText(LEDGER_FILE));
    return {
      version: 1,
      revisions: Array.isArray(raw.revisions) ? raw.revisions : [],
      backups: Array.isArray(raw.backups) ? raw.backups : [],
    };
  } catch { return { ...EMPTY_LEDGER, revisions: [], backups: [] }; }
}

async function saveLedger(ledger) {
  await fs.mkdir(path.dirname(LEDGER_FILE), { recursive: true });
  await writeAtomic(LEDGER_FILE, `${JSON.stringify(ledger, null, 2)}\n`);
}

/** 每章只在第一次校补前整篇备份一次原文；之后无论正文怎么变都不再新增 */
async function ensureBackup(chapter, text, reason = '校补前') {
  const ledger = await loadLedger();
  const existed = ledger.backups.find((b) => b.chapter === chapter.n && b.reason === reason);
  if (existed) return { backup: existed, created: false };
  const dir = path.join(BACKUP_DIR, `第${String(chapter.n).padStart(3, '0')}章-${chapter.title}`);
  await fs.mkdir(dir, { recursive: true });
  const hash = sha(text);
  const name = `${stamp()}_${hash}.md`;
  await fs.writeFile(path.join(dir, name), text, 'utf8');
  const record = {
    id: `bk_${Date.now().toString(36)}_${hash.slice(0, 4)}`,
    chapter: chapter.n,
    file: path.relative(BACKUP_DIR, path.join(dir, name)).split(path.sep).join('/'),
    hash,
    at: new Date().toISOString(),
    reason,
    chars: text.length,
  };
  ledger.backups.push(record);
  await saveLedger(ledger);
  return { backup: record, created: true };
}

/** 整篇恢复是不可逆操作：恢复前存一份保护性快照，但不计入「原文备份」 */
async function snapshotBeforeRestore(chapter, text) {
  const dir = path.join(BACKUP_DIR, `第${String(chapter.n).padStart(3, '0')}章-${chapter.title}`, '_恢复前');
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${stamp()}.md`);
  await fs.writeFile(file, text, 'utf8');
  return file;
}

/* ---------------- 校补 / 回滚 ---------------- */
function locate(text, needle, hint) {
  if (!needle) {
    const at = Math.max(0, Math.min(text.length, Number(hint) || 0));
    return at;
  }
  let best = -1;
  let from = 0;
  while (true) {
    const at = text.indexOf(needle, from);
    if (at < 0) break;
    if (best < 0 || Math.abs(at - hint) < Math.abs(best - hint)) best = at;
    from = at + 1;
  }
  return best;
}

async function replace(chapter, { start, end, expected, replacement }) {
  const text = await readText(chapter.full);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > text.length || end <= start) {
    throw fail(400, '选区位置不合法，请重新划选');
  }
  const actual = text.slice(start, end);
  if (actual !== expected) {
    throw fail(409, '正文已变动，选区对不上原文了。请刷新后重新划选。');
  }
  const before = await ensureBackup(chapter, text, '校补前');
  const next = text.slice(0, start) + replacement + text.slice(end);
  await writeAtomic(chapter.full, next);

  const ledger = await loadLedger();
  const revision = {
    id: `rv_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
    chapter: chapter.n,
    file: chapter.file,
    at: new Date().toISOString(),
    start,
    end,
    old: actual,
    new: replacement,
    backupId: before.backup.id,
    rolledBackAt: null,
  };
  ledger.revisions.push(revision);
  await saveLedger(ledger);
  return { revision, text: next, backup: before.backup, backupCreated: before.created };
}

async function rollback(chapter, id) {
  const ledger = await loadLedger();
  const revision = ledger.revisions.find((r) => r.id === id && r.chapter === chapter.n);
  if (!revision) throw fail(404, '找不到这条校补记录');
  if (revision.rolledBackAt) throw fail(409, '这条校补已经回滚过了');
  const text = await readText(chapter.full);
  const at = locate(text, revision.new, revision.start);
  if (at < 0) throw fail(409, '当前正文里找不到这次校补后的文字（可能被后续校补或手工编辑改动过），请改用下面的整篇备份恢复。');
  const next = text.slice(0, at) + revision.old + text.slice(at + revision.new.length);
  await writeAtomic(chapter.full, next);
  revision.rolledBackAt = new Date().toISOString();
  await saveLedger(ledger);
  return { text: next, revision };
}

async function restore(chapter, backupId) {
  const ledger = await loadLedger();
  const record = ledger.backups.find((b) => b.id === backupId && b.chapter === chapter.n);
  if (!record) throw fail(404, '找不到这份备份');
  const current = await readText(chapter.full);
  const safety = await snapshotBeforeRestore(chapter, current);
  const text = await readText(path.join(BACKUP_DIR, record.file));
  await writeAtomic(chapter.full, text);
  return { text, restoredFrom: record, safety };
}

/* ---------------- HTTP ---------------- */
async function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (Buffer.byteLength(body) > MAX_BODY) reject(fail(413, '请求太大'));
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

const json = (res, status, value) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
};

async function chapterPayload(n) {
  const chapter = await findChapter(n);
  const text = await readText(chapter.full);
  const ledger = await loadLedger();
  return {
    n: chapter.n,
    title: chapter.title,
    file: chapter.file,
    text,
    revisions: ledger.revisions.filter((r) => r.chapter === n).slice().reverse(),
    backups: ledger.backups.filter((b) => b.chapter === n).slice().reverse(),
    project: PROJECT,
  };
}

const server = http.createServer(async (req, res) => {
  const host = req.headers.host || '';
  if (!/^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(host)) return json(res, 403, { error: '只允许本机访问' });
  const url = new URL(req.url, `http://${host}`);
  const route = url.pathname;
  try {
    if (req.method === 'GET' && (route === '/' || route === '/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(await readText(UI_FILE));
      return;
    }
    if (req.method === 'GET' && route === '/api/chapters') {
      return json(res, 200, { project: PROJECT, chapters: await listChapters() });
    }
    if (req.method === 'GET' && route === '/api/chapter') {
      const n = Number(url.searchParams.get('n'));
      return json(res, 200, await chapterPayload(n));
    }
    if (req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const n = Number(body.n);
      const chapter = await findChapter(n);
      if (route === '/api/begin') {
        const text = await readText(chapter.full);
        const before = await ensureBackup(chapter, text, '校补前');
        return json(res, 200, { backup: before.backup, created: before.created, chars: text.length });
      }
      if (route === '/api/replace') {
        const result = await replace(chapter, body);
        return json(res, 200, { ok: true, revision: result.revision, backupCreated: result.backupCreated, backup: result.backup });
      }
      if (route === '/api/rollback') {
        const result = await rollback(chapter, String(body.id || ''));
        return json(res, 200, { ok: true, revision: result.revision });
      }
      if (route === '/api/restore') {
        const result = await restore(chapter, String(body.id || ''));
        return json(res, 200, { ok: true, restoredFrom: result.restoredFrom });
      }
      if (route === '/api/undo') {
        const ledger = await loadLedger();
        const latest = ledger.revisions.filter((r) => r.chapter === n && !r.rolledBackAt).pop();
        if (!latest) throw fail(404, '本章还没有可撤销的校补');
        const result = await rollback(chapter, latest.id);
        return json(res, 200, { ok: true, revision: result.revision });
      }
    }
    return json(res, 404, { error: '没有这个接口' });
  } catch (error) {
    return json(res, error.status || 500, { error: error.message || '出错了' });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : PORT;
  console.log(`校补台已启动  http://127.0.0.1:${port}/`);
  console.log(`项目目录      ${PROJECT}`);
});
