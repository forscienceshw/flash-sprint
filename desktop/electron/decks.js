'use strict';
/* 题库文件管理
   内置题库：<app>/renderer/decks/*.json（随安装包走，只读）
   用户题库：userData/decks/*.json（可增删改） */
const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const store = require('./store');

const TYPES = ['mc', 'nm', 'fill', 'essay', 'qa', 'pt'];
const LIMIT = { cards: 20000, q: 3000, a: 20000, o: 400, name: 60 };

function builtinDir() {
  return path.join(__dirname, '..', 'renderer', 'decks');
}

function userDir() {
  const cfg = store.load();
  const d = (cfg.data && cfg.data.decksDir) || path.join(app.getPath('userData'), 'decks');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function readJson(p) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    return null;
  }
}

function safeName(name) {
  return String(name || '').replace(/[\\/:*?"<>|]/g, '_').replace(/\.+$/, '').slice(0, LIMIT.name) || '未命名题库';
}

function listFiles(dir) {
  try {
    return fs.readdirSync(dir).filter(f => f.toLowerCase().endsWith('.json'));
  } catch (e) { return []; }
}

function normalizeDeck(raw, fallbackName) {
  if (!raw) return null;
  if (Array.isArray(raw)) raw = { name: fallbackName || '导入题库', cards: raw };
  const cards = Array.isArray(raw.cards) ? raw.cards : (Array.isArray(raw.data) ? raw.data : null);
  if (!cards) return null;
  return { name: String(raw.name || fallbackName || '导入题库').trim(), cards };
}

/* 校验：既给导入用，也给 LLM 生成结果用 */
function validateDeck(deck) {
  const errors = [], warnings = [];
  if (!deck || typeof deck !== 'object') return { ok: false, errors: ['不是有效的题库对象'], warnings, stats: {} };
  const name = String(deck.name || '').trim();
  if (!name) errors.push('题库名为空');
  if (name.length > LIMIT.name) errors.push('题库名超过 ' + LIMIT.name + ' 字');
  const cards = deck.cards;
  if (!Array.isArray(cards) || !cards.length) return { ok: false, errors: errors.concat(['没有题目（cards 为空）']), warnings, stats: {} };
  if (cards.length > LIMIT.cards) errors.push('题目数量超过上限 ' + LIMIT.cards);

  const seen = new Set();
  let dup = 0, fixed = 0;
  const byTy = {};
  cards.forEach((c, i) => {
    const tag = '第 ' + (i + 1) + ' 题';
    if (!c || typeof c !== 'object') { errors.push(tag + '不是对象'); return; }
    const q = String(c.q || '').trim();
    if (!q) { errors.push(tag + '缺少题干 q'); return; }
    if (q.length > LIMIT.q) errors.push(tag + '题干超过 ' + LIMIT.q + ' 字');
    let ty = String(c.ty || (c.t === 'choice' ? 'mc' : 'qa')).trim();
    if (!TYPES.includes(ty)) { warnings.push(tag + '题型 ' + ty + ' 不认识，按 qa 处理'); ty = 'qa'; }
    if (ty === 'mc') {
      if (!Array.isArray(c.o) || c.o.length !== 4) {
        errors.push(tag + '是选择题，但选项不是 4 个');
      } else {
        c.o.forEach((o, j) => { if (String(o || '').trim().length > LIMIT.o) warnings.push(tag + ' 选项 ' + 'ABCD'[j] + ' 过长'); });
        const ai = c.a;
        if (typeof ai !== 'number' || ai < 0 || ai > 3) {
          const idx = typeof ai === 'string' ? 'ABCD'.indexOf(ai.toUpperCase()) : -1;
          if (idx >= 0) { c.a = idx; fixed++; } else errors.push(tag + '正确答案不是 0~3 的索引');
        }
      }
    } else {
      const a = String(c.a || '').trim();
      if (!a) { errors.push(tag + '缺少答案 a'); return; }
      if (a.length > LIMIT.a) warnings.push(tag + '答案超过 ' + LIMIT.a + ' 字，建议拆分');
    }
    if (c.d != null && String(c.d).length > 20) warnings.push(tag + '章节名过长');
    const key = q.replace(/\s+/g, '').slice(0, 40);
    if (seen.has(key)) { dup++; errors.push(tag + '与前面的题重复：' + q.slice(0, 24)); return; }
    seen.add(key);
    byTy[ty] = (byTy[ty] || 0) + 1;
  });

  const stats = { cards: cards.length, dup, fixed, byTy };
  return { ok: errors.length === 0, errors, warnings, stats };
}

function deckSummary(d) {
  const byTy = {};
  d.cards.forEach(c => {
    const t = c.ty || (c.t === 'choice' ? 'mc' : 'qa');
    byTy[t] = (byTy[t] || 0) + 1;
  });
  return { name: d.name, cards: d.cards.length, byTy };
}

function listDecks() {
  const out = [];
  listFiles(builtinDir()).forEach(f => {
    const d = normalizeDeck(readJson(path.join(builtinDir(), f)), path.basename(f, '.json'));
    if (d && Array.isArray(d.cards) && d.cards.length) out.push(Object.assign(deckSummary(d), { source: 'builtin', file: f }));
  });
  listFiles(userDir()).forEach(f => {
    const d = normalizeDeck(readJson(path.join(userDir(), f)), path.basename(f, '.json'));
    if (d && Array.isArray(d.cards) && d.cards.length) out.push(Object.assign(deckSummary(d), { source: 'user', file: f }));
  });
  return out;
}

function loadAll() {
  const out = [];
  listFiles(builtinDir()).forEach(f => {
    const d = normalizeDeck(readJson(path.join(builtinDir(), f)), path.basename(f, '.json'));
    if (d && d.cards.length) { d.source = 'builtin'; out.push(d); }
  });
  listFiles(userDir()).forEach(f => {
    const d = normalizeDeck(readJson(path.join(userDir(), f)), path.basename(f, '.json'));
    if (!d || !d.cards.length) return;
    d.source = 'user';
    // 导入的题库和内置同名 → 以导入的为准，避免首页出现两个「内科学」
    const i = out.findIndex(x => x.name === d.name);
    if (i >= 0) out[i] = d; else out.push(d);
  });
  return out;
}

function saveDeck(deck, opts) {
  const v = validateDeck(deck);
  if (!v.ok) return { ok: false, error: v.errors.slice(0, 8).join('；'), detail: v };
  const dir = userDir();
  const name = safeName(deck.name);
  let file = path.join(dir, name + '.json');
  const old = listFiles(dir).find(f => f === name + '.json');
  if (old && !(opts && opts.replace)) {
    // 同名不覆盖：自动加序号，避免用户以为数据被吞
    let i = 2;
    while (fs.existsSync(path.join(dir, name + '-' + i + '.json'))) i++;
    file = path.join(dir, name + '-' + i + '.json');
  }
  const payload = { name: deck.name, cards: deck.cards, savedAt: new Date().toISOString() };
  fs.writeFileSync(file, JSON.stringify(payload), 'utf8');
  return { ok: true, file: path.basename(file), deck: deckSummary(payload) };
}

function deleteDeck(name) {
  const dir = userDir();
  let hit = false;
  listFiles(dir).forEach(f => {
    const d = normalizeDeck(readJson(path.join(dir, f)), '');
    if (d && d.name === name) { fs.unlinkSync(path.join(dir, f)); hit = true; }
  });
  return { ok: hit };
}

module.exports = { TYPES, userDir, builtinDir, listDecks, loadAll, saveDeck, deleteDeck, validateDeck, normalizeDeck, deckSummary, safeName };
