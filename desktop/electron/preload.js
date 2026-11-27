'use strict';
/* 渲染层唯一能碰到的原生能力。开了 contextIsolation，页面里没有 require / fs。 */
const { contextBridge, ipcRenderer } = require('electron');

const call = (ch, ...args) => ipcRenderer.invoke(ch, ...args);

let boot = null;
try { boot = ipcRenderer.sendSync('settings:sync'); } catch (e) { boot = null; }

const listeners = new Map();
function on(channel, cb) {
  if (typeof cb !== 'function') return () => {};
  const wrap = (e, payload) => cb(payload);
  ipcRenderer.on(channel, wrap);
  listeners.set(cb, { channel, wrap });
  return () => { ipcRenderer.removeListener(channel, wrap); listeners.delete(cb); };
}

contextBridge.exposeInMainWorld('HERMES', {
  isDesktop: true,
  platform: process.platform,
  boot,                                   // 启动时就拿到的设置（同步），避免首屏闪烁
  appInfo: () => call('app:info'),
  setZoom: v => call('app:set-zoom', v),     // 桌面版用原生缩放，比 CSS zoom 更干净
  saveSettings: patch => call('settings:save', patch),
  resetSettings: section => call('settings:reset', section),
  dataDirInfo: () => call('datadir:info'),
  pickDataRoot: () => call('datadir:pick'),
  changeDataDir: dir => call('datadir:change', dir),
  restartApp: tab => call('app:restart', tab),
  openDataDir: () => call('settings:open-data'),
  openDecksDir: () => call('settings:open-decks'),
  openLogDir: () => call('settings:open-log'),

  listDecks: () => call('decks:list'),
  loadAllDecks: () => call('decks:load-all'),
  saveDeck: (deck, opts) => call('decks:save', deck, opts),
  deleteDeck: name => call('decks:delete', name),
  validateDeck: deck => call('decks:validate', deck),
  exportDeck: name => call('decks:export', name),

  testLLM: patch => call('llm:test', patch),

  pickMaterialFiles: () => call('import:pick-files'),
  parseFiles: files => call('import:parse', files),
  generateImport: opts => call('import:generate', opts),
  cancelImport: () => call('import:cancel'),
  buildPrompt: opts => call('import:prompt', opts),
  previewChunks: text => call('import:preview-chunks', text),

  checkUpdate: () => call('update:check'),
  downloadUpdate: () => call('update:download'),
  installUpdate: () => call('update:install'),
  updateState: () => call('update:state'),
  skipVersion: v => call('update:skip', v),
  openRelease: url => call('update:open', url),

  openExternal: url => call('shell:open', url),
  version: () => call('app:version'),
  on
});
