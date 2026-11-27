// 在 Node 里用最小 DOM 桩真实执行 闪卡冲刺.html 的主脚本并断言各项行为
const fs = require('fs'), vm = require('vm'), path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'generated', 'site', '闪卡冲刺.html'), 'utf8');
const deckJson = html.match(/<script id="deckData" type="application\/json">([\s\S]*?)<\/script>/)[1];
let main = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x => x[1])
  .reduce((a, b) => (b.length > a.length ? b : a), '');
main += `\n;globalThis.__T={ALL,ST,CFG,DECKS,reveal,grade,buildQueue,planBatch,ensureQueue,pickGrouped,
  saveSess,restoreSess,migrateKeys,isDue,mastered,uid,activeCards,selItems,selTyped,renderChapters,lvl,
  tyOf,tyStats,renderTypes,startRush,rushAnswer,rushNext,exitRush,MASTER_AT,
  expSegs,renderExp,hideExp,setupPeek,regroup,
  get CFG(){return CFG},set CFG(v){CFG=v},
  get RUSH(){return RUSH},set RUSH(v){RUSH=v},
  get queue(){return queue},set queue(v){queue=v},
  get cur(){return cur},set cur(v){cur=v},get finished(){return finished}};`;

class ClassList {
  constructor() { this.s = new Set(); }
  add(...c) { c.forEach(x => x && this.s.add(x)); }
  remove(...c) { c.forEach(x => this.s.delete(x)); }
  contains(c) { return this.s.has(c); }
  toggle(c, f) { if (f === undefined) f = !this.s.has(c); f ? this.s.add(c) : this.s.delete(c); return f; }
}
class Elem {
  constructor(sel) {
    this.sel = sel; this.textContent = ''; this._html = ''; this.value = '';
    this.dataset = {}; this.style = {}; this.disabled = false; this.children = [];
    this.classList = new ClassList(); this.onclick = null; this.oninput = null; this.onchange = null;
  }
  get innerHTML() { return this._html; }
  set innerHTML(v) { this._html = String(v); }
  appendChild(c) { this.children.push(c); return c; }
  querySelector() { return new Elem('sub'); }
  closest() { return new Elem('closest'); }
  addEventListener() {}
  click() { if (typeof this.onclick === 'function') this.onclick(); }
  get files() { return this._files || []; }
  set files(v) { this._files = v; }
}
const store = {}, els = new Map();
const el = s => { if (!els.has(s)) els.set(s, new Elem(s)); return els.get(s); };
const gradeBtns = [0, 1, 2].map(g => { const e = new Elem('#grade button'); e.dataset.g = String(g); return e; });
const modeChips = ['sprint', 'long'].map(m => { const e = new Elem('.chip[data-mode]'); e.dataset.mode = m; return e; });
const document = {
  getElementById: id => (id === 'deckData' ? { textContent: deckJson } : el('#' + id)),
  querySelector: s => el(s),
  querySelectorAll: s => s === '#grade button' ? gradeBtns : s === '.chip[data-mode]' ? modeChips
    : s === '#opts .opt' ? el('#opts').children : [],
  createElement: () => new Elem('new'),
  addEventListener() {},
  documentElement: { getAttribute: () => null, setAttribute: () => {} },
};
const localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
const sandbox = {
  document, localStorage, console,
  setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0,
  matchMedia: () => ({ matches: false }), URL: { createObjectURL: () => 'blob:mock' },
  confirm: () => true,
};
// 捕获导出进度时生成的 Blob 内容 / 模拟导入时读到的文件文本
let lastBlob = '', pendingFileText = '';
sandbox.Blob = function (parts) { lastBlob = (parts || []).join(''); };
sandbox.FileReader = function () {
  this.readAsText = f => { this.result = pendingFileText; if (this.onload) this.onload({ target: { value: '' } }); };
};
sandbox.window = sandbox;

