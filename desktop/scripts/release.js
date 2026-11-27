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
  notes: process.env.RELEASE_NOTES || ''
};
fs.writeFileSync(path.join(OUT, 'version.json'), JSON.stringify(info, null, 2), 'utf8');

console.log('版本   ' + version);
console.log('安装包 ' + exeName + '  ' + info.sizeText);
console.log('sha256 ' + digest);
console.log('清单   generated/release/version.json');
console.log('\n发布命令：');
console.log(`  gh release create ${tag} "${exePath}" "${latest}" "${path.join(OUT, 'version.json')}" \\`);
console.log(`    --title "闪卡冲刺 ${tag}" --notes-file RELEASE_NOTES.md`);
