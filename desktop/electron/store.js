'use strict';
/* 设置与数据的唯一真相：userData/settings.json
   进度仍由渲染进程的 localStorage 负责（与网页版互通），这里只管设置。 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { app, safeStorage } = require('electron');

const DEFAULTS = {
  schema: 1,
  appearance: {
    theme: 'auto',          // auto | light | dark
    fontScale: 1,           // 0.9 ~ 1.3
    animations: true,
    maxWidth: 760,
    cardRadius: 14
  },
  study: {
    mode: 'sprint',         // sprint 分钟级 | long 天级
    newLimit: 0,            // 每批新卡上限，0 = 自动
    masterAt: 2,            // 点几次「会了」算掌握
    goodSprint: [8, 20, 50, 120, 300, 600],
    badSprint: [1, 3],
    goodLong: [2, 4, 7, 15, 30, 60],
    badLong: [1, 2],
    dailyGoal: 0,           // 每日目标张数，0 = 不设
    newFirst: true,         // 新卡优先
    autoNext: false         // 答完自动下一张
  },
  types: {
    defaultTy: '',          // 首页默认题型筛选
    ptEnabled: true         // 是否显示要点速判
  },
  llm: {
    provider: 'deepseek',   // deepseek | openai | moonshot | zhipu | qwen | custom
    baseURL: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-chat',
    temperature: 0.3,
    maxTokens: 4000,
    chunkChars: 4000,
    concurrency: 2,
    timeout: 180000
  },
  update: {
    auto: true,             // 启动后自动检查
    channel: 'stable',      // stable | beta（beta = 含 prerelease）
    skipped: '',            // 用户选择跳过的版本
    lastCheck: 0
  },
  data: {
    decksDir: '',           // 自定义题库目录，空 = userData/decks
    backupProgress: true
  },
  window: { width: 1180, height: 880, x: null, y: null, maximized: false }
};

const PROVIDERS = {
  deepseek: { baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-chat', name: 'DeepSeek' },
  openai: { baseURL: 'https://api.openai.com/v1', model: 'gpt-4o-mini', name: 'OpenAI' },
  moonshot: { baseURL: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k', name: 'Moonshot' },
  zhipu: { baseURL: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash', name: '智谱 GLM' },
  qwen: { baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', name: '通义千问' },
  custom: { baseURL: '', model: '', name: '自定义（OpenAI 兼容）' }
};

let cache = null;
let filePath = null;

function deepMerge(base, patch) {
  if (patch === null || patch === undefined) return base;
  if (Array.isArray(base) || Array.isArray(patch)) return patch;
  if (typeof base !== 'object' || typeof patch !== 'object') return patch;
  const out = Object.assign({}, base);
  Object.keys(patch).forEach(k => { out[k] = deepMerge(base[k], patch[k]); });
  return out;
}

function userData() {
  return app.getPath('userData');
}

function settingsPath() {
  if (!filePath) filePath = path.join(userData(), 'settings.json');
  return filePath;
}

function mask(key) {
  if (!key) return '';
  if (key.length <= 8) return '••••';
  return key.slice(0, 4) + '••••' + key.slice(-4);
}

function encKey(plain) {
  if (!plain) return '';
  try {
    if (safeStorage && safeStorage.isEncryptionAvailable()) {
      return 'enc:' + safeStorage.encryptString(plain).toString('base64');
    }
  } catch (e) { /* 降级明文，至少能用 */ }
  return 'raw:' + Buffer.from(plain, 'utf8').toString('base64');
}

function decKey(stored) {
  if (!stored) return '';
  try {
    if (stored.startsWith('enc:') && safeStorage && safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'));
    }
    if (stored.startsWith('raw:')) return Buffer.from(stored.slice(4), 'base64').toString('utf8');
  } catch (e) { return ''; }
  return stored;
}

function load() {
  if (cache) return cache;
  let disk = {};
  try {
    disk = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
  } catch (e) { disk = {}; }
  cache = deepMerge(DEFAULTS, disk || {});
  cache.llm.apiKey = decKey(cache.llm.apiKey);
  // 老配置里如果 provider 有值但 baseURL 是默认值，补上对应厂商地址
  const p = PROVIDERS[cache.llm.provider];
  if (p && !cache.llm.baseURL) cache.llm.baseURL = p.baseURL;
  return cache;
}

function save(patch) {
  const cur = load();
  const next = deepMerge(cur, patch || {});
  cache = next;
  write(next);
  return publicView();
}

function write(obj) {
  const dir = path.dirname(settingsPath());
  fs.mkdirSync(dir, { recursive: true });
  const disk = JSON.parse(JSON.stringify(obj));
  disk.llm.apiKey = encKey(obj.llm.apiKey);
  const tmp = settingsPath() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(disk, null, 2), 'utf8');
  fs.renameSync(tmp, settingsPath());     // 原子替换，断电不会留半个文件
}

function publicView() {
  const c = load();
  return {
    settings: Object.assign({}, c, { llm: Object.assign({}, c.llm, { apiKey: mask(c.llm.apiKey), hasKey: !!c.llm.apiKey }) }),
    providers: PROVIDERS,
    userData: userData(),
    platform: process.platform,
    version: app.getVersion(),
    home: os.homedir()
  };
}

function reset(section) {
  if (!section) {
    cache = JSON.parse(JSON.stringify(DEFAULTS));
  } else {
    cache = deepMerge(load(), { [section]: DEFAULTS[section] });
  }
  write(cache);
  return publicView();
}

module.exports = { DEFAULTS, PROVIDERS, load, save, reset, publicView, settingsPath, userData, mask };
