'use strict';
/* 数据目录（userData）解析
 *
 * 默认情况下 Electron 会把设置、题库、进度、浏览器缓存全塞进
 * %APPDATA%\<应用名>，也就是 C 盘。医学题库 + 缓存能到一百多 MB，
 * 装完就悄悄占 C 盘并不合适，所以：
 *
 *   1. 优先级：--data-dir=参数 > FLASHSPRINT_DATA 环境变量 > exe 旁的 data-dir.txt
 *      > 绿色版标记 portable.txt（用它同级的 data\）> 非 C 盘里空间最大的盘
 *   2. 必须在 app ready 之前调用 apply()，否则 Chromium 已经按默认路径建好缓存目录了
 *   3. 安装包的 NSIS 页面会让用户选目录并写 data-dir.txt，正常情况下轮不到第 4 条
 *
 * 只依赖 fs / path，不碰 Electron 的其他能力，方便单测。
 */
const fs = require('fs');
const path = require('path');

const POINTER = 'data-dir.txt';     // 与 exe 同级：内容就是数据目录的绝对路径
const PORTABLE = 'portable.txt';    // 绿色版标记：数据放在 exe 同级的 data\
const FALLBACK_POINTER = 'flash-sprint-data.txt'; // exe 目录不可写时的退路（%LOCALAPPDATA%）

/* 默认目录名。用英文而不是「闪卡数据」：
   ① 跨编码不出错（NSIS 写指针走系统代码页，GBK 路径在别的语言系统上会乱码）；
   ② 用户要在资源管理器、命令行、同步盘里手敲，英文不用切输入法。
   改这里必须同步 build/installer.nsh 的 ComputeDefaultDataDir。 */
const DATA_DIR_NAME = 'FlashSprintData';

/* NSIS 的 FileWrite 走系统代码页（中文系统是 GBK），所以读的时候要认三种编码 */
function decodeText(buf) {
  if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) return buf.slice(2).toString('utf16le');
  if (buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) return buf.slice(3).toString('utf8');
  const utf8 = buf.toString('utf8');
  if (!utf8.includes('\uFFFD')) return utf8;
  try { return new TextDecoder('gbk').decode(buf); } catch (e) { return utf8; }
}

function cleanPath(s) {
  return String(s || '').replace(/^\uFEFF/, '').replace(/^["']|["']$/g, '').trim();
}

function readPointerFile(file) {
  try {
    if (!fs.existsSync(file)) return '';
    const p = cleanPath(decodeText(fs.readFileSync(file)));
    return p && path.isAbsolute(p) ? path.normalize(p) : '';
  } catch (e) { return ''; }
}

/* 找一个能写的非 C 盘，挑剩余空间最大的 */
function bestDrive(exclude) {
  let best = '', bestFree = -1;
  for (const L of 'DEFGHIJKLMNOPQRSTUVWXYZ') {
    if (exclude && exclude.toUpperCase() === L) continue;
    const root = L + ':\\';
    try {
      const st = fs.statfsSync(root);
      fs.accessSync(root, fs.constants.W_OK);
      const free = Number(st.bfree) * Number(st.bsize);
      if (free > bestFree) { bestFree = free; best = root; }
    } catch (e) { /* 没这个盘、没权限、光驱没盘，都跳过 */ }
  }
  return best;
}

function isWritableDir(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, '.write-test-' + process.pid);
    fs.writeFileSync(probe, '1');
    fs.unlinkSync(probe);
    return true;
  } catch (e) { return false; }
}

/* 默认位置：装在哪块盘就放哪块盘；装在 C 盘就找别的盘；实在没有才回退到文档 */
function defaultDir(app) {
  const exeDir = path.dirname(app.getPath('exe'));
  const drive = (exeDir.match(/^([A-Za-z]):/) || [])[1] || '';
  if (drive && drive.toUpperCase() !== 'C') return path.join(drive.toUpperCase() + ':\\', DATA_DIR_NAME);
  const other = bestDrive('C');
  if (other) return path.join(other, DATA_DIR_NAME);
  return path.join(app.getPath('documents'), DATA_DIR_NAME);
}