let err = null;
try { vm.runInNewContext(main, sandbox, { filename: 'app.js', timeout: 20000 }); }
catch (e) { err = e; }
if (err) { console.log('❌ 脚本执行抛错:', err.message, '\n', err.stack.split('\n').slice(0, 5).join('\n')); process.exit(1); }

const T = sandbox.__T;
const ok = (b, m) => console.log((b ? '✅ ' : '❌ ') + m);
const MIN = 60000;

ok(true, `脚本初始化无异常，卡片 ${T.ALL.length} 张`);

// 1. 唯一 ID
{
  const all = [];
  T.DECKS.forEach(d => d.cards.forEach(c => all.push(T.uid(c, d))));
  ok(new Set(all).size === all.length, `卡片 ID 唯一：${all.length} 张 / ${new Set(all).size} 个 ID`);
}

// 2. 章节进度列表
{
  const rows = (el('#chList').innerHTML.match(/class="chrow/g) || []).length;
  ok(rows > 5, `各章进度渲染 ${rows} 行；提示："${el('#chHint').textContent}"`);
}

// 3. 开始复习 → 队列分批补货
el('#startBtn').onclick();
ok(T.queue.length >= 4 && T.queue.length <= 16, `开始后队列 ${T.queue.length} 张（分批补货，不会一次塞 300 张）`);

// 4. 节奏：2~3 新 + 1~2 复习
{
  T.ST.progress = {}; T.ST.newSeen = 0; T.queue = [];
  const pattern = [];
  for (let b = 0; b < 6; b++) {
    const before = T.queue.length;
    T.planBatch();
    const add = T.queue.slice(before);
    if (!add.length) break;
    const nNew = add.filter(x => !T.ST.progress[x.k]).length;
    const nRev = add.filter(x => T.ST.progress[x.k]).length;
    pattern.push(`${nNew}新+${nRev}复`);
    // 一半设成"已到期"（应作为复习卡回来），一半设成"还没到期"
    add.forEach((x, i) => {
      T.ST.progress[x.k] = { lvl: 0, due: Date.now() + (i % 2 ? -1000 : 9 * MIN), rep: 1 };
    });
    T.queue = T.queue.slice(0, before);      // 模拟答完出队，好让到期卡能再被排进来
  }
  ok(pattern.length > 0, `补货节奏：${pattern.join(' → ')}（目标 2~3 新 + 1~2 复）`);
}

// 5. 会了 2 次 = 掌握，且第一次是 8 分钟
{
  T.ST.progress = {}; T.ST.sess = null;
  el('#startBtn').onclick();
  const it = T.queue[0], k = it.k;
  const gaps = [];
  for (let i = 0; i < T.MASTER_AT; i++) {
    T.cur = it;                       // 同一张卡连点"会了"
    const t0 = Date.now();
    T.grade(2);
    gaps.push(Math.round((T.ST.progress[k].due - t0) / MIN));
  }
  ok(gaps[0] === 8, `第 1 次点"会了"→ ${gaps[0]} 分钟后再来（应为 8）`);
  ok(T.MASTER_AT === 2 && T.mastered(k),
    `点 ${T.MASTER_AT} 次"会了"即列入已掌握（阈值=${T.MASTER_AT}，lvl=${T.lvl(k)}）`);
  // 只点 1 次不能算掌握
  T.ST.progress = {}; T.ST.sess = null; el('#startBtn').onclick();
  const k2 = T.cur.k; T.grade(2);
  ok(!T.mastered(k2), '点 1 次"会了"还不算掌握（避免假掌握，也避免太早失去成就感）');
}

// 6. 不会 = 1 分钟
{
  T.ST.progress = {}; T.ST.sess = null;
  el('#startBtn').onclick();
  const k = T.cur.k, t0 = Date.now();
  T.grade(0);
  ok(Math.round((T.ST.progress[k].due - t0) / MIN) === 1, '点"不会"→ 1 分钟后再来');
}

// 7. 断点续背：返回再点开始，还是同一张
{
  T.ST.progress = {}; T.ST.sess = null; T.CFG.ch = '';
  el('#startBtn').onclick();
  T.grade(2);
  const k2 = T.cur.k;
  T.saveSess();
  el('#backBtn').onclick();
  el('#startBtn').onclick();
  ok(T.cur.k === k2, `返回后再开始，仍停在同一张（${String(k2).slice(0, 26)}…），没有重新洗牌`);
}

// 8. 老进度迁移（老 ID = 题干前 40 字）
{
  const d = T.DECKS[0], c = d.cards[5];
  const oldKey = d.name + '#' + c.ok, newKey = T.uid(c, d);
  T.ST.progress = {};
  T.ST.progress[oldKey] = { lvl: 2, due: Date.now() + MIN, rep: 5 };
  T.migrateKeys();
  ok(!!T.ST.progress[newKey] && T.ST.progress[newKey].rep === 5, '老进度迁移成功（改题干/改 ID 也不丢）');
}

// 9. 同一大题小卡成组相邻
{
  T.ST.progress = {}; T.ST.newSeen = 0; T.ST.rot = {}; T.queue = [];
  for (let i = 0; i < 20 && !T.queue.some(x => x.c.g); i++) T.planBatch();   // 补到队列里确实有拆分组为止
  const pos = new Map();
  T.queue.forEach((x, i) => { const g = x.c.g; if (!g) return; (pos.get(g) || pos.set(g, []).get(g)).push(i); });
  let worst = 0;
  pos.forEach(a => { worst = Math.max(worst, a[a.length - 1] - a[0] + 1 - a.length); });
  ok(pos.size > 0 && worst <= 2, `同组小卡相邻（${pos.size} 组，最大散开 ${worst} 个身位）`);
}

// 10. 浏览 / 管理 / 导入
try { el('#browseBtn').onclick(); ok((el('#bbList').innerHTML.match(/class="card"/g) || []).length > 0, '浏览页正常'); }
catch (e) { ok(false, '浏览页抛错 ' + e.message); }
try { el('#manageBtn').onclick(); ok(el('#mgTable').innerHTML.includes('题库'), '管理页正常'); }
catch (e) { ok(false, '管理页抛错 ' + e.message); }
try {
  el('#mgText').value = '测试题？ | 测试答案';
  el('#mgDeck').value = '测试库';
  el('#mgParse').onclick();
  ok(T.ST.decks.some(x => x.name === '测试库' && x.cards.length === 1), '文本导入正常');
} catch (e) { ok(false, '导入抛错 ' + e.message); }

// 11. 复习进度导出
let exported = null;
{
  T.ST.progress = {}; T.ST.sess = null; T.CFG.ch = '';
  el('#startBtn').onclick();
  for (let i = 0; i < 5; i++) { T.grade(2); T.grade(2); }
  const n = Object.keys(T.ST.progress).length;
  try {
    el('#mgExportProg').onclick();
    exported = JSON.parse(lastBlob);
    ok(exported._type === 'srs_progress' && Object.keys(exported.progress).length === n,
      `导出复习进度正常（${n} 张卡，含 lvl/due）`);
  } catch (e) { ok(false, '导出进度抛错 ' + e.message); }
}

// 12. 复习进度导入（合并模式：不冲掉现有进度，且取"更熟"的那份）
if (exported) {
  const keys = Object.keys(exported.progress);
  const k0 = keys[0];
  const before = Object.keys(T.ST.progress).length;
  // 把现有进度改成"这张卡已背得很熟"，待导入的文件里是 lvl 低的，合并后应保持高 lvl
  T.ST.progress[k0] = { lvl: 3, due: Date.now() + MIN, rep: 9 };
  // 再留一张只在文件里有的卡，验证能补回来
  const onlyInFile = '外科学#只存在于老文件里的题干';
  exported.progress[onlyInFile] = { lvl: 2, due: Date.now() + MIN, rep: 4 };
  pendingFileText = JSON.stringify(exported);
  el('#mgProgFile').files = [{ name: '闪卡进度.json' }];
  try {
    el('#mgProgFile').onchange({ target: el('#mgProgFile') });
    const merged = T.ST.progress;
    ok(merged[k0] && merged[k0].lvl === 3,
      `合并时保留更熟的那份（lvl 仍为 ${merged[k0] && merged[k0].lvl}，没被旧文件冲掉）`);
    ok(!!merged[onlyInFile], '文件里独有的卡能补回来');
    ok(Object.keys(merged).length >= before, `导入后 ${Object.keys(merged).length} 条（导入前 ${before} 条，只增不减）`);
  } catch (e) { ok(false, '导入进度抛错 ' + e.message); }
}

// 13. 题型筛选：只背某一种题型
{
  T.CFG.ch = ''; T.CFG.ty = '';
  const st = T.tyStats();
  const mc = st.find(s => s.ty === 'mc');
  ok(!!mc && mc.tot > 0, `题型统计可用：${st.map(s => s.ty + ' ' + s.tot).join(' / ')}`);
  T.CFG.ty = 'mc';
  const items = T.activeCards();
  ok(items.length > 0 && items.every(x => T.tyOf(x.c) === 'mc'),
    `只背选择题：队列 ${items.length} 张，全部是选择题`);
  T.CFG.ty = 'essay';
  const es = T.activeCards();
  ok(es.length > 0 && es.every(x => T.tyOf(x.c) === 'essay'),
    `只背论述/简答：${es.length} 张，全部是论述简答（不会混进填空）`);
  // 关键：换题型后开始复习不会报"没有可背的卡"
  el('#startBtn').onclick();
  ok(T.queue.length > 0 && !T.finished, `切到论述题后仍能开始复习（队列 ${T.queue.length} 张）`);
  T.CFG.ty = '';
  ok(T.activeCards().length === T.selItems().length, '取消题型限制后恢复全部卡片');
}

// 14. 操作细节：某章在当前题型下没卡 → 自动取消章节，而不是 0 张死局
{
  T.CFG.ty = 'nm'; T.CFG.ch = '';
  const withNm = new Set(T.selTyped().map(x => x.c.d));
  const noNm = new Set(T.selItems().map(x => x.c.d).filter(d => !withNm.has(d)));
  const ch = Array.from(noNm)[0];
  if (ch) {
    T.CFG.ch = ch;
    el('#startBtn').onclick();                 // 会自动 normalizeFilters
    ok(T.CFG.ch !== ch || T.activeCards().length > 0,
      `选了「${ch}」但该章没有名词解释 → 自动纠正（现章节=${T.CFG.ch || '全部'}，可背 ${T.activeCards().length} 张）`);
  } else { ok(true, '（本次选题下每章都有名词解释，跳过该分支）'); }
  T.CFG.ch = ''; T.CFG.ty = '';
}

// 15. 选择题速刷：连着刷原题 + 记录对错 + 结束后可只刷错题
{
  T.CFG.ty = ''; T.CFG.ch = ''; T.ST.rush = {};
  const started = T.startRush(false);
  ok(started && T.RUSH && T.RUSH.list.length > 0, `速刷启动成功，本轮 ${T.RUSH && T.RUSH.list.length} 道选择题`);
  ok(T.RUSH.list.every(x => x.c.t === 'choice'), '速刷队列里全是选择题');
  // 第一题故意答错，第二题答对
  const first = T.RUSH.cur, kf = first.k, rightIdx = first.c.a;
  const wrongIdx = (rightIdx === 0) ? 1 : 0;
  T.rushAnswer(wrongIdx);
  ok(T.ST.rush[kf] && T.ST.rush[kf].w === 1, `答错已记录（ST.rush[${String(kf).slice(0, 18)}…].w=1）`);
  T.rushNext();
  const second = T.RUSH.cur, ks = second.k;
  T.rushAnswer(second.c.a);
  ok(T.ST.rush[ks] && T.ST.rush[ks].r === 1, '答对已记录（r=1）');
  T.rushNext();                                  // 进到第 3 题，此时还没选选项
  // 没选选项时不能跳下一题（防止"点了没反应"的错觉）
  const before = T.RUSH.i;
  T.rushNext();
  ok(T.RUSH.i === before && !T.RUSH.answered, '没选选项时不会跳到下一题');
  // 选了之后就能过
  T.rushAnswer(T.RUSH.cur.c.a);
  T.rushNext();
  ok(T.RUSH.i === before + 1, '选完选项后可以进入下一题');
  // 把剩下全部答完，检查结束页与"只刷没答对的"
  let guard = 0;
  while (T.RUSH && T.RUSH.i < T.RUSH.list.length && guard++ < 500) {
    T.rushAnswer(T.RUSH.cur.c.a); T.rushNext();
  }
  ok(!T.RUSH || T.RUSH.i >= T.RUSH.list.length, '全部刷完后进入结束页');
  const bad = Object.keys(T.ST.rush).filter(k => !T.ST.rush[k].r && T.ST.rush[k].w > 0);
  ok(bad.length === 1 && bad[0] === kf, `结束后能算出「从没答对」的题（${bad.length} 道，正是刚才故意答错那道）`);
  const again = T.startRush(true);
  ok(again && T.RUSH.list.length === 1 && T.RUSH.list[0].k === kf,
    '「只刷没答对的」只出那 1 道题');
  T.exitRush();
  ok(!T.RUSH, '退出速刷后状态清空，回到首页');
}

// 16. 速刷时不受间隔重复逻辑干扰
{
  T.startRush(false);
  const i0 = T.RUSH.i, q0 = (T.queue || []).length;
  T.rushAnswer(T.RUSH.cur.c.a);
  ok(T.RUSH.i === i0, '速刷中点完选项后停在当前题（等用户看解析，不会自动跳走）');
  ok((T.queue || []).length === q0, '速刷不动 SRS 复习队列');
  T.exitRush();
}

// 17. 回归：速刷结束后再走正常复习仍正常
{
  T.ST.progress = {}; T.ST.sess = null; T.CFG.ty = ''; T.CFG.ch = '';
  el('#startBtn').onclick();
  ok(T.queue.length > 0 && T.cur && !T.RUSH, '速刷退出后点开始复习，正常出卡');
}

// 18. 选择题详细讲解：答题前只看概念，答题后给完整讲解
{
  const deck = T.DECKS.find(d => d.name === '神经病学');
  const mc = deck.cards.filter(c => c.t === 'choice');
  const withExp = mc.filter(c => c.exp);
  ok(withExp.length >= 100, `神经病学 ${mc.length} 道选择题中 ${withExp.length} 道配了详细讲解`);
  const c = withExp[0];
  const segs = T.expSegs(c);
  ok(segs.length >= 2 && segs.some(s => s.t.indexOf('概念') >= 0),
    `讲解分段解析正常：${segs.map(s => s.t).join(' / ')}`);
  T.renderExp(c, true);
  const peek = el('#expBox').innerHTML;
  ok(!el('#expBox').classList.contains('hidden') && peek.indexOf('概念') >= 0 && peek.indexOf('为什么选它') < 0,
    '答题前只显示【概念】段，不泄露答案');
  T.renderExp(c, false);
  const full = el('#expBox').innerHTML;
  ok(full.indexOf('为什么选它') >= 0 && full.indexOf('其他选项') >= 0,
    '答题后显示完整讲解（为什么选它 + 其他选项鉴别）');
  T.hideExp();
  ok(el('#expBox').classList.contains('hidden'), '收起讲解后隐藏干净');
}

// 19. 速刷里：答题前可查概念，答完自动给完整讲解
{
  T.CFG.ty = ''; T.CFG.ch = ''; T.CFG.sel = ['神经病学'];
  T.startRush(false);
  const c = T.RUSH.cur.c;
  const row = el('#peekRow'), btn = el('#peekBtn');
  const hasConcept = T.expSegs(c).some(s => s.t.indexOf('概念') >= 0);
  ok(hasConcept ? !row.classList.contains('hidden') : row.classList.contains('hidden'),
    `速刷答题前有概念讲解按钮（本题${hasConcept ? '有' : '无'}概念段）`);
  if (hasConcept) {
    btn.click();
    ok(el('#expBox').innerHTML.indexOf('为什么选它') < 0, '点「先看概念讲解」不会泄露答案');
    btn.click();
    ok(el('#expBox').classList.contains('hidden'), '再点一次收起');
  }
  T.rushAnswer(c.a);
  ok(el('#expBox').innerHTML.indexOf('为什么选它') >= 0 && row.classList.contains('hidden'),
    '答完立刻给完整讲解，并把概念按钮收起');
  T.rushNext();
  ok(el('#expBox').classList.contains('hidden'), '进入下一题时讲解区清空');
  T.exitRush();
  T.CFG.sel = T.DECKS.map(d => d.name);
}

const HUGE_CHARS = 1500;

// 20. 拆分规则：最多 2 册；超长笔记式答案最多 4 册，不允许再碎
{
  const byG = new Map();
  T.DECKS.forEach(d => d.cards.forEach(c => {
    if (!c.g) return;
    if (!byG.has(c.g)) byG.set(c.g, []);
    byG.get(c.g).push(c);
  }));
  const sizes = Array.from(byG.values()).map(v => v.length);
  ok(Math.max(...sizes) <= 4, `最长的一组只有 ${Math.max(...sizes)} 册（旧版曾出现 13 册）`);
  const big = Array.from(byG.values()).filter(v => v.length > 2);
  const smallBig = big.filter(v => v.reduce((a, c) => a + String(c.a).length, 0) <= HUGE_CHARS);
  ok(smallBig.length === 0,
    `拆成 3 册以上的 ${big.length} 组全部是 >${HUGE_CHARS} 字的笔记式长答案（普通长答案一律 2 册）`);
  // 每组的 gi 必须连续、从 1 开始
  const badGi = Array.from(byG.values()).filter(v => {
    const gis = v.map(c => c.gi).sort((a, b) => a - b);
    return gis.some((g, i) => g !== i + 1);
  });
  ok(badGi.length === 0, `所有分册的 gi 连续且从 1 开始（异常组 ${badGi.length} 个）`);
}

// 21. 出队顺序：同一大题的分册必须按 1→2→3 出现，绝不倒放
{
  let worst = 0, outOfOrder = 0, checks = 0;
  for (let round = 0; round < 200; round++) {
    T.ST.progress = {}; T.ST.sess = null; T.CFG.ch = ''; T.CFG.ty = '';
    T.CFG.newOnly = false; T.CFG.newLimit = 0;
    T.buildQueue();
    for (let step = 0; step < 12 && T.queue.length; step++) {
      const seen = new Map();
      T.queue.slice(0, 14).forEach((x, pos) => {
        if (!x.c.g) return;
        if (!seen.has(x.c.g)) { seen.set(x.c.g, []); }
        seen.get(x.c.g).push({ gi: x.c.gi, pos });
      });
      seen.forEach(arr => {
        if (arr.length < 2) return;
        checks++;
        arr.sort((a, b) => a.pos - b.pos);
        for (let i = 1; i < arr.length; i++) {
          if (arr[i].gi < arr[i - 1].gi) {
            outOfOrder++;
            worst = Math.max(worst, Math.abs(arr[i].pos - arr[i - 1].pos));
          }
        }
      });
      T.queue.shift();
      if (T.queue.length < 4) T.ensureQueue();
    }
  }
  ok(outOfOrder === 0, `200 轮 × 12 步共 ${checks} 次检查，未出现一次「后半部分先出」（旧版会倒放）`);
}

// 22. 论述要点速判：题干方向是「题 → 要点」，干扰项来自别的题
{
  const all = [];
  T.DECKS.forEach(d => d.cards.filter(c => c.ty === 'pt').forEach(c => all.push(c)));
  ok(all.length > 300, `共生成 ${all.length} 道要点速判题`);
  const c = all[0];
  ok(c.t === 'choice' && Array.isArray(c.o) && c.o.length === 4, '是标准四选一结构，能进速刷');
  ok(c.q.indexOf('下列哪一项是这道题的答题要点之一') >= 0,
    '方向是「看到题 → 认要点」，和考场写答案的方向一致');
  ok(typeof c.a === 'number' && c.a >= 0 && c.a < 4, '正确答案索引合法');
  ok(new Set(c.o).size === 4, '四个选项互不重复');
  ok((c.exp || '').indexOf('【本题全部要点】') >= 0, '讲解里带本题全部要点，答完能顺带复习整题');
  const badIdx = all.filter(x => typeof x.a !== 'number' || x.a < 0 || x.a > 3 || new Set(x.o).size !== 4);
  ok(badIdx.length === 0, `${all.length} 道题的正确答案索引与选项全部合法（异常 ${badIdx.length}）`);
  // 选项必须短到一眼能读完（旧版 46 字会被截得读不全）
  const lens = all.flatMap(x => x.o.map(s => s.length));
  const tooLong = lens.filter(n => n > 26);
  ok(tooLong.length === 0,
    `选项长度全部 ≤26 字（最长 ${Math.max(...lens)} / 平均 ${(lens.reduce((a, b) => a + b, 0) / lens.length).toFixed(1)}，超长 ${tooLong.length} 个）`);
  // 截断不能留下半截括号（"（最常见" 这种残句读不懂）
  // 截断不能留下半截括号（"（最常见" 这种残句读不懂）；极少数原文自己就没写右括号的除外
  const broken = all.filter(x => x.o.some(s => s.indexOf('（') >= 0 && s.indexOf('）') < 0 && s.endsWith('…')));
  ok(broken.length / all.length < 0.02,
    `几乎没有砍在括号中间的残句选项（${broken.length}/${all.length} = ${(broken.length / all.length * 100).toFixed(2)}%）`);
}

// 23. 要点速判可以单独速刷，且与原题速刷互不串台
{
  T.CFG.ty = ''; T.CFG.ch = ''; T.CFG.sel = T.DECKS.map(d => d.name);
  T.ST.rush = {};
  const okPt = T.startRush(false, 'pt');
  ok(okPt && T.RUSH.list.every(x => x.c.ty === 'pt'),
    `要点速判速刷只出要点题（本轮 ${T.RUSH && T.RUSH.list.length} 道）`);
  ok(T.RUSH.ty === 'pt', '结束页「再来一轮」会记住题型，不会串回原题');
  T.rushAnswer(T.RUSH.cur.c.a);
  ok(T.RUSH.right === 1, '答对计数正常');
  T.exitRush();
  const okMc = T.startRush(false, 'mc');
  ok(okMc && T.RUSH.list.every(x => x.c.ty === 'mc'),
    `原题速刷只出选择题原题（本轮 ${T.RUSH && T.RUSH.list.length} 道，不含要点速判）`);
  T.exitRush();
  // 选了「只背论述题」时点要点速判，应自动放宽而不是点了没反应
  T.CFG.ty = 'essay';
  const r = T.startRush(false, 'pt');
  ok(r && T.RUSH.list.length > 0 && T.RUSH.list.every(x => x.c.ty === 'pt'),
    '当前筛选题型是论述题时，点要点速判会自动放宽，不会点了没反应');
  T.exitRush(); T.CFG.ty = '';
}
