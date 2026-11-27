'use strict';
/* 资料 → 文本 → LLM 分块出题 → 校验合并
   解析全部在本地做，资料不会上传到任何服务器；只有「点生成」时才会把分块文本发给用户配置的模型。 */
const fs = require('fs');
const path = require('path');
const prompt = require('./prompt');
const llm = require('./llm');
const decks = require('./decks');

const MAX_FILE = 40 * 1024 * 1024;

function decodeText(buf) {
  // 先按 UTF-8 严格解，失败再退回 GBK（老师给的 txt 很多是 GBK）
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch (e) {
    try { return new TextDecoder('gbk').decode(buf); } catch (e2) { return buf.toString('latin1'); }
  }
}

async function parseDocx(file) {
  const mammoth = require('mammoth');
  const r = await mammoth.extractRawText({ path: file });
  return { text: r.value || '', warnings: (r.messages || []).slice(0, 3).map(m => m.message) };
}

/* 老 .doc 是二进制，正规解析需要 Word；这里按 UTF-16LE 扫中文段落，能救回大部分文字 */
function parseDoc(file) {
  const buf = fs.readFileSync(file);
  let best = '', bestCn = 0;
  for (const enc of ['utf16le', 'utf8']) {
    const s = buf.toString(enc);
    const cn = (s.match(/[\u4e00-\u9fa5]/g) || []).length;
    if (cn > bestCn) { bestCn = cn; best = s; }   // 比的是"中文个数"，不是字符串长度
    if (cn > 500) break;
  }
  if (bestCn < 50) best = '';
  const cleaned = best
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .split('\n').map(l => l.trim()).filter(l => l && (l.match(/[\u4e00-\u9fa5]/g) || []).length >= 2).join('\n');
  return { text: cleaned, warnings: cleaned ? ['旧版 .doc 只能粗略提取文字，建议另存为 .docx 效果更好'] : ['这个 .doc 里没提取到文字，请用 WPS 另存为 .docx'] };
}

async function parsePdf(file) {
  const pdf = require('pdf-parse/lib/pdf-parse.js');   // 直接引 lib，绕开它自带的调试样例
  const buf = fs.readFileSync(file);
  const r = await pdf(buf);
  const warnings = [];
  if (!r.text || r.text.replace(/\s/g, '').length < 50) warnings.push('这个 PDF 几乎没有文字层，可能是扫描件，需要先 OCR');
  return { text: r.text || '', warnings, pages: r.numpages };
}

async function parseFile(file) {
  const ext = path.extname(file).toLowerCase();
  const stat = fs.statSync(file);
  if (stat.size > MAX_FILE) throw new Error('文件太大（' + Math.round(stat.size / 1048576) + ' MB），请拆分后再传');
  let out;
  if (ext === '.docx') out = await parseDocx(file);
  else if (ext === '.doc') out = parseDoc(file);
  else if (ext === '.pdf') out = await parsePdf(file);
  else if (['.txt', '.md', '.csv', '.markdown'].includes(ext)) out = { text: decodeText(fs.readFileSync(file)), warnings: [] };
  else throw new Error('暂不支持 ' + (ext || '这种') + ' 格式，请用 .docx / .pdf / .txt / .md');
  out.text = String(out.text || '').replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').trim();
  out.chars = out.text.replace(/\s/g, '').length;
  out.file = path.basename(file);
  out.ext = ext;
  if (out.chars < 80) out.warnings = (out.warnings || []).concat(['只解析出 ' + out.chars + ' 个字，可能这份文件主要是图片']);
  return out;
}

async function parseFiles(files) {
  const out = [];
  for (const f of files) {
    try {
      out.push(Object.assign({ ok: true }, await parseFile(f)));
    } catch (e) {
      out.push({ ok: false, file: path.basename(f), error: e.message });
    }
  }
  return out;
}

/* 并发池：同时最多 n 个请求 */
async function pool(items, n, worker) {
  const ret = new Array(items.length);
  let i = 0;
  const run = async () => {
    while (i < items.length) {
      const idx = i++;
      ret[idx] = await worker(items[idx], idx);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(n, items.length)) }, run));
  return ret;
}

const TYPE_HINT = {
  essay: '以论述/简答/病例分析题为主',
  nm: '多出名词解释',
  fill: '多出填空题（题干用 ____ 表示空）',
  qa: '多出一句话能答完的小问答',
  mc: '多出单选题（每题 4 个选项）'
};

