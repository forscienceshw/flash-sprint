#!/usr/bin/env node
/* 把 app.template.html 变成桌面版页面：题库外置成文件、注入桌面外壳资源。
   网页版仍由 build.py 生成，两边共用同一个模板。 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..', '..');
const tplPath = path.join(root, 'src', 'app.template.html');
const out = path.resolve(__dirname, '..', 'renderer');
const decksDir = path.join(out, 'decks');

const MAP = [
  ['data/decks/题库-外科学.json', 'surgery.json'],
  ['data/decks/题库-妇产科学.json', 'obgyn.json'],
  ['data/decks/题库-内科学.json', 'internal.json'],
  ['data/decks/题库-儿科学.json', 'pediatric.json'],
  ['data/decks/题库-神经病学.json', 'neuro.json']
];

function main() {
  let html = fs.readFileSync(tplPath, 'utf8');

  html = html.replace('__DECKS__', '{"decks":[]}');
  html = html.replace('<!--DESKTOP_ASSETS-->', '<link rel="stylesheet" href="desktop-ui.css">');
  html = html.replace('<!--DESKTOP_SCRIPT-->', '<script src="desktop-ui.js"></script>');

  // 不加 CSP：file:// 下的 'self' 语义在各版本不一致，曾导致外部脚本被拦成白屏。
  // 安全边界靠 contextIsolation + 关闭 nodeIntegration + preload 白名单，不靠 meta 标签。

  /* 语法门禁：页面里一个括号写错，Electron 只会在渲染进程抛 SyntaxError，
     表现为「窗口打开但一片空白」，构建日志却是绿的。这里先解析一遍，
     有问题直接让构建失败 —— 修 bug 时吃过这个亏。 */
  let bad = 0;
  const check = (code, label) => {
    try { new vm.Script(code, { filename: label }); }
    catch (e) { console.error('✗ 语法错误 ' + label + '：' + e.message); bad++; }
  };
  const uiJs = path.join(out, 'desktop-ui.js');
  if (fs.existsSync(uiJs)) check(fs.readFileSync(uiJs, 'utf8'), 'desktop-ui.js');
  else { console.error('✗ 缺少 renderer/desktop-ui.js'); bad++; }
  // 模板里的内联脚本也过一遍（src= 的外链脚本由上面单独检；application/json 数据块不是 JS，跳过）
  const inline = /<script([^>]*)>([\s\S]*?)<\/script>/gi;
  let m, n = 0;
  while ((m = inline.exec(html)) !== null) {
    const attrs = m[1] || '';
    if (/\bsrc=/.test(attrs)) continue;
    const t = (attrs.match(/\btype\s*=\s*["']([^"']+)["']/i) || [])[1];
    if (t && !/^(text\/javascript|application\/javascript|module)$/i.test(t)) continue;
    n++;
    check(m[2], 'app.template.html 内联脚本#' + n);
  }
  if (/__DECKS__/.test(html)) { console.error('✗ 模板占位符 __DECKS__ 没被替换，题库会注入失败'); bad++; }
  if (bad) { console.error('构建中止：先修好上面 ' + bad + ' 处再打包'); process.exit(1); }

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
