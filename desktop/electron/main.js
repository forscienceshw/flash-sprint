'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, nativeTheme, screen } = require('electron');
const fs = require('fs');
const path = require('path');
const store = require('./store');
const decks = require('./decks');
const llm = require('./llm');
const prompt = require('./prompt');
const importer = require('./importer');
const updater = require('./updater');

const isDev = !app.isPackaged;
let win = null;
let logFile = null;
let importJob = null;

/* 单实例：重复双击就把已有窗口叫到前面，而不是开第二个 */
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
  });
}

function log(...args) {
  try {
    if (!logFile) {
      const dir = path.join(app.getPath('userData'), 'logs');
      fs.mkdirSync(dir, { recursive: true });
      logFile = path.join(dir, 'main.log');
      try { if (fs.statSync(logFile).size > 2 * 1024 * 1024) fs.renameSync(logFile, logFile + '.1'); } catch (e) {}
    }
    fs.appendFileSync(logFile, new Date().toISOString() + ' ' + args.map(a => (a && a.stack) || String(a)).join(' ') + '\n');
  } catch (e) { /* 日志失败不能影响主流程 */ }
}

process.on('uncaughtException', e => { log('uncaughtException', e); });
process.on('unhandledRejection', e => { log('unhandledRejection', e); });

function createWindow() {
  const cfg = store.load();
  const w = cfg.window || {};
  const bounds = { width: w.width || 1180, height: w.height || 880 };
  // 上次的坐标如果落在已拔掉的显示器上，会开出屏幕外 —— 先校验
  if (Number.isFinite(w.x) && Number.isFinite(w.y)) {
    const ok = screen.getAllDisplays().some(d => {
      const a = d.workArea;
      return w.x >= a.x - 50 && w.y >= a.y - 50 && w.x < a.x + a.width - 100 && w.y < a.y + a.height - 100;
    });
    if (ok) { bounds.x = w.x; bounds.y = w.y; }
  }

  win = new BrowserWindow(Object.assign(bounds, {
    minWidth: 900,
    minHeight: 620,
    show: false,
    backgroundColor: '#f5f6f8',
    title: '闪卡冲刺',
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  }));

  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => {
    if (w.maximized) win.maximize();
    win.show();
  });

  const saveBounds = () => {
    if (!win || win.isDestroyed()) return;
    const b = win.getNormalBounds ? win.getNormalBounds() : win.getBounds();
    store.save({ window: { width: b.width, height: b.height, x: b.x, y: b.y, maximized: win.isMaximized() } });
  };
  let bt = null;
  win.on('resize', () => { clearTimeout(bt); bt = setTimeout(saveBounds, 400); });
  win.on('move', () => { clearTimeout(bt); bt = setTimeout(saveBounds, 400); });
  win.on('close', saveBounds);
  win.on('closed', () => { win = null; });

  // 站外链接一律丢给系统浏览器，不在应用里开新窗口
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://') && /^https?:/i.test(url)) { e.preventDefault(); shell.openExternal(url); }
  });
  win.webContents.on('render-process-gone', (e, d) => log('render-process-gone', JSON.stringify(d)));

  // --smoke：打包前跑一遍，确认页面能加载、题库能读出、设置和导入面板能打开
  if (process.argv.includes('--smoke')) {
    win.webContents.on('did-finish-load', async () => {
      try {
        const r = await win.webContents.executeJavaScript(`(async () => {
          const wait = ms => new Promise(r => setTimeout(r, ms));
          for (let i = 0; i < 60 && !window.__READY; i++) await wait(100);
          const out = { ready: !!window.__READY, app: !!window.__APP };
          out.decks = window.__APP ? window.__APP.ST.decks.length : -1;
          out.cards = window.__APP ? window.__APP.ALL.length : -1;
          out.bar = !!document.querySelector('.deskbar');
          out.sheet = !!document.getElementById('sheet');
          if (window.__DESKTOP_UI) {
            window.__DESKTOP_UI.openSettings('appearance');
            out.panes = document.querySelectorAll('.pane').length;
            out.sheetOpen = document.getElementById('sheet').classList.contains('open');
            out.paneOn = (document.querySelector('.pane.on') || {}).id || '';
            window.__DESKTOP_UI.closeSettings();
            window.__DESKTOP_UI.openWizard();
            out.wizOpen = document.getElementById('wiz').classList.contains('open');
            out.wizFiles = document.querySelectorAll('#wiz .wstep').length;
            window.__DESKTOP_UI.closeWizard();
          }
          out.version = window.__APP && document.querySelector('#aboutVer') ? document.querySelector('#aboutVer').textContent : '';
          const pr = await window.HERMES.buildPrompt({ subject: '冒烟测试', types: ['essay'] });
          out.promptLen = (pr && pr.prompt || '').length;
          const dbg = await window.HERMES.appInfo();
          out.deckNames = (dbg.decks || []).map(d => d.name).join(',');
          return out;
        })()`);
        console.log('SMOKE_RESULT ' + JSON.stringify(r));
        const pass = r.ready && r.app && r.decks >= 5 && r.cards > 1000 && r.bar && r.panes >= 7 &&
          r.sheetOpen && r.wizOpen && r.promptLen > 300;
        console.log(pass ? 'SMOKE_OK' : 'SMOKE_FAIL');
        setTimeout(() => app.exit(pass ? 0 : 1), 200);
      } catch (e) {
        console.log('SMOKE_ERROR ' + (e && e.message));
        app.exit(1);
      }
    });
  }

  updater.startAuto(() => win);
  return win;
}

