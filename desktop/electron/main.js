'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, nativeTheme, screen, session } = require('electron');
const fs = require('fs');
const path = require('path');
const store = require('./store');
const decks = require('./decks');
const llm = require('./llm');
const prompt = require('./prompt');
const importer = require('./importer');
const updater = require('./updater');
const datadir = require('./datadir');

const isDev = !app.isPackaged;

/* 数据目录必须在最前面定下来：晚一步 Chromium 就会先在 %APPDATA% 建缓存目录。
   开发态保持 Electron 默认，免得踩到自己的真实数据。 */
const DATA_DIR = isDev
  ? { dir: app.getPath('userData'), source: 'dev' }
  : datadir.apply(app);
let win = null;
let logFile = null;
let importJob = null;

/* 重启后要落回哪一页设置：换数据目录会重启，用户不该被扔回首页再自己找回来。 */
const REOPEN_TAB = (() => {
  const a = process.argv.find(x => /^--settings=/.test(x)) || '';
  return a.replace(/^--settings=/, '');
})();
/* 重启参数只对本次启动有效，别让后续 relaunch 一直带着 */
if (REOPEN_TAB) {
  const i = process.argv.findIndex(x => /^--settings=/.test(x));
  if (i >= 0) process.argv.splice(i, 1);
}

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
    // 渲染进程的报错默认不进终端，冒烟时必须转出来，否则只看到 SMOKE_FAIL 没法定位
    win.webContents.on('console-message', (e, level, message) => {
      console.log('RENDERER[' + level + '] ' + message);
    });
    win.webContents.on('preload-error', (e, p, err) => console.log('PRELOAD_ERROR ' + err.message));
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
            // 顶栏：三个功能项、字号不小于 13px、吸顶
            const nav = document.querySelector('.deskbar .navbtn');
            out.navBtns = document.querySelectorAll('.deskbar .navbtn').length;
            out.navFont = nav ? parseFloat(getComputedStyle(nav).fontSize) : 0;
            out.barSticky = getComputedStyle(document.querySelector('.deskbar')).position === 'sticky';
            // 设置页底部：保存 / 关闭 两个按钮，点保存不能把面板关掉
            out.footBtns = !!document.getElementById('sheetSave') && !!document.getElementById('sheetClose');
            const sv = document.getElementById('sheetSave');
            if (sv) sv.click();
            out.keepOpen = document.getElementById('sheet').classList.contains('open');
            window.__DESKTOP_UI.openSettings('data');
            const dn = document.getElementById('dirNow');
            out.dirNow = dn ? dn.textContent : '';
            out.dirBtns = !!document.getElementById('btPickDir') && !!document.getElementById('btOpenDecks');
            window.__DESKTOP_UI.openSettings('appearance');
            window.__DESKTOP_UI.closeSettings();
            window.__DESKTOP_UI.openWizard();
            out.wizOpen = document.getElementById('wiz').classList.contains('open');
            out.wizFiles = document.querySelectorAll('#wiz .wstep').length;
            window.__DESKTOP_UI.closeWizard();
          }
          out.version = window.__APP && document.querySelector('#aboutVer') ? document.querySelector('#aboutVer').textContent : '';
          // 缩放滑块一度是「拖了没反应」，这里顺手验一下原生缩放真的落到窗口上
          try { const z = await window.HERMES.setZoom(1.2); out.zoom = z && z.zoom; await window.HERMES.setZoom(1); }
          catch (e) { out.zoom = 'err:' + e.message; }
          const pr = await window.HERMES.buildPrompt({ subject: '冒烟测试', types: ['essay'] });
          out.promptLen = (pr && pr.prompt || '').length;
          const dbg = await window.HERMES.appInfo();
          out.deckNames = (dbg.decks || []).map(d => d.name).join(',');
          return out;
        })()`);
        console.log('SMOKE_RESULT ' + JSON.stringify(r));
        const pass = r.ready && r.app && r.decks >= 5 && r.cards > 1000 && r.bar && r.panes >= 7 &&
          r.sheetOpen && r.wizOpen && r.promptLen > 300 && r.zoom === 1.2 &&
          r.dirBtns && r.dirNow === app.getPath('userData') &&
          r.navBtns === 3 && r.navFont >= 13 && r.barSticky && r.footBtns && r.keepOpen;
        console.log(pass ? 'SMOKE_OK' : 'SMOKE_FAIL');
        setTimeout(() => app.exit(pass ? 0 : 1), 200);
      } catch (e) {
        console.log('SMOKE_ERROR ' + (e && e.message));
        app.exit(1);
      }
    });
  }

  /* 开发期截图：--shot 抓几张关键界面，用来肉眼过 UI（打包版不启用） */
  if (!app.isPackaged && process.argv.some(a => a.startsWith('--shot'))) {
    win.webContents.on('did-finish-load', async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const dir = path.resolve(__dirname, '..', '..', '_scratch', 'shots');
      fs.mkdirSync(dir, { recursive: true });
      const shots = [
        ['home', ''],
        ['settings-data', "window.__DESKTOP_UI.openSettings('data')"],
        ['settings-llm', "window.__DESKTOP_UI.openSettings('llm')"],
        ['settings-appearance', "window.__DESKTOP_UI.openSettings('appearance')"],
        ['settings-study', "window.__DESKTOP_UI.openSettings('study')"],
        ['settings-types', "window.__DESKTOP_UI.openSettings('types')"],
        ['settings-update', "window.__DESKTOP_UI.openSettings('update')"],
        ['settings-about', "window.__DESKTOP_UI.openSettings('about')"],
        ['wizard', "window.__DESKTOP_UI.closeSettings();window.__DESKTOP_UI.openWizard()"],
        ['prompt', "window.__DESKTOP_UI.closeWizard();window.__DESKTOP_UI.openPromptModal('【示例】把下面这段提示词贴到任意网页版大模型对话框里，它就会吐出符合格式的题库 JSON。')"]
      ];
      for (const [name, js] of shots) {
        if (js) await win.webContents.executeJavaScript(js + ';true');
        await wait(700);
        const img = await win.webContents.capturePage();
        fs.writeFileSync(path.join(dir, name + '.png'), img.toPNG());
        console.log('SHOT ' + name);
      }
      app.exit(0);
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

handle('app:info', () => Object.assign(store.publicView(), {
  decks: decks.listDecks(),
  decksDir: decks.userDir(),                                  // 当前生效的题库目录（可能是自定义的）
  defaultDecksDir: path.join(app.getPath('userData'), 'decks'),
  reopenTab: REOPEN_TAB                                       // 重启前停在设置哪一页
}));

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
/* 切换数据目录：把现有数据复制过去 → 写指针 → 重启。
   只在打包版可用；开发态的 userData 是临时的，换了没意义。 */
handle('datadir:info', () => ({
  ok: true,
  current: app.getPath('userData'),
  source: DATA_DIR.source,
  pointer: path.join(path.dirname(app.getPath('exe')), datadir.POINTER),
  portable: DATA_DIR.source === 'portable',
  canChange: !isDev,
  legacy: path.join(app.getPath('appData'), app.getName())
}));

handle('datadir:pick', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: '选择数据目录（题库、进度、设置都放这里）',
    defaultPath: path.dirname(app.getPath('userData')),
    properties: ['openDirectory', 'createDirectory']
  });
  return r.canceled ? { ok: false } : { ok: true, dir: r.filePaths[0] };
});

handle('datadir:change', async dir => {
  if (isDev) return { ok: false, error: '开发模式不支持切换数据目录' };
  if (!dir || !path.isAbsolute(dir)) return { ok: false, error: '路径不对' };
  const target = path.resolve(dir);
  const cur = path.resolve(app.getPath('userData'));
  if (target === cur) return { ok: false, error: '已经是这个目录了' };
  if (!datadir.isWritableDir(target)) return { ok: false, error: '这个目录写不进去，换一个试试' };

  const r = await dialog.showMessageBox(win, {
    type: 'question', buttons: ['迁移并重启', '取消'], defaultId: 0, cancelId: 1,
    message: '要把现有数据搬到新目录吗？',
    detail: `从：${cur}\n到：${target}\n\n题库、进度、设置会一起复制过去（缓存不复制），完成后软件自动重启。`
  });
  if (r.response !== 0) return { ok: false, canceled: true };

  const copied = datadir.copyTree(cur, target);
  if (!fs.existsSync(path.join(target, 'settings.json'))) {
    return { ok: false, error: '复制没完成，数据目录没换（原数据没动）' };
  }
  const w = datadir.writePointer(app, target);
  if (!w.ok) return { ok: false, error: w.error };
  return { ok: true, dir: target, copied, pointer: w.file };
});

/* 重启：可以带一个设置页名，重启后自动回到那一页（换数据目录时用） */
handle('app:restart', tab => {
  const keep = String(tab || '').replace(/[^a-z]/gi, '').slice(0, 20);
  const args = process.argv.slice(1).filter(a => !/^--settings=/.test(a));
  if (keep) args.push('--settings=' + keep);
  setTimeout(() => {
    app.relaunch({ args });
    app.exit(0);
  }, 300);
  return { ok: true };
});

/* 旧版把题库目录单独做成一个设置项，现在整个数据目录都能换，这个入口就多余了。
   保留 handler 是为了已装旧版的用户升级后旧接口不至于报错。 */
handle('settings:pick-dir', async () => {
  const r = await dialog.showOpenDialog(win, { title: '选择题库存放目录', properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? { ok: false } : { ok: true, dir: r.filePaths[0] };
});
handle('settings:open-data', () => { shell.openPath(store.userData()); return { ok: true }; });
handle('settings:open-decks', () => { shell.openPath(decks.userDir()); return { ok: true }; });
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
handle('app:set-zoom', s => {
  const v = Math.min(1.3, Math.max(0.85, Number(s) || 1));
  if (win && !win.isDestroyed()) win.webContents.setZoomFactor(v);
  return { ok: true, zoom: v };
});

/* ================= 启动 ================= */
app.whenReady().then(() => {
  /* 从旧版升级过来时，C 盘那份数据自动接过来一次，避免「题库和进度像是丢了」 */
  if (!isDev && DATA_DIR.dir) {
    const mv = datadir.adoptLegacy(app, DATA_DIR.dir);
    if (mv.adopted) log('已从旧数据目录迁移', mv.from, '文件数', mv.copied);
    else if (mv.error) log('迁移旧数据失败', mv.error);
  }
  nativeTheme.themeSource = (store.load().appearance.theme === 'dark') ? 'dark' : (store.load().appearance.theme === 'light' ? 'light' : 'system');

  /* 只写在环境变量里的代理（命令行启动、代理软件的"仅环境变量"模式）Chromium 默认不读，
     更新包就会走直连 —— GitHub 的资产域名直连只有两百 KB/s，等于不能用。
     系统代理本身仍然生效，这里只是把环境变量补上。 */
  const envProxy = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;
  if (envProxy) {
    try { session.defaultSession.setProxy({ proxyRules: envProxy }); } catch (e) { log('proxy-set-failed', e.message); }
  }

  buildMenu();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });

  /* 自检：闪卡冲刺.exe --check-update [--download]
     把检查更新/下载校验的真实结果打到 stdout，用户报「更新失败」时让他跑这个，
     比在群里猜网络环境快。 */
  if (process.argv.includes('--check-update')) {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    setTimeout(async () => {
      let code = 0;
      try {
        const st = await updater.check({ manual: true, force: true });
        console.log('UPDATE_CHECK ' + JSON.stringify(st));
        if (st.status === 'error') code = 1;
        if (process.argv.includes('--download')) {
          const r = await updater.selfTestDownload();
          console.log('UPDATE_DOWNLOAD ' + JSON.stringify(r));
          if (!r.ok) code = 1;
        }
      } catch (e) {
        console.log('UPDATE_ERROR ' + (e && e.message));
        code = 1;
      }
      await wait(200);
      app.exit(code);
    }, 800);
  }
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => updater.stopAuto());