function userPrompt(chunk, opt, idx, total) {
  const hint = (opt.types || []).map(t => TYPE_HINT[t]).filter(Boolean).join('；');
  return `这是《${opt.subject || '复习资料'}》的第 ${idx + 1}/${total} 块。${chunk.heading ? '所在章节：' + chunk.heading + '。' : ''}
${hint ? '题型侧重：' + hint + '。' : ''}
从这一块里出题，8~20 道，不要重复本块里已经出过的考点。

【资料开始】
${chunk.text}
【资料结束】`;
}

function normalizeCard(c) {
  if (!c || typeof c !== 'object') return null;
  const q = String(c.q || '').trim();
  if (!q) return null;
  let ty = String(c.ty || c.type || '').trim();
  if (!decks.TYPES.includes(ty)) ty = c.o ? 'mc' : 'qa';
  const card = { d: String(c.d || c.chapter || '综合').slice(0, 20), ty, q };
  if (ty === 'mc') {
    const o = Array.isArray(c.o) ? c.o.map(x => String(x).trim()).filter(Boolean) : [];
    if (o.length !== 4) return null;
    let a = c.a;
    if (typeof a === 'string') a = 'ABCD'.indexOf(a.trim().toUpperCase());
    if (typeof a !== 'number' || a < 0 || a > 3) return null;
    card.o = o; card.a = a;
  } else {
    const a = String(c.a || '').trim();
    if (!a) return null;
    card.a = a;
  }
  if (c.tip) card.tip = String(c.tip).slice(0, 200);
  return card;
}

/* 生成：返回 {ok, deck, stats, failures, log} */
async function generate(opt, onProgress) {
  const text = String(opt.text || '').trim();
  if (!text) throw new Error('没有可用的资料文本');
  const chunks = prompt.splitChunks(text, opt.chunkChars || 4000, opt.overlap);
  if (!chunks.length) throw new Error('资料太短或没有可读文字，至少需要 80 个字');

  const total = chunks.length;
  const prog = (p) => { try { onProgress && onProgress(Object.assign({ total }, p)); } catch (e) {} };
  prog({ done: 0, cards: 0, message: '开始生成，共 ' + total + ' 块' });

  let done = 0, cards = 0;
  const failures = [];
  const collected = [];

  const cancelled = () => !!(opt.shouldStop && opt.shouldStop());
  const results = await pool(chunks, Math.max(1, Math.min(4, opt.concurrency || 2)), async (chunk, idx) => {
    if (cancelled()) { done++; return []; }
    let lastErr = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      if (cancelled()) break;
      try {
        const r = await llm.chatJSON([
          { role: 'system', content: prompt.chunkSystemPrompt() },
          { role: 'user', content: userPrompt(chunk, opt, idx, total) }
        ], { maxTokens: opt.maxTokens || 4000 });
        const arr = Array.isArray(r.data) ? r.data : (r.data.cards || []);
        const norm = arr.map(normalizeCard).filter(Boolean);
        done++;
        cards += norm.length;
        prog({ done, cards, message: '第 ' + (idx + 1) + '/' + total + ' 块：+' + norm.length + ' 题' });
        return norm;
      } catch (e) {
        lastErr = e;
        if (attempt < 2) await new Promise(r => setTimeout(r, 1200));
      }
    }
    done++;
    if (cancelled()) return [];
    failures.push({ chunk: idx + 1, error: lastErr ? lastErr.message : '未知错误' });
    prog({ done, cards, message: '第 ' + (idx + 1) + '/' + total + ' 块失败：' + (lastErr ? lastErr.message : '') });
    return [];
  });

  results.forEach(r => collected.push.apply(collected, r));

  // 合并去重（同一题干只留信息量更大的那条）
  const seen = new Map();
  collected.forEach(c => {
    const key = c.q.replace(/\s+/g, '').slice(0, 40);
    const prev = seen.get(key);
    if (!prev) seen.set(key, c);
    else if (String(prev.a || '').length < String(c.a || '').length) seen.set(key, c);
  });
  const finalCards = Array.from(seen.values());
  const deck = { name: String(opt.subject || '导入题库').trim() || '导入题库', cards: finalCards };
  const v = decks.validateDeck(deck);
  prog({ done: total, cards: finalCards.length, message: (cancelled() ? '已取消，已生成 ' : '完成：') + finalCards.length + ' 题' });
  return {
    ok: v.ok && finalCards.length > 0,
    cancelled: cancelled(),
    deck,
    stats: v.stats,
    errors: v.errors.slice(0, 10),
    warnings: v.warnings.slice(0, 10),
    failures,
    chunks: total
  };
}

module.exports = { parseFile, parseFiles, generate, normalizeCard, pool };