function buildMenu() {
  const template = [
    {
      label: '文件',
      submenu: [
        { label: '导入题库…', accelerator: 'CmdOrCtrl+O', click: () => send('menu:import-deck') },
        { label: '导入复习资料生成题库…', accelerator: 'CmdOrCtrl+Shift+O', click: () => send('menu:import-material') },
        { type: 'separator' },
        { label: '打开数据目录', click: () => shell.openPath(store.userData()) },
        { type: 'separator' },
        { label: '退出', role: 'quit' }
      ]
    },
    {
      label: '编辑',
      submenu: [{ role: 'undo', label: '撤销' }, { role: 'redo', label: '重做' }, { type: 'separator' }, { role: 'cut', label: '剪切' }, { role: 'copy', label: '复制' }, { role: 'paste', label: '粘贴' }, { role: 'selectAll', label: '全选' }]
    },
    {
      label: '视图',
      submenu: [
        { label: '设置', accelerator: 'CmdOrCtrl+,', click: () => send('menu:settings') },
        { type: 'separator' },
        { role: 'reload', label: '重新载入' },
        { role: 'toggleDevTools', label: '开发者工具', visible: isDev },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全屏' }
      ]
    },
    {
      label: '帮助',
      submenu: [
        { label: '检查更新…', click: () => { send('menu:check-update'); updater.check({ manual: true }); } },
        { label: 'GitHub 项目主页', click: () => updater.openReleasePage('https://github.com/forscienceshw/flash-sprint') },
        { label: '打开日志目录', click: () => shell.openPath(path.join(app.getPath('userData'), 'logs')) },
        { type: 'separator' },
        { label: '关于闪卡冲刺', click: () => send('menu:about') }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

/* ================= IPC ================= */
function handle(ch, fn) {
  ipcMain.handle(ch, async (e, ...args) => {
    try {
      return await fn(...args);
    } catch (err) {
      log('IPC ' + ch + ' 失败', err);
      return { ok: false, error: (err && err.message) || String(err) };
    }
  });
}

handle('app:info', () => Object.assign(store.publicView(), { decks: decks.listDecks() }));

ipcMain.on('settings:sync', e => { e.returnValue = store.publicView(); });

handle('settings:save', patch => {
  const out = store.save(patch);
  if (patch && patch.appearance && patch.appearance.theme) {
    const t = patch.appearance.theme;
    nativeTheme.themeSource = t === 'dark' ? 'dark' : (t === 'light' ? 'light' : 'system');
  }
  if (patch && patch.update && typeof patch.update.auto !== 'undefined') {
    patch.update.auto ? updater.startAuto(() => win) : updater.stopAuto();
  }
  return { ok: true, data: out };
});
handle('settings:reset', section => ({ ok: true, data: store.reset(section) }));
handle('settings:pick-dir', async () => {
  const r = await dialog.showOpenDialog(win, { title: '选择题库存放目录', properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? { ok: false } : { ok: true, dir: r.filePaths[0] };
});
handle('settings:open-data', () => { shell.openPath(store.userData()); return { ok: true }; });
handle('settings:open-log', () => { shell.openPath(path.join(app.getPath('userData'), 'logs')); return { ok: true }; });

handle('decks:list', () => ({ ok: true, decks: decks.listDecks() }));
handle('decks:load-all', () => ({ ok: true, decks: decks.loadAll() }));
handle('decks:save', (deck, opts) => decks.saveDeck(deck, opts || {}));
handle('decks:delete', name => decks.deleteDeck(name));
handle('decks:validate', deck => decks.validateDeck(deck));
handle('decks:export', async (name) => {
  const all = decks.loadAll();
  const d = all.find(x => x.name === name);
  if (!d) return { ok: false, error: '找不到这个题库' };
  const r = await dialog.showSaveDialog(win, { title: '导出题库', defaultPath: decks.safeName(name) + '.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
  if (r.canceled) return { ok: false };
  fs.writeFileSync(r.filePath, JSON.stringify({ name: d.name, cards: d.cards }, null, 1), 'utf8');
  return { ok: true, file: r.filePath };
});

handle('llm:test', async patch => {
  const r = await llm.testConnection(patch || {});
  return Object.assign({ ok: true }, r);
});

handle('import:pick-files', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: '选择复习资料',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: '资料文件', extensions: ['docx', 'doc', 'pdf', 'txt', 'md', 'markdown'] },
      { name: '全部文件', extensions: ['*'] }
    ]
  });
  return r.canceled ? { ok: false, files: [] } : { ok: true, files: r.filePaths };
});

handle('import:parse', async files => {
  const list = (files || []).filter(f => typeof f === 'string' && fs.existsSync(f));
  if (!list.length) return { ok: false, error: '没有选中文件' };
  const out = await importer.parseFiles(list);
  return { ok: true, files: out };
});

handle('import:prompt', opts => {
  const o = opts || {};
  return { ok: true, prompt: prompt.recommendPrompt(o) };
});

handle('import:preview-chunks', text => ({ ok: true, plan: prompt.planChunks(text, store.load().llm.chunkChars) }));

handle('import:generate', async opts => {
  if (importJob) return { ok: false, error: '已经有一个生成任务在跑' };
  importJob = { cancelled: false, startedAt: Date.now() };
  const job = importJob;
  try {
    const r = await importer.generate(Object.assign({}, opts, {
      shouldStop: () => job.cancelled
    }), p => { send('import:progress', p); });
    return Object.assign({ ok: true, cancelled: job.cancelled }, r);
  } finally {
    importJob = null;
  }
});
handle('import:cancel', () => { if (importJob) importJob.cancelled = true; return { ok: true }; });

handle('update:check', async () => ({ ok: true, state: await updater.check({ manual: true }) }));
handle('update:download', async () => ({ ok: true, state: await updater.download() }));
handle('update:install', () => updater.install());
handle('update:state', () => ({ ok: true, state: updater.snapshot() }));
handle('update:skip', version => {
  store.save({ update: { skipped: version || '' } });
  updater.push({ status: 'skipped', version: version || '' });
  return { ok: true };
});
handle('update:open', url => { updater.openReleasePage(url); return { ok: true }; });
handle('shell:open', url => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); return { ok: true }; });
handle('app:version', () => ({ ok: true, version: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome }));

/* ================= 启动 ================= */
app.whenReady().then(() => {
  nativeTheme.themeSource = (store.load().appearance.theme === 'dark') ? 'dark' : (store.load().appearance.theme === 'light' ? 'light' : 'system');
  buildMenu();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => updater.stopAuto());