function resolve(app, argv) {
  const args = argv || process.argv;
  const exeDir = path.dirname(app.getPath('exe'));

  // 1) 命令行：方便自检和排障
  const cli = (args.find(a => /^--data-dir=/.test(a)) || '').replace(/^--data-dir=/, '');
  if (cli && path.isAbsolute(cli)) return { dir: path.normalize(cli), source: 'cli' };

  // 2) 环境变量
  const env = cleanPath(process.env.FLASHSPRINT_DATA);
  if (env && path.isAbsolute(env)) return { dir: path.normalize(env), source: 'env' };

  // 3) exe 旁的指针文件（安装包写的）
  const p1 = readPointerFile(path.join(exeDir, POINTER));
  if (p1) return { dir: p1, source: 'pointer' };

  // 3b) exe 目录不可写时的退路
  const localApp = process.env.LOCALAPPDATA;
  if (localApp) {
    const p2 = readPointerFile(path.join(localApp, FALLBACK_POINTER));
    if (p2) return { dir: p2, source: 'pointer-local' };
  }

  // 4) 绿色版：数据跟着 exe 走
  if (fs.existsSync(path.join(exeDir, PORTABLE))) {
    return { dir: path.join(exeDir, 'data'), source: 'portable' };
  }

  // 5) 都没配：默认不落 C 盘
  return { dir: defaultDir(app), source: 'default' };
}

/* 把数据目录接到 Electron 上。必须在 app ready 之前调用。 */
function apply(app, argv) {
  const info = resolve(app, argv);
  if (!info.dir) return info;
  try { fs.mkdirSync(info.dir, { recursive: true }); } catch (e) { /* 交给后面的可写性检查 */ }
  try { app.setPath('userData', info.dir); } catch (e) { return { dir: '', source: 'error', error: String(e && e.message || e) }; }
  try { app.setPath('sessionData', path.join(info.dir, 'session')); } catch (e) {}
  try { app.setPath('crashDumps', path.join(info.dir, 'crash')); } catch (e) {}
  return info;
}

/* 指针文件写到 exe 旁边；不行就退到 LOCALAPPDATA（一个几十字节的小文件） */
function writePointer(app, dir) {
  const exeDir = path.dirname(app.getPath('exe'));
  const tries = [path.join(exeDir, POINTER)];
  if (process.env.LOCALAPPDATA) tries.push(path.join(process.env.LOCALAPPDATA, FALLBACK_POINTER));
  let lastErr = null;
  for (const f of tries) {
    try {
      fs.writeFileSync(f, dir, 'utf8');
      return { ok: true, file: f };
    } catch (e) { lastErr = e; }
  }
  return { ok: false, error: '写不了目录记录文件：' + ((lastErr && lastErr.message) || '未知原因') };
}

/* 迁移时跳过的东西：全是可再生的缓存/日志，以及历次下载的安装包。
   `updates` 尤其不能搬 —— 旧目录里常常躺着好几个 84 MB 的 Setup，
   一起复制过去既拖慢首次启动，又在新目录里留一堆没用的旧安装包。 */
const SKIP_DIRS = new Set([
  'Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache',
  'ShaderCache', 'GrShaderCache', 'GraphiteDawnCache', 'Crashpad', 'crash', 'logs', 'session',
  'updates'
]);

/* 复制数据目录（跳过可再生的缓存）。force=false，不覆盖目标已有文件。 */
function copyTree(src, dst) {
  let copied = 0;
  const walk = (from, to) => {
    fs.mkdirSync(to, { recursive: true });
    for (const ent of fs.readdirSync(from, { withFileTypes: true })) {
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name)) continue;
        walk(path.join(from, ent.name), path.join(to, ent.name));
      } else if (ent.isFile()) {
        const target = path.join(to, ent.name);
        if (fs.existsSync(target)) continue;
        try { fs.copyFileSync(path.join(from, ent.name), target); copied++; } catch (e) { /* 单个失败不打断 */ }
      }
    }
  };
  walk(src, dst);
  return copied;
}

/* 从旧位置（默认的 %APPDATA%\应用名）搬一次数据过来 */
function adoptLegacy(app, target) {
  try {
    const legacy = path.join(app.getPath('appData'), app.getName());
    if (path.resolve(legacy) === path.resolve(target)) return { adopted: false };
    if (fs.existsSync(path.join(target, 'settings.json'))) return { adopted: false };
    if (!fs.existsSync(path.join(legacy, 'settings.json'))) return { adopted: false };
    const n = copyTree(legacy, target);
    return { adopted: true, copied: n, from: legacy };
  } catch (e) { return { adopted: false, error: String(e && e.message || e) }; }
}

module.exports = { POINTER, PORTABLE, DATA_DIR_NAME, resolve, apply, writePointer, copyTree, adoptLegacy, defaultDir, isWritableDir, decodeText };
