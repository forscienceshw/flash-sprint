// 复现并验证：章节取消后仍被限制 / 不选章说"都复习完了" / 某章背完后卡死
const fs = require('fs'), vm = require('vm'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'generated', 'site', '闪卡冲刺.html'), 'utf8');
const deckJson = html.match(/<script id="deckData" type="application\/json">([\s\S]*?)<\/script>/)[1];
let main = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x => x[1])
  .reduce((a, b) => (b.length > a.length ? b : a), '');
main += `\n;globalThis.__T={ALL,ST,CFG,DECKS,reveal,grade,buildQueue,planBatch,ensureQueue,nextCard,finish,
  isDue,mastered,uid,activeCards,selItems,renderChapters,renderHome,renderFinish,lvl,minDueRemaining,fmtLeft,
  chapterStats,normalizeFilters,studyNow,goNextChapter,
  get queue(){return queue},set queue(v){queue=v},get cur(){return cur},set cur(v){cur=v},get finished(){return finished}};`;

class ClassList {
  constructor() { this.s = new Set(); }
  add(...c) { c.forEach(x => x && this.s.add(x)); }
  remove(...c) { c.forEach(x => x && this.s.delete(x)); }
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
}
const store = {}, els = new Map();
const el = s => { if (!els.has(s)) els.set(s, new Elem(s)); return els.get(s); };
const unesc = s => String(s).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
const _nodeCache = new Map();
function nodesFrom(sel, attr) {
  const h = el(sel).innerHTML;
  const c = _nodeCache.get(sel);
  if (c && c.h === h) return c.nodes;
  const out = [], re = new RegExp(attr + '="([^"]*)"', 'g');
  let m; while ((m = re.exec(h))) { const e = new Elem(sel + ' item'); e.dataset[attr.slice(5)] = unesc(m[1]); out.push(e); }
  _nodeCache.set(sel, { h, nodes: out });
  return out;
}
const gradeBtns = [0, 1, 2].map(g => { const e = new Elem('#grade button'); e.dataset.g = String(g); return e; });
const modeChips = ['sprint', 'long'].map(m => { const e = new Elem('.chip[data-mode]'); e.dataset.mode = m; return e; });
const newOnlyChips = [new Elem('.chip[data-newonly]')];
const document = {
  getElementById: id => (id === 'deckData' ? { textContent: deckJson } : el('#' + id)),
  querySelector: s => el(s),
  querySelectorAll: s => {
    if (s === '#grade button') return gradeBtns;
    if (s === '.chip[data-mode]') return modeChips;
    if (s === '.chip[data-newonly]') return newOnlyChips;
    if (s === '#chList .chrow') return nodesFrom('#chList', 'data-ch');
    if (s === '#deckChips .chip') return nodesFrom('#deckChips', 'data-deck');
    if (s === '#opts .opt') return el('#opts').children;
    return [];
  },
  createElement: () => new Elem('new'),
  addEventListener() {},
  documentElement: { getAttribute: () => null, setAttribute: () => {} },
};
const localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
const sandbox = {
  document, localStorage, console,
  setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0,
  matchMedia: () => ({ matches: false }), URL: { createObjectURL: () => '' },
  Blob: function () {}, FileReader: function () {}, confirm: () => true,
};
sandbox.window = sandbox;
vm.runInNewContext(main, sandbox, { filename: 'app.js', timeout: 20000 });
const T = sandbox.__T;
const MIN = 60000;
const ok = (b, m) => console.log((b ? '✅ ' : '❌ ') + m);
const chrows = () => document.querySelectorAll('#chList .chrow');
const chips = () => document.querySelectorAll('#deckChips .chip');
// 稳定地"只背第 N 章"：先点「全部章节」清空，再点目标章，避免 toggle 语义干扰
function pickChapter(i) {
  T.CFG.ch = ''; T.ST.cfg.ch = ''; T.renderHome();
  chrows()[i].onclick();
  return T.CFG.ch;
}

console.log('=== BUG1：点某章 → 背 → 取消该章 → 再开始，应恢复全部混着 ===');
{
  T.ST.progress = {}; T.ST.sess = null; T.CFG.ch = ''; T.CFG.newOnly = false;
  const ch = pickChapter(1);                              // 第 0 行是「全部章节」，第 1 行起才是真章节
  console.log('   选中章节:', ch, '| 首页提示:', el('#rangeHint').innerHTML.replace(/<[^>]+>/g, ''));
  el('#startBtn').onclick();
  const inCh = T.queue.every(x => (x.c.d || '未分类') === ch);
  ok(inCh, `只背该章时，队列里的卡全部属于【${ch}】（${T.queue.length} 张）`);
  el('#backBtn').onclick();
  chrows()[0].onclick();                                  // 点"全部章节"取消限制
  ok(T.CFG.ch === '', `点「全部章节」后 CFG.ch 已清空（现为 ${JSON.stringify(T.CFG.ch)}）`);
  el('#startBtn').onclick();
  const chs = new Set(T.queue.map(x => x.c.d || '未分类'));
  ok(chs.size > 1, `取消后队列跨 ${chs.size} 章 → ${[...chs].slice(0, 4).join('、')}`);
  // 再多刷几批，确认不会一直停在某一章
  for (let i = 0; i < 12; i++) T.planBatch();
  const chs2 = new Set(T.queue.map(x => x.c.d || '未分类'));
  ok(chs2.size >= 5, `连续补 12 批后共跨 ${chs2.size} 章（不再是单一章节）`);
}

