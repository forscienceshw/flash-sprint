#!/usr/bin/env node
/* 主进程纯逻辑测试：不需要真的开窗口。
   用 Module._load 拦掉 electron，换成临时目录 + 假 safeStorage。 */
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'flashsprint-test-'));
const fakeElectron = {
  app: {
    getPath: () => TMP,
    getVersion: () => '1.0.0',
    isPackaged: false
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: s => Buffer.from('enc:' + s, 'utf8'),
    decryptString: b => b.toString('utf8').replace(/^enc:/, '')
  }
};

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return fakeElectron;
  return origLoad.apply(this, arguments);
};

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('✅ ' + name); }
  else { fail++; console.log('❌ ' + name + (extra ? '  → ' + extra : '')); }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const prompt = require('../electron/prompt');
const decksLib = require('../electron/decks');
const importer = require('../electron/importer');
const llm = require('../electron/llm');
const store = require('../electron/store');
const updater = require('../electron/updater');

/* 1. 分块 */
{
  const mk = (n) => Array.from({ length: n }, (_, i) => '第' + i + '段：' + '慢性阻塞性肺疾病'.repeat(20)).join('\n');
  const text = mk(80);
  const cs = prompt.splitChunks(text, 2000, 200);
  ok(cs.length > 1, `长文本被切成多块（${cs.length} 块）`);
  ok(cs.every(c => c.text.length < 3200), '每块都在上限附近，不会无限膨胀', '最大 ' + Math.max(...cs.map(c => c.text.length)));
  ok(cs.map(c => c.text).join('').includes('第79段'), '切块没有丢内容');
  const short = prompt.splitChunks('太短了', 4000);
  ok(short.length === 0, '过短的资料不生成块（避免拿 20 字去问模型）');
}

/* 2. 题库校验 */
{
  const good = {
    name: '测试库',
    cards: [
      { d: '呼吸', ty: 'essay', q: 'COPD 的诊断标准？', a: '①FEV1/FVC<0.70\n②有症状' },
      { d: '呼吸', ty: 'mc', q: '首选药物是？', o: ['SABA', 'LAMA', 'ICS', '茶碱'], a: 0 }
    ]
  };
  const v = decksLib.validateDeck(good);
  ok(v.ok, '合法题库通过校验', v.errors.join('；'));
  ok(v.stats.cards === 2 && v.stats.byTy.essay === 1 && v.stats.byTy.mc === 1, '统计按题型分组正确');

  const dup = JSON.parse(JSON.stringify(good));
  dup.cards.push({ d: '呼吸', ty: 'qa', q: 'COPD 的诊断标准？', a: '重复' });
  const v2 = decksLib.validateDeck(dup);
  ok(!v2.ok && v2.errors.some(e => e.includes('重复')), '重复题干被拦下');

  const badMc = JSON.parse(JSON.stringify(good));
  badMc.cards[1].o = ['A', 'B'];
  ok(!decksLib.validateDeck(badMc).ok, '选择题选项不是 4 个时报错');

  const strAns = JSON.parse(JSON.stringify(good));
  strAns.cards[1].a = 'B';
  const v3 = decksLib.validateDeck(strAns);
  ok(v3.ok && v3.stats.fixed === 1, '答案写成字母时自动转成索引');
  ok(strAns.cards[1].a === 1, '字母 B 转成索引 1');

  const noA = { name: 'x', cards: [{ q: '没有答案', ty: 'qa' }] };
  ok(!decksLib.validateDeck(noA).ok, '缺答案被拦下');
  ok(!decksLib.validateDeck({ name: '', cards: [] }).ok, '空题库被拦下');
}

/* 3. 题库落盘 / 列表 / 删除 / 同名不覆盖 */
{
  const d1 = { name: '测试库', cards: [{ d: 'x', ty: 'qa', q: '问题一', a: '答案一' }] };
  const r1 = decksLib.saveDeck(d1, {});
  ok(r1.ok && r1.file === '测试库.json', '题库写入 userData/decks', JSON.stringify(r1));
  const r2 = decksLib.saveDeck(d1, {});
  ok(r2.ok && r2.file === '测试库-2.json', '同名不覆盖，自动加序号', r2.file);
  const list = decksLib.listDecks().filter(x => x.source === 'user');
  ok(list.length === 2, '列表能列出两个用户题库', list.map(x => x.name).join(','));
  decksLib.deleteDeck('测试库');
  const after = decksLib.listDecks().filter(x => x.source === 'user');
  ok(after.length === 0, '删除题库生效（同名的两个文件都删）');
}

/* 4. 版本比较 */
{
  ok(updater.cmp('1.2.10', '1.2.9') === 1, '1.2.10 比 1.2.9 新（不是字符串比较）');
  ok(updater.cmp('v1.3.0', '1.3.0') === 0, 'v 前缀不影响比较');
  ok(updater.cmp('1.0.0-beta.1', '1.0.0') === 0, 'beta 后缀按主版本比较');
  ok(updater.cmp('0.9.9', '1.0.0') === -1, '小版本比大版本旧');
}

