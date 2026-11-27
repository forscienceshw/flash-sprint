#!/usr/bin/env node
/* 发版：校验安装包、生成 version.json（给外部核账用）、打印 gh 命令。
   版本号唯一来源 = desktop/package.json 的 version。 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
const OUT = path.join(ROOT, 'generated', 'release');
const version = pkg.version;
const tag = 'v' + version;
const exeName = `FlashSprint-Setup-${version}.exe`;
const exePath = path.join(OUT, exeName);

function fail(msg) { console.error('✗ ' + msg); process.exit(1); }
function sha256(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }

if (!fs.existsSync(exePath)) fail(`找不到安装包 ${exeName}，先跑 npm run dist`);
const latest = path.join(OUT, 'latest.yml');
if (!fs.existsSync(latest)) fail('找不到 latest.yml —— 没有它客户端检查不到更新');

const size = fs.statSync(exePath).size;
const digest = sha256(exePath);

// latest.yml 里必须写的是同一个文件、同一个版本
const yml = fs.readFileSync(latest, 'utf8');
if (!yml.includes(exeName)) fail(`latest.yml 指向的不是 ${exeName}`);
if (!yml.includes(version)) fail(`latest.yml 里的版本不是 ${version}`);

/* 更新说明：优先用环境变量，否则读 RELEASE_NOTES.md 里最新那一段。
   之前整份文件都塞进去，更新弹窗里会混着 1.0.0、1.0.1 的历史，用户看不清这次改了什么。 */
function readNotes() {
  if (process.env.RELEASE_NOTES) return process.env.RELEASE_NOTES.trim().slice(0, 2000);
  try {
    const md = fs.readFileSync(path.join(ROOT, 'RELEASE_NOTES.md'), 'utf8');
    // 只取最上面那一节（最新版本）：按行找第一个到下一个 「## 」之间的内容
    const lines = md.split(/\r?\n/);
    const start = lines.findIndex(l => /^##\s/.test(l));
    let end = lines.findIndex((l, i) => i > start && start >= 0 && /^##\s/.test(l));
    if (start < 0) { end = lines.length; }
    const first = lines.slice(start < 0 ? 0 : start, end < 0 ? lines.length : end).join('\n');
    return first
      .replace(/^#+\s.*$/gm, '')          // 去掉标题行，弹窗自己会显示版本
      .replace(/\*\*/g, '')
      .replace(/\n-{3,}\s*$/, '')          // 去掉分节用的 ---
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .slice(0, 2000);
  } catch (e) { return ''; }
}

const info = {
  version,
  tag,
  file: exeName,
  size,
  sizeText: (size / 1048576).toFixed(1) + ' MB',
  sha256: digest,
  publishedAt: new Date().toISOString(),
  minVersion: '1.0.0',
  download: `https://github.com/forscienceshw/flash-sprint/releases/download/${tag}/${encodeURIComponent(exeName)}`,
  notes: readNotes()
};
fs.writeFileSync(path.join(OUT, 'version.json'), JSON.stringify(info, null, 2), 'utf8');

console.log('版本   ' + version);
console.log('安装包 ' + exeName + '  ' + info.sizeText);
console.log('sha256 ' + digest);
console.log('清单   generated/release/version.json');
console.log('\n发布命令：');
console.log(`  gh release create ${tag} "${exePath}" "${latest}" "${path.join(OUT, 'version.json')}" \\`);
console.log(`    --title "闪卡冲刺 ${tag}" --notes-file RELEASE_NOTES.md`);
