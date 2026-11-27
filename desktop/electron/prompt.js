'use strict';
/* 题库格式规范 + 提示词。
   同一份规范同时供三处使用：
   ① 调 API 自动生成  ② 给没有 API 的用户的「推荐提示词」  ③ 校验器提示 */
const SCHEMA = `{
  "name": "题库名（如：内科学）",
  "cards": [
    {
      "d": "章节名（4~8 字，如：呼吸 / 心内 / 消化）",
      "ty": "essay | nm | fill | qa | mc 之一",
      "q": "题干",
      "a": "答案",
      "tip": "可省略，一句话提示"
    }
  ]
}`;

const RULES = `出题规则（必须逐条遵守）：
1. 只根据我给的资料出题，不许编造资料里没有的内容；资料没写清的，宁可不出了。
2. 一道题只考一个考点。答案超过 10 行或超过 5 个分点的，拆成 2 道题，分册的题干要能区分（如「…（上：诊断）」）。
3. 答案里的要点用 ①②③④ 编号，每个分点单独一行，不要写成一大段。
4. 题干必须能独立看懂：不许出现「本病」「上述」「该患者」这种指代，把病名写全。
5. 数字、剂量、分期、诊断标准、时间窗必须保留原文精度，不许四舍五入或改写。
6. 题型判断：
   - essay：论述 / 简答 / 病例分析（答案有分点、有因果）
   - nm：名词解释（题干就是术语本身）
   - fill：填空（题干里用 ____ 表示空）
   - qa：一句话能答完的小问答
   - mc：单选（必须给 4 个选项 o，a 是 0~3 的索引；干扰项要是同章节里真实存在的概念，不能瞎编）
7. 章节名 d 要短，同一批题尽量复用同一批章节名，方便按章复习。
8. 只输出 JSON，不要解释、不要 Markdown 代码块之外的字。`;

function systemPrompt() {
  return `你是医学题库编辑，负责把老师给的复习资料整理成可背诵的闪卡题库。
输出必须是一个 JSON 对象，结构如下：
${SCHEMA}

${RULES}`;
}

function chunkSystemPrompt() {
  return `你是医学题库编辑。我会分块给你一份复习资料，你只输出这一块里的题目。
输出 JSON：{"cards":[{"d":"章节","ty":"题型","q":"题干","a":"答案","tip":"可选"}]}
不要输出 name 字段，不要解释。
${RULES}`;
}

/* 没有 API Key 时给用户的「规范推荐提示词」：粘到网页版大模型里就能用 */
function recommendPrompt(opts) {
  const o = opts || {};
  const subject = o.subject || '内科学';
  const ty = o.types && o.types.length ? o.types.join('、') : '论述、名词解释、填空、小问答';
  const materialHint = o.materialText
    ? '\n\n【资料原文】\n' + String(o.materialText).slice(0, 12000)
    : '\n\n【资料原文】\n（把老师给的复习资料 / 课件文字粘在这里）';
  return `你是一位医学题库编辑。请把下面的复习资料整理成可以直接导入「闪卡冲刺」的 JSON 题库。

要求：
1. 题库名用「${subject}」，题型以 ${ty} 为主。
2. 输出结构严格如下（字段名不能改）：
${SCHEMA}
3. ${RULES.split('\n').slice(1).join('\n')}
4. 一次最多输出 40 道题；如果资料很长，先输出第一部分，我再说「继续」。

${materialHint}`;
}

/* ---- 分块：按段落切，尽量落在标题/编号边界上，块间留一点重叠 ---- */
function splitChunks(text, size, overlap) {
  const max = Math.max(1200, size || 4000);
  const ov = Math.max(0, Math.min(overlap == null ? 200 : overlap, Math.floor(max / 3)));
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const chunks = [];
  let buf = [], len = 0, heading = '';
  const isHeading = l => /^\s*(#{1,4}\s|第[一二三四五六七八九十百]+[章节]|[一二三四五六七八九十]+[、.]|\d+[.、]\s*\S{2,20}$)/.test(l) && l.trim().length <= 40;

  const push = () => {
    if (!buf.length) return;
    const body = buf.join('\n').trim();
    if (body) chunks.push({ heading, text: body });
    // 重叠：保留最后 2 段（不超过 ov 字）
    const keep = [];
    let klen = 0;
    for (let i = buf.length - 1; i >= 0 && keep.length < 2; i--) {
      if (klen + buf[i].length > ov) break;
      keep.unshift(buf[i]);
      klen += buf[i].length;
    }
    buf = keep.slice();
    len = klen;
  };

  lines.forEach(line => {
    if (isHeading(line)) heading = line.trim().replace(/^#+\s*/, '').slice(0, 20);
    if (len + line.length + 1 > max && buf.length) push();
    buf.push(line);
    len += line.length + 1;
  });
  push();
  return chunks.filter(c => c.text.replace(/\s/g, '').length >= 80);   // 太碎的块没意义
}

/* 估算一次生成需要多少次调用，给 UI 显示 */
function planChunks(text, size) {
  const cs = splitChunks(text, size);
  const chars = String(text || '').replace(/\s/g, '').length;
  return { chunks: cs.length, chars };
}

module.exports = { SCHEMA, RULES, systemPrompt, chunkSystemPrompt, recommendPrompt, splitChunks, planChunks };