/* 5. 模型输出归一化 */
{
  const c1 = importer.normalizeCard({ d: '呼吸', ty: 'mc', q: '题干', o: ['A', 'B', 'C', 'D'], a: 'C' });
  ok(c1 && c1.a === 2 && c1.o.length === 4, '选择题字母答案归一化成索引');
  ok(importer.normalizeCard({ q: '题干', ty: 'qa', a: '' }) === null, '空答案的卡被丢弃');
  ok(importer.normalizeCard({ q: '', a: 'x' }) === null, '空题干被丢弃');
  const c2 = importer.normalizeCard({ q: '题干', a: '答案', ty: '不认识' });
  ok(c2 && c2.ty === 'qa', '未知题型退化成 qa');
  const c3 = importer.normalizeCard({ q: '题干', o: ['A', 'B', 'C', 'D'], a: 1 });
  ok(c3 && c3.ty === 'mc', '有选项但没写题型时识别成选择题');
}

/* 6. 模型返回的 JSON 解析 */
{
  ok(!!llm.parseLooseJSON('{"cards":[]}'), '纯 JSON 能解析');
  ok(!!llm.parseLooseJSON('```json\n{"cards":[]}\n```'), '代码块包裹能解析');
  ok(!!llm.parseLooseJSON('好的，结果如下：\n{"cards":[{"q":"x"}]}\n希望有用'), '前后有废话也能抠出 JSON');
  ok(llm.parseLooseJSON('完全不是 JSON') === null, '真的不是 JSON 时返回 null');
}

/* 7. 设置：默认值 / 深度合并 / Key 掩码 */
{
  fs.rmSync(path.join(TMP, 'settings.json'), { force: true });
  const d = store.load();
  ok(d.study.masterAt === 2 && d.llm.provider === 'deepseek', '默认设置齐全');
  const saved = store.save({ study: { masterAt: 3 } });
  ok(saved.settings.study.masterAt === 3 && saved.settings.study.mode === 'sprint', '局部修改不会把其它字段清空');
  ok(saved.settings.study.badSprint.length === 2, '数组字段保留');
  store.save({ llm: { apiKey: 'sk-1234567890abcdef' } });
  const v = store.publicView();
  ok(v.settings.llm.hasKey === true && v.settings.llm.apiKey !== 'sk-1234567890abcdef', 'API Key 不回传明文', v.settings.llm.apiKey);
  ok(store.load().llm.apiKey === 'sk-1234567890abcdef', '主进程内部仍能拿到明文用于请求');
  const disk = fs.readFileSync(path.join(TMP, 'settings.json'), 'utf8');
  ok(!disk.includes('sk-1234567890abcdef'), '落盘文件里没有明文 Key');
  const r = store.reset('study');
  ok(r.settings.study.masterAt === 2, '恢复默认只影响指定分区');
}

/* 8. 提示词 */
{
  const p = prompt.recommendPrompt({ subject: '内科学', types: ['essay', 'nm'] });
  ok(p.includes('内科学') && p.includes('cards') && p.includes('JSON'), '推荐提示词带题库名与 JSON 结构');
  ok(p.includes('【资料原文】'), '提示词留了粘资料的位置');
  ok(prompt.systemPrompt().includes('不许编造'), '系统提示词包含防编造约束');
}

