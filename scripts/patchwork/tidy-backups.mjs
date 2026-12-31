#!/usr/bin/env node
/**
 * 整理校补备份：每章只保留「第一次校补前」那一份原文备份。
 *
 * 旧版按内容哈希去重，正文一变就多存一份，同章会堆出好几份。
 * 本脚本把多余的备份文件移进该章的 `_旧备份/`（不删），台账只留最早那条，
 * 并把已有校补记录回指到保留的那份备份；改写台账前先另存一份台账副本。
 *
 * 用法：
 *   node tidy-backups.mjs --project "<小说项目目录>"   # 全部章节
 *   node tidy-backups.mjs --chapter 1                 # 只整理第 1 章
 *   node tidy-backups.mjs --dry                       # 只看会动什么，不落盘
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const argOf = (name) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] ?? true : null;
};
const PROJECT = path.resolve(String(argOf('project') || process.cwd()));
const BACKUP_DIR = path.join(PROJECT, '校补备份');
const LEDGER = path.join(PROJECT, '校补记录', '校补台账.json');
const only = argOf('chapter');
const dry = Boolean(argOf('dry'));

const stamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

const ledger = JSON.parse(await fs.readFile(LEDGER, 'utf8'));
const chapters = [...new Set(ledger.backups.filter((b) => b.reason === '校补前').map((b) => b.chapter))]
  .filter((n) => !only || String(n) === String(only));

const log = [];
let moved = 0;
for (const chapter of chapters) {
  const mine = ledger.backups
    .filter((b) => b.chapter === chapter && b.reason === '校补前')
    .sort((a, b) => String(a.at).localeCompare(String(b.at)));
  if (mine.length <= 1) { log.push(`第${chapter}章：只有 ${mine.length} 份，跳过`); continue; }
  const keep = mine[0];
  const extra = mine.slice(1);
  const chapterDir = path.dirname(path.join(BACKUP_DIR, keep.file));
  const attic = path.join(chapterDir, '_旧备份');
  for (const record of extra) {
    const from = path.join(BACKUP_DIR, record.file);
    const to = path.join(attic, path.basename(record.file));
    log.push(`第${chapter}章：${path.basename(record.file)}（${record.chars} 字符）→ _旧备份/`);
    if (!dry) {
      await fs.mkdir(attic, { recursive: true });
      await fs.rename(from, to);
    }
    moved++;
  }
  // 台账只留最早那份，已有校补记录回指到它
  ledger.backups = ledger.backups.filter((b) => !extra.includes(b));
  for (const revision of ledger.revisions) {
    if (revision.chapter === chapter && extra.some((b) => b.id === revision.backupId)) revision.backupId = keep.id;
  }
  log.push(`第${chapter}章：保留 ${path.basename(keep.file)}（${keep.chars} 字符，${keep.at}）`);
}

if (!dry && moved) {
  const copy = path.join(PROJECT, '校补记录', `校补台账_整理前_${stamp()}.json`);
  await fs.copyFile(LEDGER, copy);
  await fs.writeFile(LEDGER, `${JSON.stringify(ledger, null, 2)}\n`, 'utf8');
  log.push(`台账已写入，原台账另存：${path.basename(copy)}`);
}
console.log(log.join('\n') || '没有需要整理的备份');
console.log(dry ? '（--dry 演练，未改动任何文件）' : `移动 ${moved} 份`);
