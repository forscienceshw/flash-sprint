'use strict';
/* 最小可用的 OpenAI 兼容客户端：只依赖内置 fetch，不引第三方 SDK。
   兼容 DeepSeek / OpenAI / Moonshot / 智谱 / 通义 / 任何 OpenAI 兼容网关。 */
const store = require('./store');

function joinURL(base, suffix) {
  const b = String(base || '').replace(/\/+$/, '');
  if (!b) throw new Error('没有配置 API 地址');
  return b + suffix;
}

function explain(status, body) {
  const brief = String(body || '').slice(0, 300).replace(/\s+/g, ' ');
  const map = {
    400: '请求格式不对（可能是模型名写错，或该模型不支持 JSON 输出）',
    401: 'API Key 无效或已过期',
    403: '这个 Key 没有调用该模型的权限',
    404: '接口地址不对（baseURL 一般要以 /v1 结尾）',
    429: '请求太频繁或额度用完了',
    500: '服务端出错，稍后重试',
    502: '网关错误，稍后重试',
    503: '服务暂时不可用'
  };
  return (map[status] || ('HTTP ' + status)) + (brief ? '：' + brief : '');
}

async function chat(messages, opt) {
  const cfg = store.load().llm;
  const o = opt || {};
  const key = o.apiKey || cfg.apiKey;      // 允许用「还没保存」的 Key 先测一下
  if (!key) throw new Error('还没有填 API Key（设置 → 大模型）');
  const body = {
    model: o.model || cfg.model,
    messages,
    temperature: o.temperature == null ? cfg.temperature : o.temperature,
    max_tokens: o.maxTokens || cfg.maxTokens,
    stream: false
  };
  if (o.json !== false) body.response_format = { type: 'json_object' };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), o.timeout || cfg.timeout || 180000);
  let res;
  try {
    res = await fetch(joinURL(o.baseURL || cfg.baseURL, '/chat/completions'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
  } catch (e) {
    clearTimeout(timer);
    if (e.name === 'AbortError') throw new Error('请求超时（' + Math.round((o.timeout || cfg.timeout) / 1000) + ' 秒），可以调小每块字数或换更快的模型');
    throw new Error('连不上接口：' + e.message + '（检查网络 / 代理 / baseURL）');
  }
  clearTimeout(timer);
  const text = await res.text();
  if (!res.ok) {
    // 有些服务不支持 response_format，去掉再试一次
    if (res.status === 400 && body.response_format) {
      const retry = Object.assign({}, body);
      delete retry.response_format;
      return chat(messages, Object.assign({}, o, { json: false, _retry: true, _body: retry }));
    }
    throw new Error(explain(res.status, text));
  }
  let data;
  try { data = JSON.parse(text); } catch (e) { throw new Error('接口返回的不是 JSON：' + text.slice(0, 200)); }
  const choice = (data.choices || [])[0] || {};
  const content = (choice.message && choice.message.content) || '';
  if (!content) throw new Error('模型返回空内容（可能被内容过滤或 token 用完）');
  return { content, usage: data.usage || {}, model: data.model || body.model };
}

async function chatJSON(messages, opt) {
  const r = await chat(messages, opt);
  const raw = r.content.trim();
  const parsed = parseLooseJSON(raw);
  if (!parsed) throw new Error('模型没有按 JSON 返回：' + raw.slice(0, 160));
  return { data: parsed, usage: r.usage, raw };
}

function parseLooseJSON(text) {
  const s = String(text || '').trim();
  const tries = [s];
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) tries.push(fence[1].trim());
  const first = s.indexOf('{'), last = s.lastIndexOf('}');
  if (first >= 0 && last > first) tries.push(s.slice(first, last + 1));
  for (const t of tries) {
    try { return JSON.parse(t); } catch (e) { /* next */ }
  }
  return null;
}

async function testConnection(patch) {
  const cfg = Object.assign({}, store.load().llm, patch || {});
  const t0 = Date.now();
  const r = await chat([
    { role: 'system', content: '你是连通性测试。只回一个 JSON：{"ok":true}' },
    { role: 'user', content: 'ping' }
  ], { model: cfg.model, baseURL: cfg.baseURL, apiKey: cfg.apiKey, temperature: 0, maxTokens: 20, timeout: 30000, json: false });
  return { ok: true, ms: Date.now() - t0, model: r.model, reply: r.content.slice(0, 40) };
}

module.exports = { chat, chatJSON, testConnection, parseLooseJSON, explain };