console.log('\n=== BUG2：题库被全部取消勾选 / 章节残留时，不应显示"都复习完了" ===');
{
  T.ST.progress = {}; T.ST.sess = null; T.CFG.ch = '';
  const ch = pickChapter(1);
  chips().forEach(c => c.onclick());                       // 取消所有题库
  console.log('   取消所有题库后 CFG.sel =', JSON.stringify(T.CFG.sel), '| ch 残留 =', JSON.stringify(T.CFG.ch));
  el('#startBtn').onclick();
  ok(T.activeCards().length > 0 && !T.finished, `题库为空时自动恢复（现有 ${T.activeCards().length} 张可背，没进死页面）`);
  T.renderHome();
  ok(T.CFG.ch === '', `章节【${ch}】失效后自动取消（现为 ${JSON.stringify(T.CFG.ch)}）`);
}

console.log('\n=== BUG3：某章背完后不再卡死，且能立刻接着背 ===');
{
  T.ST.progress = {}; T.ST.sess = null; T.CFG.ch = ''; T.CFG.newOnly = true; T.CFG.newLimit = 0;
  const ch = pickChapter(1);
  const items = T.activeCards();
  items.forEach(x => { T.ST.progress[x.k] = { lvl: 3, due: Date.now() + 50 * MIN, rep: 3 }; });
  el('#startBtn').onclick();
  ok(T.finished, `背完【${ch}】后进入等待页（finished=${T.finished}）`);
  console.log('   等待页文案:', el('#finTip').innerHTML.replace(/<[^>]+>/g, ''));
  ok(!el('#finNow').classList.contains('hidden'), `「立刻复习」按钮可见（文字：${el('#finNow').textContent}）`);
  ok(!el('#finNext').classList.contains('hidden'), '「去背下一章」按钮可见');
  el('#finNow').onclick();
  ok(!T.finished && T.queue.length > 0, `点「立刻复习」后立刻有卡背：${T.queue.length} 张，急考模式=${T.CFG.newOnly}`);
  el('#backBtn').onclick();
  // 再测：等待页倒计时文案是否随秒刷新
  T.ST.progress = {}; T.ST.sess = null;
  const ch2 = pickChapter(1);
  T.activeCards().forEach(x => { T.ST.progress[x.k] = { lvl: 1, due: Date.now() + 20 * MIN, rep: 1 }; });
  el('#startBtn').onclick();
  T.renderFinish();
  const t1 = el('#finTip').innerHTML;
  console.log('   倒计时文案:', t1.replace(/<[^>]+>/g, ''));
  ok(/分|秒/.test(t1) && !/0 秒后马上/.test(t1), '倒计时显示具体时间，不会是"0 分钟"死文案');
  // 下一章
  el('#finNext').onclick();
  ok(T.CFG.ch !== '' && T.CFG.ch !== ch2 && T.queue.length > 0, `点「去背下一章」切到【${T.CFG.ch}】，队列 ${T.queue.length} 张`);
  T.CFG.ch = ''; T.ST.progress = {}; T.ST.sess = null; T.CFG.newOnly = false;
}

console.log('\n=== 附加：断点续背仍从上次那张继续 ===');
{
  T.ST.progress = {}; T.ST.sess = null; T.CFG.ch = '';
  el('#startBtn').onclick();
  const k1 = T.cur.k;
  T.grade(2);
  const k2 = T.cur.k;
  el('#backBtn').onclick();
  el('#startBtn').onclick();
  ok(T.cur.k === k2, `返回再开始仍停在同一张（${String(k2).slice(0, 30)}…）`);
  // 换了章节就不应续背
  el('#backBtn').onclick();
  chrows()[1].onclick();
  el('#startBtn').onclick();
  const allInCh = T.queue.every(x => (x.c.d || '未分类') === T.CFG.ch);
  ok(allInCh, '换章节后重新建队，不会混入上一章的卡');
  T.CFG.ch = ''; T.ST.sess = null;
}