/* 9. 数据目录解析（决定会不会偷偷写 C 盘） */
{
  const datadir = require('../electron/datadir');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flashsprint-dd-'));
  const exeDir = path.join(root, 'app');
  fs.mkdirSync(exeDir, { recursive: true });

  const fakeApp = {
    getPath: (k) => {
      if (k === 'exe') return path.join(exeDir, '闪卡冲刺.exe');
      if (k === 'documents') return path.join(root, 'docs');
      if (k === 'appData') return path.join(root, 'appdata');
      return root;
    },
    getName: () => '闪卡冲刺'
  };

  // 指针文件优先
  fs.writeFileSync(path.join(exeDir, 'data-dir.txt'), path.join(root, 'mydata'), 'utf8');
  ok(datadir.resolve(fakeApp).source === 'pointer', '优先读 exe 旁的 data-dir.txt');
  ok(datadir.resolve(fakeApp).dir === path.join(root, 'mydata'), '指针文件里的路径被采用');

  // NSIS 写的是 GBK，得能认出来
  const gbk = Buffer.from([0x45, 0x3a, 0x5c, 0xc9, 0xc1, 0xbf, 0xa8, 0xca, 0xfd, 0xbe, 0xdd]); // E:\闪卡数据
  ok(datadir.decodeText(gbk) === 'E:\\闪卡数据', 'GBK 编码的路径能正确解码', datadir.decodeText(gbk));
  ok(datadir.decodeText(Buffer.from('\uFEFFE:\\a', 'utf8')) === 'E:\\a', '带 BOM 的 UTF-8 能去掉 BOM');

  // 命令行参数最高优先级
  ok(datadir.resolve(fakeApp, ['x.exe', '--data-dir=' + path.join(root, 'cli')]).dir === path.join(root, 'cli'), '命令行的 --data-dir 覆盖指针文件');

  // 绿色版标记：数据跟着 exe 走
  fs.unlinkSync(path.join(exeDir, 'data-dir.txt'));
  fs.writeFileSync(path.join(exeDir, 'portable.txt'), '1');
  ok(datadir.resolve(fakeApp).source === 'portable', '有 portable.txt 时按绿色版处理');
  ok(datadir.resolve(fakeApp).dir === path.join(exeDir, 'data'), '绿色版数据放在 exe 同级 data 目录');

  // 复制时跳过缓存与旧安装包，且不覆盖目标已有文件
  fs.mkdirSync(path.join(root, 'src', 'Cache'), { recursive: true });
  fs.mkdirSync(path.join(root, 'src', 'decks'), { recursive: true });
  fs.mkdirSync(path.join(root, 'src', 'updates'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'settings.json'), '{"a":1}');
  fs.writeFileSync(path.join(root, 'src', 'decks', 'd.json'), '{"name":"a"}');
  fs.writeFileSync(path.join(root, 'src', 'Cache', 'big.bin'), 'x');
  fs.writeFileSync(path.join(root, 'src', 'updates', 'Setup-1.0.1.exe'), 'x');
  const n = datadir.copyTree(path.join(root, 'src'), path.join(root, 'dst'));
  ok(n === 2, '复制数据目录时跳过 Cache 与 updates', '复制了 ' + n + ' 个');
  ok(fs.existsSync(path.join(root, 'dst', 'settings.json')) && fs.existsSync(path.join(root, 'dst', 'decks', 'd.json')), '设置与题库被复制过去');
  ok(!fs.existsSync(path.join(root, 'dst', 'Cache')), '缓存目录没有被复制');
  ok(!fs.existsSync(path.join(root, 'dst', 'updates')), '历次下载的安装包没有跟着搬（84 MB 很占地方）');

  // 旧目录迁移
  fs.mkdirSync(path.join(root, 'appdata', '闪卡冲刺'), { recursive: true });
  fs.writeFileSync(path.join(root, 'appdata', '闪卡冲刺', 'settings.json'), '{"b":2}');
  const target = path.join(root, 'fresh');
  const mv = datadir.adoptLegacy(fakeApp, target);
  ok(mv.adopted === true && fs.existsSync(path.join(target, 'settings.json')), '首次启动会把 C 盘旧数据接过来');

  // 默认目录名必须是英文：NSIS 写指针走系统代码页，中文目录名在非中文系统上会乱码
  ok(datadir.DATA_DIR_NAME === 'FlashSprintData', '默认数据目录名是 FlashSprintData 而不是中文');
  const exeOnE = {
    getPath: k => (k === 'exe' ? 'E:\\apps\\flash-sprint\\闪卡冲刺.exe' : root),
    getName: () => '闪卡冲刺'
  };
  const defE = datadir.defaultDir(exeOnE);
  ok(defE === path.join('E:\\', 'FlashSprintData'), '装在 E 盘时默认目录是 E:\\FlashSprintData', defE);
  const exeOnC = {
    getPath: k => (k === 'exe' ? 'C:\\Users\\x\\AppData\\Local\\Programs\\flash-sprint\\闪卡冲刺.exe' : root),
    getName: () => '闪卡冲刺'
  };
  const defC = datadir.defaultDir(exeOnC);
  ok(!/^C:/i.test(defC) && /FlashSprintData$/.test(defC), '装在 C 盘时默认目录换到别的盘，且仍是英文名', defC);

  // 1.0.1 装过的用户指针里是 E:\闪卡数据，升级后必须原样沿用，不能被改成新名字
  fs.writeFileSync(path.join(exeDir, 'data-dir.txt'), 'E:\\闪卡数据', 'utf8');
  ok(datadir.resolve(fakeApp).dir === 'E:\\闪卡数据', '老用户的旧目录指针升级后仍然生效');

  fs.rmSync(root, { recursive: true, force: true });
}

/* 10. 安装器启动方式的回归防线（1.0.1 踩过：安装向导被藏起来） */
{
  const src = fs.readFileSync(path.join(__dirname, '..', 'electron', 'updater.js'), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');  // 注释里提旧写法不算
  ok(!/windowsHide/.test(code), '启动安装程序不传 windowsHide（它会连带把 NSIS 向导隐藏）');
  ok(/shell\.openPath\(file\)/.test(code), '安装程序用系统 shell 打开（等价于双击，UAC 也走系统）');
  ok(/child\.on\('error'/.test(code), 'spawn 退路挂了 error 监听，失败能回报到界面');
  ok(/'--updated'/.test(code), '启动安装器带 --updated，升级时不再弹「程序正在运行」');
}

console.log('\n' + pass + ' 通过 / ' + fail + ' 失败');
try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) {}
process.exit(fail ? 1 : 0);
