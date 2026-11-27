#!/usr/bin/env node
/* 把 app.template.html 变成桌面版页面：题库外置成文件、注入桌面外壳资源。
   网页版仍由 build.py 生成，两边共用同一个模板。 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', '..');
const out = path.resolve(__dirname, '..', 'renderer');
const decksDir = path.join(out, 'decks');

const MAP = [
  ['题库-外科学.json', 'surgery.json'],
  ['题库-妇产科学.json', 'obgyn.json'],
  ['题库-内科学.json', 'internal.json'],
  ['题库-儿科学.json', 'pediatric.json'],
  ['题库-神经病学.json', 'neuro.json']
];

function main() {
  const tplPath = path.join(root, 'app.template.html');
  let html = fs.readFileSync(tplPath, 'utf8');

  html = html.replace('__DECKS__', '{"decks":[]}');
  html = html.replace('<!--DESKTOP_ASSETS-->', '<link rel="stylesheet" href="desktop-ui.css">');
  html = html.replace('<!--DESKTOP_SCRIPT-->', '<script src="desktop-ui.js"></script>');

  // 不加 CSP：file:// 下的 'self' 语义在各版本不一致，曾导致外部脚本被拦成白屏。
  // 安全边界靠 contextIsolation + 关闭 nodeIntegration + preload 白名单，不靠 meta 标签。

  fs.mkdirSync(decksDir, { recursive: true });
  let copied = 0;
  MAP.forEach(([src, dst]) => {
    const p = path.join(root, src);
    if (!fs.existsSync(p)) { console.warn('跳过（不存在）:', src); return; }
    const d = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (!d || !Array.isArray(d.cards)) { console.warn('跳过（格式不对）:', src); return; }
    fs.writeFileSync(path.join(decksDir, dst), JSON.stringify(d), 'utf8');
    copied++;
    console.log('  ' + d.name.padEnd(6, ' ') + d.cards.length + ' 张 -> decks/' + dst);
  });

  fs.writeFileSync(path.join(out, 'index.html'), html, 'utf8');
  console.log('renderer/index.html 已生成，' + copied + ' 个题库，' + Math.round(html.length / 1024) + ' KB');

  if (copied < MAP.length) {
    console.error('有题库缺失，先把 python build.py 跑一遍');
    process.exitCode = 1;
  }
}

main();
